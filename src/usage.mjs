// @ts-check
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { geminiProjectName, geminiProjects, geminiRoot, geminiUsage } from './gemini.mjs';
import { stateDir, writeAtomic } from './store.mjs';

/**
 * One model response's token usage.
 * @typedef {{t:number, src:'claude'|'codex'|'grok'|'gemini', session:string, project:string, model:string, sidechain:boolean,
 *   input:number, cacheWrite:number, cacheWrite1h?:number, cacheRead:number, output:number, entry?:string, costUsd?:number,
 *   modelCalls?:number}} Usage
 *   entry: how Claude Code was launched (cli, sdk-py, ...); cacheWrite1h: the part of cacheWrite that used the 1-hour cache;
 *   costUsd: dollars the tool itself recorded for this record (Grok's costUsdTicks), preferred over re-pricing it;
 *   modelCalls: how many model calls a summed Grok turn holds, so pricing picks the tier of one average call
 */

export const claudeRoot = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
export const codexRoot = () => join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'sessions');
export const grokRoot = () => join(process.env.GROK_HOME ?? join(homedir(), '.grok'), 'sessions');
/** Grok Build / Cursor host-native ledgers: <GROK_HOME>/agent-host/sessions/<id>/usage.json. */
export const grokAgentHostRoot = (sessionsRoot = grokRoot()) =>
  basename(sessionsRoot) === 'sessions' ? join(dirname(sessionsRoot), 'agent-host', 'sessions') : join(sessionsRoot, 'agent-host', 'sessions');

/**
 * Claude Code transcript lines → usage, one per API message.
 * Transcripts repeat the same usage on every content block of a message, so count each message id once.
 * @param {string} line
 * @param {Set<string>} seen message ids already counted
 * @param {string} session
 * @returns {Usage|null}
 */
export function claudeUsage(line, seen, session) {
  if (!line.includes('"usage"')) return null;
  let ev;
  try {
    ev = JSON.parse(line);
  } catch {
    return null;
  }
  const u = ev?.message?.usage;
  const t = Date.parse(ev?.timestamp);
  if (ev?.type !== 'assistant' || !u || !Number.isFinite(t)) return null;
  const id = `${ev.message.id ?? ''}:${ev.requestId ?? ''}`;
  if (id !== ':' && seen.has(id)) return null;
  seen.add(id);
  return {
    t,
    src: 'claude',
    // A subagent has its own file but belongs to the session that spawned it, whose readings calibration matches.
    session: (ev.isSidechain && ev.sessionId) || session,
    project: ev.cwd ?? '',
    model: ev.message.model ?? '',
    sidechain: !!ev.isSidechain,
    input: u.input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    ...(ev.entrypoint ? { entry: String(ev.entrypoint) } : {}),
    ...(id !== ':' ? { id } : {}),
  };
}

/**
 * Record which skills and MCP servers a Claude Code transcript line used: Skill tool calls, /slash commands, mcp__server__tool calls.
 * @param {string} line
 * @param {import('./trim.mjs').Activity} act
 */
export function claudeActivity(line, act) {
  if (!line.trim()) return;
  let ev;
  try {
    ev = JSON.parse(line);
  } catch {
    act.complete = false;
    return;
  }
  const content = ev?.message?.content;
  const texts =
    typeof content === 'string'
      ? [content]
      : Array.isArray(content)
        ? content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text)
        : [];
  for (const text of texts) for (const m of text.matchAll(/<command-name>\/?([^<\s]+)<\/command-name>/g)) act.skills.add(m[1]);
  if (!Array.isArray(content)) return;
  if (ev.type === 'assistant') act.observed = true;
  for (const c of content) {
    if (c?.type !== 'tool_use') continue;
    if (typeof c.name !== 'string') {
      act.complete = false;
      continue;
    }
    if (c.name === 'Skill' && c.input?.skill) act.skills.add(String(c.input.skill));
    else if (c.name.startsWith('mcp__')) act.mcp.add(c.name.split('__')[1] ?? '');
  }
}

/**
 * Codex rollout lines → usage. token_count events carry a running total, so emit the increase since the last one.
 * @param {string} line
 * @param {{prev:any, cwd:string, model:string, sidechain?:boolean, parent?:string}} st per-file state
 * @param {string} session
 * @returns {Usage|null}
 */
export function codexUsage(line, st, session) {
  let ev;
  if (line.includes('"session_meta"') || line.includes('"turn_context"')) {
    try {
      ev = JSON.parse(line);
    } catch {
      return null;
    }
    st.cwd = ev?.payload?.cwd ?? st.cwd;
    st.model = ev?.payload?.model ?? st.model;
    if (ev?.type === 'session_meta' && (ev.payload?.thread_source === 'subagent' || ev.payload?.source?.subagent)) {
      // A subagent is a forked thread with a rollout of its own: its usage belongs to the thread that spawned it.
      st.sidechain = true;
      st.parent = ev.payload?.parent_thread_id ?? ev.payload?.source?.subagent?.thread_spawn?.parent_thread_id;
    }
    return null;
  }
  if (!line.includes('"total_token_usage"')) return null;
  try {
    ev = JSON.parse(line);
  } catch {
    return null;
  }
  const tot = ev?.payload?.info?.total_token_usage;
  const t = Date.parse(ev?.timestamp);
  if (!tot || !Number.isFinite(t)) return null;
  const p = st.prev ?? { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 };
  st.prev = tot;
  const cached = (tot.cached_input_tokens ?? 0) - (p.cached_input_tokens ?? 0);
  const input = (tot.input_tokens ?? 0) - (p.input_tokens ?? 0) - cached;
  const output = (tot.output_tokens ?? 0) - (p.output_tokens ?? 0);
  if (input + cached + output <= 0) return null;
  return {
    t,
    src: 'codex',
    session: st.sidechain && st.parent ? st.parent : session,
    project: st.cwd,
    model: st.model,
    sidechain: Boolean(st.sidechain),
    input,
    cacheWrite: 0,
    cacheRead: cached,
    output,
  };
}

/**
 * A Grok session's usage.json ledger → usage, one record per turn (each turn's own tokens, stamped when it ended).
 * @param {any} ledger parsed usage.json
 * @param {string} session
 * @param {string} project
 * @param {boolean} [sidechain] the ledger of a subagent's child session
 * @returns {Usage[]}
 */
export function grokUsage(ledger, session, project, sidechain = false) {
  /** @type {Usage[]} */
  const out = [];
  const turns = Array.isArray(ledger?.turns) ? ledger.turns : [];
  // Grok Build records no cost, so a turn that used several models is split and priced model by model.
  const parts = turns.flatMap((/** @type {any} */ turn) => {
    const models = Object.entries(turn?.modelUsage ?? {});
    const recorded = turn?.costUsdTicks != null && Number(turn.costUsdTicks) >= 0;
    if (recorded || models.length < 2) return [turn];
    return models.map(([model, m]) => ({ .../** @type {object} */ (m), primaryModelId: model, endedAt: turn.endedAt }));
  });
  for (const turn of parts) {
    const t = Date.parse(turn?.endedAt);
    if (!Number.isFinite(t)) continue;
    const cacheRead = turn.cachedReadTokens ?? 0;
    const cacheWrite = turn.cacheCreationTokens ?? 0;
    const input = Math.max(0, (turn.inputTokens ?? 0) - cacheRead - cacheWrite);
    const output = turn.outputTokens ?? 0;
    const model = turn.primaryModelId ?? Object.keys(turn.modelUsage ?? {})[0] ?? '';
    // A Grok record is a whole turn (up to dozens of model calls). Re-pricing its summed tokens would apply the
    // above-200k long-context tier to the turn, overstating cost by about 1.8x, so carry Grok's own recorded cost.
    // Grok Build records no cost: keep the call count so the tier is chosen for one average call.
    const ticks = turn.costUsdTicks == null ? NaN : Number(turn.costUsdTicks);
    const priced = Number.isFinite(ticks) && ticks >= 0;
    const calls = Number(turn.modelCalls);
    out.push({
      t,
      src: 'grok',
      session,
      project,
      model,
      sidechain,
      input,
      cacheWrite,
      cacheRead,
      output,
      ...(priced ? { costUsd: ticks / 1e10 } : Number.isFinite(calls) && calls > 1 ? { modelCalls: calls } : {}),
    });
  }
  return out;
}

/**
 * Grok session ledgers modified since `since`: <root>/<url-encoded project dir>/<session id>/usage.json.
 * @param {string} root
 * @param {number} since
 */
function grokLedgers(root, since) {
  if (!existsSync(root)) return [];
  /** @type {{file:string, session:string, project:string, sidechain:boolean, parent?:string}[]} */
  const out = [];
  // A subagent runs as a child session of its own; the parent's subagents/<id>/meta.json names the pair.
  /** @type {Map<string, string>} */
  const parentOf = new Map();
  for (const proj of readdirSync(root, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    for (const sess of readdirSync(join(root, proj.name), { withFileTypes: true })) {
      const dir = join(root, proj.name, sess.name);
      const file = join(dir, 'usage.json');
      if (sess.isDirectory() && existsSync(file) && statSync(file).mtimeMs >= since) {
        out.push({ file, session: sess.name, project: safeDecode(proj.name), sidechain: summaryKind(dir) === 'subagent' });
      }
      const sub = join(dir, 'subagents');
      if (sess.isDirectory() && existsSync(sub) && statSync(sub).mtimeMs >= since) {
        for (const child of readdirSync(sub, { withFileTypes: true })) {
          try {
            const meta = JSON.parse(readFileSync(join(sub, child.name, 'meta.json'), 'utf8'));
            if (typeof meta?.child_session_id === 'string' && typeof meta?.parent_session_id === 'string')
              parentOf.set(meta.child_session_id, meta.parent_session_id);
          } catch {
            /* a subagent still being written, or not a directory */
          }
        }
      }
    }
  }
  return out.map((e) => ({ ...e, sidechain: e.sidechain || parentOf.has(e.session), parent: parentOf.get(e.session) }));
}

/**
 * Grok Build ledgers: <root>/<session id>/usage.json. Project comes from meta.json workspacePaths[0].
 * @param {string} root
 * @param {number} since
 */
export function grokAgentHostLedgers(root, since) {
  if (!existsSync(root)) return [];
  /** @type {{file:string, session:string, project:string, sidechain:boolean, parent?:string}[]} */
  const out = [];
  for (const sess of readdirSync(root, { withFileTypes: true })) {
    if (!sess.isDirectory()) continue;
    const dir = join(root, sess.name);
    const file = join(dir, 'usage.json');
    if (!existsSync(file) || statSync(file).mtimeMs < since) continue;
    out.push({ file, session: sess.name, project: agentHostProject(dir), sidechain: summaryKind(dir) === 'subagent' });
  }
  return out;
}

/** @param {string} dir */
function agentHostProject(dir) {
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
    const path = meta?.workspacePaths?.[0];
    if (typeof path === 'string' && path.trim()) return path;
  } catch {
    /* missing or torn meta */
  }
  return 'grok-build';
}

/** @param {string} dir a Grok session directory @returns {string|undefined} */
function summaryKind(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'))?.session_kind;
  } catch {
    return undefined;
  }
}

/**
 * All usage since `since` from Claude Code, Codex, Grok and Gemini CLI.
 * @param {number} since epoch ms
 * @param {{claude?:string, codex?:string, grok?:string, gemini?:string}} [roots]
 * @param {import('./trim.mjs').Activity} [activity] if given, filled with the skills and MCP servers Claude Code used
 * @returns {Promise<Usage[]>}
 */
export async function readUsage(since, roots = {}, activity) {
  if (activity) {
    activity.observed = false;
    activity.complete = true;
  }
  /** @type {Usage[]} */
  const out = [];
  // Parsed transcripts are cached by size and mtime: only new or changed ones are read again.
  const cache = loadUsageCache();
  let dirty = false; // a parsed file or a dropped entry: only then is the cache file rewritten
  /** @type {typeof cache} */
  const next = {};
  /**
   * @param {string} file
   * @param {(file:string)=>Promise<{u:Usage[], a?:{skills:string[], mcp:string[], observed:boolean, complete:boolean}}>} parse
   */
  const cached = async (file, parse) => {
    const st = statSync(file);
    const hit = cache[file];
    const fresh = !(hit && hit.s === st.size && hit.m === st.mtimeMs);
    if (fresh) dirty = true;
    const entry = fresh ? { s: st.size, m: st.mtimeMs, ...(await parse(file)) } : hit;
    next[file] = entry;
    return entry;
  };
  // A resumed or forked chat copies earlier calls into a new file: count each message once, in the oldest file.
  const counted = new Set();
  for (const file of oldestFirst(jsonlFiles(roots.claude ?? claudeRoot(), since, () => true))) {
    const e = await cached(file, async (f) => {
      const seen = new Set();
      const session = basename(f, '.jsonl');
      /** @type {import('./trim.mjs').Activity} */
      const act = { skills: new Set(), mcp: new Set(), observed: false, complete: true };
      const u = [];
      for await (const line of jsonlLines(f)) {
        claudeActivity(line, act);
        const x = claudeUsage(line, seen, session);
        if (x) u.push(x);
      }
      return { u, a: { skills: [...act.skills], mcp: [...act.mcp], observed: act.observed, complete: act.complete } };
    });
    for (const u of e.u) {
      if (u.t < since || (u.id && counted.has(u.id))) continue;
      if (u.id) counted.add(u.id);
      out.push(u);
    }
    if (activity && e.a) {
      activity.observed ||= e.a.observed === true;
      activity.complete &&= e.a.complete === true;
      for (const s of e.a.skills) activity.skills.add(s);
      for (const m of e.a.mcp) activity.mcp.add(m);
    }
  }
  for (const file of jsonlFiles(roots.codex ?? codexRoot(), since, (n) => n.startsWith('rollout-'))) {
    const e = await cached(file, async (f) => {
      const st = { prev: null, cwd: '', model: '' };
      // rollout-2026-10-23T18-39-41-<session uuid>.jsonl → the uuid
      const session = basename(f, '.jsonl').replace(/^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-/, '');
      const u = [];
      for await (const line of jsonlLines(f)) {
        const x = codexUsage(line, st, session);
        if (x) u.push(x);
      }
      return { u };
    });
    for (const u of e.u) if (u.t >= since) out.push(u);
  }
  // Gemini CLI (reports only). Its chats sit under <root>/tmp/<project>/chats/, and projects.json names the project path.
  // A caller that names any root is scoping the read (tests, mostly), so Gemini then reads only a root given for it.
  const geminiDir = roots.gemini ?? (Object.keys(roots).length ? null : geminiRoot());
  if (geminiDir && existsSync(join(geminiDir, 'tmp'))) {
    const names = geminiProjects(geminiDir);
    for (const file of jsonlFiles(join(geminiDir, 'tmp'), since, () => true)) {
      if (!file.includes(`${sep}chats${sep}`)) continue;
      const name = geminiProjectName(geminiDir, file);
      const e = await cached(file, async (f) => ({ u: geminiUsage(readFileSync(f, 'utf8'), names.get(name) ?? name, basename(f, '.jsonl')) }));
      for (const u of e.u) if (u.t >= since) out.push(u);
    }
  }
  // Keep entries for files this run didn't need (another period) while they are recent; drop the rest.
  for (const [f, e] of Object.entries(cache)) if (!next[f] && e.m >= Date.now() - CACHE_KEEP_MS && existsSync(f)) next[f] = e;
  if (dirty || Object.keys(next).length !== Object.keys(cache).length) saveUsageCache(next);
  const grokSessions = roots.grok ?? grokRoot();
  for (const { file, session, project, sidechain, parent } of [
    ...grokLedgers(grokSessions, since),
    ...grokAgentHostLedgers(grokAgentHostRoot(grokSessions), since),
  ]) {
    let ledger;
    try {
      ledger = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue; // being written right now; picked up next run
    }
    for (const u of grokUsage(ledger, sidechain && parent ? parent : session, project, sidechain)) if (u.t >= since) out.push(u);
  }
  return out;
}

const CACHE_KEEP_MS = 35 * 86400_000;
const USAGE_CACHE_VERSION = 9; // 9: message ids, to count copied calls once; 8: Claude subagent records carry the parent session; 7: U+2028 inside a record no longer marks it torn; 6: text-block slash commands; 5: activity completeness. Re-read older entries before pruning.
const usageCacheFile = () => join(stateDir(), 'usage-cache.json');

/** @returns {Record<string, {s:number, m:number, u:Usage[], a?:{skills:string[], mcp:string[], observed:boolean, complete:boolean}}>} */
function loadUsageCache() {
  try {
    const d = JSON.parse(readFileSync(usageCacheFile(), 'utf8'));
    return d.v === USAGE_CACHE_VERSION ? d.files : {};
  } catch {
    return {};
  }
}

/** @param {ReturnType<typeof loadUsageCache>} c */
function saveUsageCache(c) {
  try {
    mkdirSync(stateDir(), { recursive: true });
    writeAtomic(usageCacheFile(), JSON.stringify({ v: USAGE_CACHE_VERSION, files: c }));
  } catch {
    /* a cache: the next run just reads the transcripts */
  }
}

/** @param {string} s */
function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * The lines of a .jsonl file. Splits on \n only: readline also breaks at U+2028 and U+2029, which JSON leaves
 * unescaped inside strings, so a valid record holding scraped text came back as torn, unparseable pieces.
 * @param {string} file
 * @returns {AsyncGenerator<string>}
 */
export async function* jsonlLines(file) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  /** @type {string[]} */
  let parts = [];
  const line = () => {
    const l = parts.join('');
    parts = [];
    return l.endsWith('\r') ? l.slice(0, -1) : l;
  };
  try {
    for await (const chunk of stream) {
      let start = 0;
      for (let i = chunk.indexOf('\n'); i !== -1; i = chunk.indexOf('\n', start)) {
        parts.push(chunk.slice(start, i));
        start = i + 1;
        yield line();
      }
      if (start < chunk.length) parts.push(chunk.slice(start));
    }
    if (parts.length) yield line();
  } finally {
    stream.destroy();
  }
}

/**
 * jsonlLines for a hook that cannot wait on a stream. Reads in pieces: one string of a whole transcript fails
 * above about 512 MB.
 * @param {string} file
 */
export function* jsonlLinesSync(file) {
  const fd = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(1 << 16);
    const decoder = new StringDecoder('utf8');
    /** @type {string[]} */
    let parts = [];
    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) {
      const pieces = decoder.write(buffer.subarray(0, n)).split('\n');
      parts.push(pieces[0]);
      for (let i = 1; i < pieces.length; i++) {
        yield parts.join('');
        parts = [pieces[i]];
      }
    }
    yield parts.join('') + decoder.end();
  } finally {
    closeSync(fd);
  }
}

/**
 * A file's mtime in ms, or -Infinity when it cannot be read: a dangling symlink or a file removed mid-scan
 * drops out of the scan instead of crashing it.
 * @param {string} p
 */
export function mtimeMs(p) {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return Number.NEGATIVE_INFINITY;
  }
}

/** Oldest created first, so a copy is met after its original. @param {string[]} files */
export function oldestFirst(files) {
  const born = new Map(
    files.map((f) => {
      const s = statSync(f);
      return [f, s.birthtimeMs || s.mtimeMs];
    }),
  );
  return [...files].sort((a, b) => /** @type {number} */ (born.get(a)) - /** @type {number} */ (born.get(b)));
}

/**
 * .jsonl files under `dir` modified since `since`.
 * @param {string} dir
 * @param {number} since
 * @param {(name:string)=>boolean} keep
 * @returns {string[]}
 */
export function jsonlFiles(dir, since, keep) {
  if (!existsSync(dir)) return [];
  /** @type {string[]} */
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...jsonlFiles(p, since, keep));
    else if (e.name.endsWith('.jsonl') && keep(e.name) && mtimeMs(p) >= since) out.push(p);
  }
  return out;
}

/** @param {Usage} u */
export const total = (u) => u.input + u.cacheWrite + u.cacheRead + u.output;
