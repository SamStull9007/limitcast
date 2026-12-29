// @ts-check
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { codexServers, setEnabled } from './codex.mjs';
import { windowMs } from './forecast.mjs';
import { callCost, priceTable } from './prices.mjs';
import { KEEP_MS, renameRetrying, stateDir, updateConfig, withStateLock } from './store.mjs';
import { TOOL_LIMIT_MATCHER } from './toollimit.mjs';
import { commitTransaction, editFiles, editText, readLedger, recoverTransaction } from './transaction.mjs';
import { grokAgentHostLedgers, grokAgentHostRoot, grokRoot, grokUsage, mtimeMs } from './usage.mjs';

/** @typedef {import('./forecast.mjs').Sample} Sample */

export const grokHome = () => process.env.GROK_HOME ?? join(homedir(), '.grok');
export const grokConfigPath = () => join(grokHome(), 'config.toml');
export const grokHooksFile = () => join(grokHome(), 'hooks', 'limitcast.json');
const trimLedger = () => join(stateDir(), 'grok-trim-applied.json');
const statusLedger = () => join(stateDir(), 'grok-statusline.json');
const configFile = () => join(stateDir(), 'config.json');
const MARK = 'limitcast';
const TICKS = 10_000_000_000; // Grok costUsdTicks: 1e10 per USD
const norm = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]/g, '_');

/** True when this command already runs limitcast's statusline (bin or `limitcast-hook.sh`). */
export function isLimitcastStatus(s) {
  return typeof s === 'string' && s.includes(MARK) && /\bstatusline\b/.test(s);
}

/** Grok is present when it has a config or sessions, not merely an empty GROK_HOME (tests create one). */
export function grokPresent(home = grokHome()) {
  return existsSync(join(home, 'config.toml')) || existsSync(join(home, 'sessions')) || existsSync(join(home, 'agent-host', 'sessions'));
}

/**
 * @param {string} [path]
 */
export const grokServers = (path = grokConfigPath()) => (existsSync(path) ? codexServers(readFileSync(path, 'utf8')) : []);

/**
 * MCP servers Grok actually called since `since`, from each session's events.jsonl (`mcp_tool_call_started.server_name`).
 * @param {number} since
 * @param {string} [root]
 */
export function grokUsedServers(since, root = grokRoot()) {
  /** @type {Set<string> & {observed?:boolean, complete?:boolean}} */
  const used = new Set();
  used.observed = false;
  used.complete = true;
  for (const file of grokSessionFiles(root, since, 'events.jsonl')) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      used.observed = true;
      if (!line.includes('"mcp_tool_call_started"')) continue;
      try {
        const ev = JSON.parse(line);
        if (ev?.type === 'mcp_tool_call_started' && typeof ev.server_name === 'string') used.add(norm(ev.server_name));
      } catch {
        used.complete = false; // torn line
      }
    }
  }
  hostUsedServers(since, grokAgentHostRoot(root), used);
  return used;
}

/**
 * MCP servers Grok Build called, from <agent-host>/projects/<project>/agent-transcripts/<session>/.
 * A session with usage but no transcript leaves the history incomplete.
 * @param {number} since
 * @param {string} hostSessions <agent-host>/sessions
 * @param {Set<string> & {observed?:boolean, complete?:boolean}} used
 */
function hostUsedServers(since, hostSessions, used) {
  const projects = join(dirname(hostSessions), 'projects');
  /** @type {Set<string>} */
  const seen = new Set();
  /** @param {unknown} name */
  const add = (name) => {
    if (typeof name === 'string' && name.trim()) used.add(norm(name.trim()));
    else used.complete = false;
  };
  /** @param {string} file */
  const scan = (file) => {
    const text = readFileSync(file, 'utf8');
    if (file.endsWith('.md')) {
      for (const part of text.split(/^\[tool_request: /m).slice(1)) {
        const end = part.indexOf(']\n');
        if (end < 0) continue;
        used.observed = true;
        const tool = part.slice(0, end);
        const args = part.slice(end + 2).split(/^### Turn /m)[0];
        if (tool === 'CallDynamicTool') {
          const ns = /^- namespace: (.+)$/m.exec(args)?.[1];
          if (ns || /^- toolName: /m.test(args)) add(ns);
        } else if (tool === 'Execute') scriptServers(args, used, add);
        else if (tool.startsWith('mcp__')) add(/^mcp__(.+?)__/.exec(tool)?.[1]);
      }
      return;
    }
    for (const line of text.split('\n')) {
      if (!line.includes('"tool_use"')) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        used.complete = false;
        continue;
      }
      const content = row?.message?.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block?.type !== 'tool_use' || typeof block.name !== 'string') continue;
        used.observed = true;
        if (block.name === 'CallDynamicTool') {
          // A malformed call that names neither a server nor a tool reached no server.
          if (block.input?.namespace !== undefined || block.input?.toolName !== undefined) add(block.input.namespace);
        } else if (block.name === 'Execute') scriptServers(String(block.input?.code ?? ''), used, add);
        else if (block.name.startsWith('mcp__')) add(/^mcp__(.+?)__/.exec(block.name)?.[1]);
      }
    }
  };
  /** @param {string} dir */
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl') || (basename(dir) === 'compaction' && /^segment_.*\.md$/.test(e.name))) {
        if (mtimeMs(p) >= since) scan(p);
      }
    }
  };
  try {
    if (existsSync(projects)) {
      for (const proj of readdirSync(projects, { withFileTypes: true })) {
        const transcripts = join(projects, proj.name, 'agent-transcripts');
        if (!proj.isDirectory() || !existsSync(transcripts)) continue;
        for (const s of readdirSync(transcripts, { withFileTypes: true })) {
          const p = join(transcripts, s.name);
          seen.add(s.name.replace(/\.jsonl$/, ''));
          if (s.isDirectory()) walk(p);
          else if (s.name.endsWith('.jsonl') && mtimeMs(p) >= since) scan(p);
        }
      }
    }
    if (grokAgentHostLedgers(hostSessions, since).some((l) => !seen.has(l.session))) used.complete = false;
  } catch {
    used.complete = false;
  }
}

/**
 * Servers an Execute cell calls through host.mcp.call. A server named by a variable cannot be read, so the history is incomplete.
 * @param {string} code
 * @param {{complete?:boolean}} used
 * @param {(name:unknown)=>void} add
 */
function scriptServers(code, used, add) {
  const calls = code.match(/host\.mcp\.call\s*\(/g)?.length ?? 0;
  if (!calls) return;
  const named = [...code.matchAll(/host\.mcp\.call\s*\(\s*\\?["'`]([\w.-]+)\\?["'`]/g)];
  for (const m of named) add(m[1]);
  if (named.length < calls) used.complete = false;
}

/**
 * Sizes from the newest interactive session (a subagent's child session is skipped: it carries its own prompt): the
 * system prompt Grok loaded, the tool list, and the instruction files (AGENTS.md and the like), all in characters, and
 * `at`, when the session started.
 * @param {string} [root]
 * @returns {{prompt:number, tools:number, agentsMd:number, at?:number}|null}
 */
export function grokStartup(root = grokRoot()) {
  const legacy = newestFiles(root, (n) => n === 'usage.json');
  // Grok Build keeps no startup breakdown on disk. An older legacy session would describe a setup no longer in use.
  const host = newestFile(grokAgentHostRoot(root), (n) => n === 'usage.json');
  if (host && (!legacy.length || mtimeMs(host) > mtimeMs(legacy[0]))) return null;
  for (const usage of legacy.slice(0, 40)) {
    const dir = dirname(usage);
    const json = (/** @type {string} */ n) => {
      try {
        return JSON.parse(readFileSync(join(dir, n), 'utf8'));
      } catch {
        return null;
      }
    };
    const summary = json('summary.json');
    if (summary?.session_kind === 'subagent') continue;
    const at = Date.parse(summary?.created_at);
    const size = (/** @type {string} */ n) => {
      const p = join(dir, n);
      return existsSync(p) ? statSync(p).size : 0;
    };
    const files = json('prompt_context.json')?.agents_md_files;
    const agentsMd = Array.isArray(files) ? files.reduce((a, f) => a + String(f?.content ?? '').length, 0) : 0;
    return { prompt: size('system_prompt.txt'), tools: size('tool_definitions.json'), agentsMd, ...(Number.isFinite(at) ? { at } : {}) };
  }
  return null;
}

/**
 * @param {{servers:{name:string, enabled:boolean|undefined}[], used:Set<string> & {observed?:boolean, complete?:boolean}, usedMonth?:(Set<string> & {observed?:boolean, complete?:boolean})|null, startup:{prompt:number, tools:number, agentsMd?:number}|null, days:number, keep?:string[]}} r
 *   keep: the `trim keep` list; unused servers on it are reported as kept and left out of `unused`.
 *   usedMonth: normalized names used in 30 days. Servers in it stay out of `unused`.
 */
export function grokTrimReport({ servers, used, usedMonth = null, startup, days, keep = [] }) {
  const on = servers.filter((s) => s.enabled !== false);
  const idle = on.filter((s) => !used.has(norm(s.name)));
  const kept = idle.filter((s) => keep.some((k) => norm(k) === norm(s.name)));
  const history = usedMonth ?? used;
  const unknown = history.complete === false || history.observed === false ? idle.filter((s) => !kept.includes(s)) : [];
  const standing = usedMonth ? idle.filter((s) => !kept.includes(s) && usedMonth.has(norm(s.name))) : [];
  const unused = idle.filter((s) => !kept.includes(s) && !standing.includes(s) && !unknown.includes(s));
  const tok = (/** @type {number} */ c) => `${(c / 4000).toFixed(1)}k`;
  const out = ['# limitcast trim --grok', ''];
  if (startup) {
    const files = startup.agentsMd ? ` and ~${tok(startup.agentsMd)} of instruction files` : '';
    const total = startup.prompt + startup.tools + (startup.agentsMd ?? 0);
    out.push(
      `Grok sessions start with ~${tok(startup.prompt)} tokens of system prompt, ~${tok(startup.tools)} of tool definitions${files}${startup.agentsMd ? ` (about ${tok(total)} in all, estimated from file sizes)` : ''}, re-sent on every turn.`,
      '',
    );
  }
  out.push(`## MCP servers: ${on.length} on, ${unused.length + standing.length} not used in ${days} days`);
  if (unknown.length)
    out.push(
      '',
      `Usage history is missing or incomplete; leaving ${unknown.length} unverified servers on. No pruning is authorized by missing telemetry.`,
    );
  if (standing.length)
    out.push('', `${standing.length} used in the last 30 days, so \`trim --apply\` leaves them on:`, ...standing.map((s) => `- ${s.name}`));
  if (!unused.length) out.push(kept.length || standing.length || unknown.length ? 'Nothing else to turn off.' : 'Every server that is on was used.');
  else
    out.push(
      ...unused.map((s) => `- ${s.name}`),
      '',
      `${usedMonth ? 'Turn the servers that have been quiet for 30 days off' : 'Turn them off'}: \`limitcast trim --grok --apply\` (backed up; \`--undo\` reverses it).`,
    );
  if (kept.length) out.push('', `Would keep (your keep-list): ${kept.map((s) => s.name).join(', ')}.`);
  out.push(
    '',
    'Each server that is on starts with every Grok session and adds its tool list to the context. Moving unused servers off is `enabled = false` in ~/.grok/config.toml.',
  );
  return {
    text: out.join('\n'),
    unused: unused.map((s) => s.name),
    standing: standing.map((s) => s.name),
    kept: kept.map((s) => s.name),
    unknown: unknown.map((s) => s.name),
  };
}

/**
 * Turn the named servers off in Grok's config.toml.
 * @param {string[]} names
 */
export function applyGrokTrim(names, { now = Date.now(), path = grokConfigPath() } = {}) {
  return withStateLock(() => {
    recoverTransaction(trimLedger());
    const ledger = loadTrimLedger();
    if (!names.length || !existsSync(path)) return [];
    let toml;
    const update = editText(path, (text) => {
      toml = text;
      return setEnabled(text, Object.fromEntries(names.map((n) => [n, false])));
    });
    const before = new Map(codexServers(toml).map((s) => [s.name, s.enabled]));
    copyFileSync(path, `${path}.limitcast-backup-${new Date(now).toISOString().replace(/[:.]/g, '-')}`);
    const servers = names.map((name) => ({ name, prev: before.get(name) ?? null }));
    commitTransaction(trimLedger(), [...ledger, { at: now, servers }], [update]);
    return servers;
  });
}

/** Reverse the last --apply. Servers the user turned back on stay on. */
export function undoGrokTrim({ path = grokConfigPath() } = {}) {
  return withStateLock(() => {
    recoverTransaction(trimLedger());
    const ledger = loadTrimLedger();
    const last = ledger.pop();
    if (!last || !existsSync(path)) return null;
    const update = editText(path, (toml) => {
      const off = new Set(
        codexServers(toml)
          .filter((s) => s.enabled === false)
          .map((s) => s.name),
      );
      return setEnabled(toml, Object.fromEntries(last.servers.filter((s) => off.has(s.name)).map((s) => [s.name, s.prev])));
    });
    copyFileSync(path, `${path}.limitcast-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    commitTransaction(trimLedger(), ledger, [update]);
    return last;
  });
}

/** @returns {{at:number, servers:{name:string, prev:boolean|null}[]}[]} */
function loadTrimLedger() {
  const entries = readLedger(trimLedger());
  if (entries.some((e) => !Array.isArray(e.servers))) throw new Error('invalid Grok trim ledger');
  return entries;
}

/**
 * Dollar caps for Grok windows, from `limitcast budget grok`. Grok keeps no % used on disk, so a cap is what
 * turns spend into a forecast the guard can block on.
 * @returns {{'5h'?:number, '7d'?:number}|null}
 */
export function getGrokBudget() {
  try {
    const b = JSON.parse(readFileSync(configFile(), 'utf8')).grokBudget;
    if (typeof b === 'number' && b > 0) return { '5h': b };
    if (b && typeof b === 'object') {
      /** @type {{'5h'?:number, '7d'?:number}} */
      const out = {};
      for (const win of /** @type {const} */ (['5h', '7d'])) if (typeof b[win] === 'number' && b[win] > 0) out[win] = b[win];
      return Object.keys(out).length ? out : null;
    }
  } catch {
    /* none */
  }
  return null;
}

/**
 * @param {number|null} usd
 * @param {'5h'|'7d'} [win]
 */
export function setGrokBudget(usd, win = '5h') {
  updateConfig((cfg) => {
    /** @type {{'5h'?:number, '7d'?:number}} */
    const cur = typeof cfg.grokBudget === 'number' ? { '5h': cfg.grokBudget } : { ...(cfg.grokBudget ?? {}) };
    if (usd === null) delete cur[win];
    else cur[win] = usd;
    return { ...cfg, grokBudget: Object.keys(cur).length ? cur : null };
  });
}

/**
 * Spend in the current aligned windows, in USD. Null when there is no Grok ledger.
 * @param {number} now
 * @param {string} [root]
 * @returns {{'5h':number, '7d':number}|null}
 */
export function grokSpend(now, root = grokRoot()) {
  const host = grokAgentHostRoot(root);
  if (!existsSync(root) && !existsSync(host)) return null;
  const turns = grokCosts(root, now - windowMs('7d'));
  if (!turns.length && !newestFile(root, (n) => n === 'usage.json') && !newestFile(host, (n) => n === 'usage.json')) return null;
  /** @type {{'5h':number, '7d':number}} */
  const out = { '5h': 0, '7d': 0 };
  for (const win of /** @type {const} */ (['5h', '7d'])) {
    const start = alignedStart(now, win);
    out[win] = turns.filter((t) => t.t >= start && t.t <= now).reduce((a, t) => a + t.usd, 0);
  }
  return out;
}

/**
 * API-equivalent dollars already recorded for the session this hook is in. Null when the ledger cannot be read.
 * @param {any} hook
 * @param {string} [root]
 * @returns {number|null}
 */
export function grokSessionUsd(hook, root = grokRoot()) {
  /** @type {string[]} */
  const dirs = [];
  const transcript = hook?.transcriptPath ?? hook?.transcript_path;
  if (typeof transcript === 'string') dirs.push(dirname(transcript));
  const id = hook?.sessionId ?? hook?.session_id;
  if (typeof id === 'string' && id && basename(id) === id) dirs.push(join(grokAgentHostRoot(root), id));
  if (typeof id === 'string' && existsSync(root)) {
    try {
      for (const proj of readdirSync(root, { withFileTypes: true })) {
        if (proj.isDirectory()) dirs.push(join(root, proj.name, id));
      }
    } catch {
      /* an unreadable sessions root */
    }
  }
  for (const dir of dirs) {
    try {
      const ledger = JSON.parse(readFileSync(join(dir, 'usage.json'), 'utf8'));
      const turns = Array.isArray(ledger?.turns) ? ledger.turns : [];
      const table = priceTable();
      let usd = 0;
      let any = false;
      for (const turn of turns) {
        const cost = turnUsd(turn, table);
        if (cost === null) continue;
        any = true;
        usd += cost;
      }
      if (any) return usd;
    } catch {
      /* the next candidate directory */
    }
  }
  return null;
}

const grokHoldFile = () => join(stateDir(), 'grok-prompt.json');

/**
 * Hold the next Grok message once when this session or the current 5-hour window is past the dollar cap.
 * The resend goes through. Null when there is no cap or the spend is still under it.
 * @param {any} hook
 * @param {number} now
 * @param {string} [root]
 */
export function grokPromptHold(hook, now, root = grokRoot()) {
  const cap = getGrokBudget()?.['5h'];
  if (!(typeof cap === 'number' && cap > 0)) return null;
  const windowUsd = grokSpend(now, root)?.['5h'] ?? 0;
  const sessionUsd = grokSessionUsd(hook, root) ?? 0;
  const usd = Math.max(windowUsd, sessionUsd);
  if (usd < cap) return null;
  const sid = String(hook?.sessionId ?? hook?.session_id ?? 'session');
  /** @type {Record<string, number>} */
  let seen = {};
  try {
    seen = JSON.parse(readFileSync(grokHoldFile(), 'utf8'));
  } catch {
    /* first hold */
  }
  if (seen[sid]) return null;
  const keep = Object.entries(seen)
    .filter(([k]) => k !== sid)
    .slice(-49);
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(grokHoldFile(), JSON.stringify(Object.fromEntries([...keep, [sid, now]])));
  return {
    hold: true,
    usd,
    cap,
    message:
      `limitcast: Grok is at $${usd.toFixed(2)} against your $${cap} 5-hour cap. Start a fresh session so the transcript stops being re-sent. ` +
      'Send this message again to go ahead anyway.',
  };
}

// Grok weekly %, opt-in (`limitcast grok-usage on`). Grok keeps no % on disk, so limitcast asks with the login already
// in auth.json. A Cursor login (`cursor::session`, issuer cursor.com) is sent only to api2.cursor.sh. An xAI login is
// sent only to grok.com (the call TokScale makes; checked 2026-10-27, not documented by xAI). Checked against a live
// Cursor session on 2026-12-09: grok.com rejects that token, and Cursor's current-period usage is the weekly percent.
// The login is read in this process and never stored or logged. Redirects are refused.
const QUOTA_URL = 'https://grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig';
const CURSOR_QUOTA_URL = 'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage';
const QUOTA_EVERY_MS = 5 * 60_000;
const quotaFile = () => join(stateDir(), 'grok-quota.json');

/** @typedef {{at:number, ok:boolean, error?:string, label?:string, pct?:number, reset?:number, readings:{t:number, pct:number, reset:number}[]}} QuotaState */

export function grokQuotaEnabled() {
  try {
    return JSON.parse(readFileSync(configFile(), 'utf8')).grokQuota === true;
  } catch {
    return false;
  }
}

/** @param {boolean} on */
export function setGrokQuota(on) {
  updateConfig((cfg) => ({ ...cfg, grokQuota: on }));
}

/** @returns {QuotaState} */
export function readGrokQuota() {
  try {
    return { at: 0, ok: false, readings: [], ...JSON.parse(readFileSync(quotaFile(), 'utf8')) };
  } catch {
    return { at: 0, ok: false, readings: [] };
  }
}

/** @param {QuotaState} s */
function writeGrokQuota(s) {
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(quotaFile(), JSON.stringify(s));
}

/** True when the feature is on, Grok is installed, and the last attempt is older than the refresh interval. */
export function grokQuotaDue(now, home = grokHome()) {
  return grokQuotaEnabled() && grokPresent(home) && now - readGrokQuota().at >= QUOTA_EVERY_MS;
}

/** Mark an attempt before a background refresh starts, so a burst of status lines starts only one. */
export function touchGrokQuota(now) {
  writeGrokQuota({ ...readGrokQuota(), at: now });
}

/**
 * Protobuf fields of one message as [field, value, wireType]: varints as numbers, length-delimited as Buffers,
 * fixed32 as its 4 bytes. Stops quietly at a truncated message.
 * @param {Buffer} buf
 * @returns {Generator<[number, any, number]>}
 */
function* fields(buf) {
  let pos = 0;
  const varint = () => {
    let r = 0;
    let mul = 1;
    while (pos < buf.length) {
      const b = buf[pos++];
      r += (b & 0x7f) * mul;
      if (!(b & 0x80)) return r;
      mul *= 128;
    }
    return null;
  };
  while (pos < buf.length) {
    const key = varint();
    if (key === null) return;
    const field = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === 0) {
      const v = varint();
      if (v === null) return;
      yield [field, v, 0];
    } else if (wire === 1) {
      if (pos + 8 > buf.length) return;
      pos += 8;
    } else if (wire === 2) {
      const len = varint();
      if (len === null || pos + len > buf.length) return;
      yield [field, buf.subarray(pos, pos + len), 2];
      pos += len;
    } else if (wire === 5) {
      if (pos + 4 > buf.length) return;
      yield [field, buf.subarray(pos, pos + 4), 5];
      pos += 4;
    } else return;
  }
}

/** Seconds of a protobuf Timestamp. @param {Buffer} msg */
const timestamp = (msg) => {
  for (const [f, v, w] of fields(msg)) if (f === 1 && w === 0) return /** @type {number} */ (v);
  return null;
};

/**
 * The billing cycle from a gRPC-web `GetGrokCreditsConfig` reply: % used and the cycle's start and end (epoch seconds).
 * Null when the reply holds no percentage.
 * @param {Uint8Array} body
 * @returns {{pct:number, start:number|null, end:number|null}|null}
 */
export function parseGrokBilling(body) {
  const buf = Buffer.from(body);
  for (let pos = 0; pos + 5 <= buf.length; ) {
    const flag = buf[pos];
    const len = buf.readUInt32BE(pos + 1);
    pos += 5;
    if (pos + len > buf.length) return null;
    const payload = buf.subarray(pos, pos + len);
    pos += len;
    if (flag & 0x80) continue; // trailers
    for (const [f, cfg, w] of fields(payload)) {
      if (f !== 1 || w !== 2) continue;
      let pct = null;
      let start = null;
      let end = null;
      for (const [g, v, ww] of fields(cfg)) {
        if (g === 1 && ww === 5) {
          const x = v.readFloatLE(0);
          if (Number.isFinite(x)) pct = Math.min(100, Math.max(0, x));
        } else if (g === 4 && ww === 2) start = timestamp(v);
        else if (g === 5 && ww === 2) end = timestamp(v);
      }
      if (pct !== null) return { pct, start, end };
    }
  }
  return null;
}

/** @param {unknown} issuer */
function isCursorIssuer(issuer) {
  if (typeof issuer !== 'string' || !issuer) return false;
  try {
    const host = new URL(issuer).hostname;
    return host === 'cursor.com' || host.endsWith('.cursor.com');
  } catch {
    return false;
  }
}

/**
 * Logins in auth.json. A Cursor session is separate from an xAI access token: grok.com does not accept it.
 * @param {string} home
 * @returns {{scope:string, key:string, cursor:boolean, expires:number}[]}
 */
function grokLogins(home) {
  try {
    const doc = JSON.parse(readFileSync(join(home, 'auth.json'), 'utf8'));
    return Object.entries(doc ?? {})
      .filter(([, v]) => typeof (/** @type {any} */ (v)?.key) === 'string' && /** @type {any} */ (v).key)
      .map(([scope, v]) => ({
        scope,
        key: /** @type {string} */ (/** @type {any} */ (v).key),
        cursor: scope === 'cursor::session' || isCursorIssuer(/** @type {any} */ (v).oidc_issuer),
        expires: Date.parse(/** @type {any} */ (v).expires_at),
      }));
  } catch {
    return [];
  }
}

/** @param {{expires:number}} login @param {number} now */
const loginExpired = (login, now) => Number.isFinite(login.expires) && login.expires <= now;

/** Epoch seconds. Cursor sends the cycle bounds as millisecond strings. @param {unknown} v */
function epochSeconds(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.trunc(n > 1e12 ? n / 1000 : n);
}

/**
 * Included-usage percent from Cursor's current-period reply. Null when it has no percent.
 * @param {any} doc
 * @returns {{pct:number, start:number|null, end:number|null}|null}
 */
export function parseCursorUsage(doc) {
  const raw = doc?.planUsage?.totalPercentUsed ?? doc?.planUsage?.autoPercentUsed;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return null;
  return { pct: Math.min(100, Math.max(0, n)), start: epochSeconds(doc.billingCycleStart), end: epochSeconds(doc.billingCycleEnd) };
}

/**
 * @param {string} token
 * @param {typeof fetch} fetchFn
 */
async function askGrok(token, fetchFn) {
  let r;
  try {
    r = await fetchFn(QUOTA_URL, {
      method: 'POST',
      redirect: 'error', // the login must never follow a redirect to another host
      signal: AbortSignal.timeout(8000),
      headers: {
        authorization: `Bearer ${token}`,
        'x-xai-token-auth': 'xai-grok-cli',
        accept: 'application/grpc-web+proto',
        'content-type': 'application/grpc-web+proto',
        'user-agent': 'limitcast', // says who is asking; grok.com gave the same answer as with a Grok client's User-Agent (checked 2026-10-27)
      },
      body: new Uint8Array([0, 0, 0, 0, 0]),
    });
  } catch {
    throw new Error('could not reach grok.com');
  }
  if (r.status === 401 || r.status === 403) throw new Error('Grok login expired: run `grok login`');
  if (!r.ok) throw new Error(`grok.com answered HTTP ${r.status}`);
  return parseGrokBilling(new Uint8Array(await r.arrayBuffer()));
}

/**
 * @param {string} token
 * @param {typeof fetch} fetchFn
 */
async function askCursor(token, fetchFn) {
  let r;
  try {
    r = await fetchFn(CURSOR_QUOTA_URL, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': 'limitcast',
      },
      body: '{}',
    });
  } catch {
    throw new Error('could not reach api2.cursor.sh');
  }
  if (r.status === 401 || r.status === 403) throw new Error('Cursor login expired: sign in again in Cursor');
  if (!r.ok) throw new Error(`Cursor answered HTTP ${r.status}`);
  try {
    return parseCursorUsage(JSON.parse(await r.text()));
  } catch {
    return null;
  }
}

/**
 * @param {QuotaState} next
 * @param {{pct:number, start:number|null, end:number|null}} b
 * @param {number} now
 */
function recordCycle(next, b, now) {
  const days = b.start !== null && b.end !== null ? Math.trunc((b.end - b.start) / 86400) : null;
  next.label = days !== null && days >= 6 && days <= 8 ? 'Weekly' : days !== null && days >= 27 && days <= 33 ? 'Monthly' : 'Credits';
  next.ok = true;
  next.pct = b.pct;
  if (b.end !== null) next.reset = b.end;
  delete next.error;
  const last = next.readings[next.readings.length - 1];
  if (next.label === 'Weekly' && b.end !== null && (!last || last.pct !== b.pct || last.reset !== b.end))
    next.readings = [...next.readings, { t: now, pct: b.pct, reset: b.end }];
}

/**
 * Ask Cursor, or grok.com when there is no live Cursor login, for the weekly % (at most every 5 minutes unless `force`), keep the reading, and say what happened.
 * Never throws: a failure is recorded in the state for `status` and `doctor`.
 * @param {number} now
 * @param {{force?:boolean, home?:string, fetchFn?:typeof fetch}} [opts]
 * @returns {Promise<QuotaState>}
 */
export async function refreshGrokQuota(now, { force = false, home = grokHome(), fetchFn = fetch } = {}) {
  const prev = readGrokQuota();
  if (!force && now - prev.at < QUOTA_EVERY_MS) return prev;
  /** @type {QuotaState} */
  const next = { ...prev, at: now, ok: false };
  delete next.error;
  const logins = grokLogins(home);
  const cursor = logins.find((login) => login.cursor && !loginExpired(login, now));
  const tokens = logins
    .filter((login) => !login.cursor)
    .sort((a, b) => Number(b.scope.includes('auth.x.ai')) - Number(a.scope.includes('auth.x.ai')))
    .map((login) => login.key);
  if (cursor) {
    try {
      const b = await askCursor(cursor.key, fetchFn);
      if (!b) next.error = 'Cursor sent a usage reply limitcast does not recognise';
      else recordCycle(next, b, now);
    } catch (e) {
      next.error = e instanceof Error ? e.message : 'unknown error';
    }
  } else if (!tokens.length) {
    next.error = logins.some((login) => login.cursor) ? 'Cursor login expired: sign in again in Cursor' : 'no Grok login found: run `grok login`';
  }
  if (!cursor) {
    for (const token of tokens) {
      try {
        const b = await askGrok(token, fetchFn);
        if (!b) {
          next.error = 'grok.com sent a billing reply limitcast does not recognise';
          continue;
        }
        recordCycle(next, b, now);
        break;
      } catch (e) {
        next.error = e instanceof Error ? e.message : 'unknown error';
      }
    }
  }
  next.readings = next.readings.filter((r) => r.t >= now - KEEP_MS);
  writeGrokQuota(next);
  return next;
}

/** Forecast samples from the recorded weekly readings; none unless the feature is on. @param {number} now @returns {Sample[]} */
export function grokQuotaSamples(now) {
  if (!grokQuotaEnabled()) return [];
  return readGrokQuota()
    .readings.filter((r) => r.t >= now - KEEP_MS)
    .map((r) => ({ t: r.t, src: 'grok', win: '7d', pct: r.pct, reset: r.reset }));
}

/**
 * Forecast samples for Grok: the real weekly % when `grok-usage` is on, plus spend against the user's dollar cap
 * for the windows with a cap (a weekly cap steps aside for the real %). Empty without either.
 * @param {number} now
 * @param {{root?:string, budget?:ReturnType<typeof getGrokBudget>}} [opts]
 * @returns {Sample[]}
 */
export function grokSamples(now, { root = grokRoot(), budget = getGrokBudget() } = {}) {
  const quota = grokQuotaSamples(now);
  if (!budget) return quota;
  const since = now - windowMs('7d');
  const turns = grokCosts(root, since);
  /** @type {Sample[]} */
  const out = [...quota];
  for (const win of /** @type {const} */ (['5h', '7d'])) {
    const cap = budget[win];
    if (!(cap > 0)) continue;
    if (win === '7d' && quota.length) continue;
    const start = alignedStart(now, win);
    const reset = (start + windowMs(win)) / 1000;
    let spent = 0;
    for (const t of turns) {
      if (t.t < start || t.t > now) continue;
      spent += t.usd;
      out.push({ t: t.t, src: 'grok', win, pct: Math.min(100, (spent / cap) * 100), reset });
    }
    out.push({ t: now, src: 'grok', win, pct: Math.min(100, (spent / cap) * 100), reset });
  }
  return out;
}

/**
 * Past Grok window readings for `results` and the value rollup: for every 5-hour and 7-day window since `since`,
 * the running spend against the user's dollar cap, one reading per turn. `grokSamples` only builds the current
 * window, which left every earlier Grok block without readings and made `results` invent its outcome.
 * Real weekly readings (`grok-usage on`) replace a 7-day cap, as in `grokSamples`.
 * @param {number} since epoch ms
 * @param {number} now epoch ms
 * @param {{root?:string, budget?:ReturnType<typeof getGrokBudget>}} [opts]
 * @returns {Sample[]}
 */
export function grokHistory(since, now, { root = grokRoot(), budget = getGrokBudget() } = {}) {
  const quota = grokQuotaSamples(now).filter((s) => s.t >= since);
  if (!budget) return quota;
  const turns = grokCosts(root, since);
  /** @type {Sample[]} */
  const out = [...quota];
  for (const win of /** @type {const} */ (['5h', '7d'])) {
    const cap = budget[win];
    if (!(cap > 0) || (win === '7d' && quota.length)) continue;
    const len = windowMs(win);
    for (let start = alignedStart(since, win); start <= now; start += len) {
      let spent = 0;
      for (const t of turns) {
        if (t.t < start || t.t >= start + len || t.t > now) continue;
        spent += t.usd;
        out.push({ t: t.t, src: 'grok', win, pct: Math.min(100, (spent / cap) * 100), reset: (start + len) / 1000 });
      }
    }
  }
  return out;
}

/**
 * Wire Grok's status line and, with `guard`, a PreToolUse hook on `spawn_subagent`.
 * @param {{guard:boolean, alerts?:boolean, self:string, home?:string, shareNotice?:boolean}} opts
 * @returns {string[]}
 */
export function installGrok(options, files) {
  if (!files) return editFiles(join(stateDir(), 'install-state.json'), (files) => installGrok(options, files));
  const { guard, alerts = false, self, home = grokHome(), shareNotice = false } = options;
  if (!grokPresent(home)) return [];
  const changes = [];
  const cfgPath = join(home, 'config.toml');
  if (existsSync(cfgPath)) {
    const prev = files.read(cfgPath);
    const next = wrapGrokStatusLine(prev, self);
    if (next !== prev) {
      const snap = statusLineTable(prev);
      // Remember the user's table once; never snapshot a wrap we already own (launcher path includes "limitcast").
      if (!isLimitcastStatus(snap ?? '') && (snap || files.read(statusLedger()) === null))
        files.write(statusLedger(), JSON.stringify({ previous: snap }));
      files.write(cfgPath, next);
      changes.push(
        isLimitcastStatus(statusLineCommand(prev)) ? 'Grok status line already installed (command path refreshed)' : 'wrapped the Grok status line',
      );
    }
  }
  const path = join(home, 'hooks', 'limitcast.json');
  // One file holds both parts, so installing one never drops the other that an earlier install added.
  const prev = files.read(path) ?? '';
  const previous = grokHookSettings(prev);
  const mine = prev.includes(MARK) ? prev : '';
  const wantGuard = guard || /\bsubagent-receipt\b/.test(mine);
  const wantAlerts = alerts || /\b(?:tool-check|tool-limit|drift --hook)\b/.test(mine);
  if (wantGuard || wantAlerts) {
    /** @type {Record<string, any[]>} */
    const hooks = {};
    if (wantGuard) {
      hooks.PreToolUse = [{ matcher: 'spawn_subagent', hooks: [{ type: 'command', command: `${self} guard`, timeout: 10 }] }];
      hooks.UserPromptSubmit = [{ hooks: [{ type: 'command', command: `${self} prompt-check --src grok`, timeout: 10 }] }];
      // A subagent's stop clears the duplicate-spawn hold (the payload carries `subagentType`, not `agent_type`).
      hooks.SubagentStop = [{ hooks: [{ type: 'command', command: `${self} subagent-receipt`, timeout: 15 }] }];
    }
    if (wantAlerts) {
      // Grok accepts Claude's tool names in a matcher (Read is read_file) and its MCP calls as mcp__server__tool.
      (hooks.PreToolUse ??= []).push({
        matcher: TOOL_LIMIT_MATCHER,
        hooks: [{ type: 'command', command: `${self} tool-limit --src grok`, timeout: 10 }],
      });
      // The optimizer PostToolUse hook matches every tool. When it is installed, it carries the notice too,
      // so Grok does not start a second process for Bash, Read, Grep, WebFetch and MCP.
      if (!shareNotice) {
        hooks.PostToolUse = [
          { matcher: 'Bash|Read|Grep|WebFetch|mcp__.*', hooks: [{ type: 'command', command: `${self} tool-check --src grok`, timeout: 10 }] },
        ];
      }
      hooks.SessionStart = [{ hooks: [{ type: 'command', command: `${self} drift --hook --src grok`, timeout: 15 }] }];
    }
    files.write(path, `${JSON.stringify({ ...previous, hooks }, null, 2)}\n`);
    if (guard) changes.push('added the Grok subagent guard (matcher spawn_subagent) and its subagent-stop hook');
    if (alerts)
      changes.push(
        shareNotice
          ? 'added the Grok starting-context alert and fat-tool limit check; the large tool-output notice runs in the optimizer hook'
          : 'added the Grok starting-context alert, large tool-output notice and fat-tool limit check',
      );
  }
  return changes;
}

/**
 * Remove the Grok hook file and restore the previous [ui.status_line] table.
 * @param {{home?:string}} [opts]
 */
export function uninstallGrok(options = {}, files) {
  if (!files) return editFiles(join(stateDir(), 'install-state.json'), (files) => uninstallGrok(options, files));
  const { home = grokHome() } = options;
  const changes = [];
  const hook = join(home, 'hooks', 'limitcast.json');
  if (existsSync(hook)) {
    const text = files.read(hook);
    if (text.includes(MARK)) {
      const cfg = grokHookSettings(text);
      if (Object.keys(cfg).some((key) => key !== 'hooks')) files.write(hook, `${JSON.stringify({ ...cfg, hooks: {} }, null, 2)}\n`);
      else files.remove(hook);
      changes.push('removed the Grok subagent guard');
    }
  }
  const cfgPath = join(home, 'config.toml');
  if (existsSync(cfgPath)) {
    const toml = files.read(cfgPath);
    if (isLimitcastStatus(statusLineCommand(toml))) {
      const previous = JSON.parse(files.read(statusLedger()) ?? '{"previous":null}').previous;
      if (previous !== null && typeof previous !== 'string') throw new Error('invalid Grok status-line recovery record');
      files.write(cfgPath, restoreStatusLine(toml, previous));
      changes.push(previous ? 'restored the Grok status line' : 'removed the Grok status line');
    }
  }
  return changes;
}

/** This dedicated file is replaced as a unit; refuse foreign commands instead of deleting them. */
function grokHookSettings(text) {
  const cfg = JSON.parse(text || '{}');
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) || (cfg.hooks && (typeof cfg.hooks !== 'object' || Array.isArray(cfg.hooks))))
    throw new Error('invalid Grok hook settings');
  for (const entries of Object.values(cfg.hooks ?? {})) {
    if (!Array.isArray(entries) || entries.some((e) => !e || !Array.isArray(e.hooks))) throw new Error('invalid Grok hook groups');
    for (const entry of entries)
      if (
        entry.hooks.some(
          (h) =>
            !h ||
            typeof h.command !== 'string' ||
            !h.command.includes(MARK) ||
            !/\b(?:guard|subagent-receipt|tool-check|tool-limit|drift --hook|prompt-check)\b/.test(h.command),
        )
      )
        throw new Error('preserve Grok hook file with commands not owned by Limitcast');
  }
  return cfg;
}

/**
 * @param {string} [home]
 * @returns {{ok:boolean, line:string}[]}
 */
export function grokDoctor(home = grokHome()) {
  if (!grokPresent(home)) return [];
  /** @type {{ok:boolean, line:string}[]} */
  const out = [];
  const cfgPath = join(home, 'config.toml');
  const toml = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8') : '';
  const sl = isLimitcastStatus(statusLineCommand(toml));
  out.push({
    ok: sl,
    line: sl ? 'Grok status-line recorder installed' : 'Grok status-line recorder missing: run `limitcast install`',
  });
  const hook = join(home, 'hooks', 'limitcast.json');
  let guard = false;
  try {
    const cfg = JSON.parse(readFileSync(hook, 'utf8'));
    guard = JSON.stringify(cfg).includes('spawn_subagent') && JSON.stringify(cfg).includes(MARK);
  } catch {
    /* absent */
  }
  out.push({
    ok: true,
    line: guard ? 'Grok subagent guard installed' : 'Grok subagent guard not installed (optional: `limitcast install --guard`)',
  });
  const budget = getGrokBudget();
  if (grokQuotaEnabled()) {
    const q = readGrokQuota();
    const ago = q.at ? `${Math.max(0, Math.round((Date.now() - q.at) / 60_000))} min ago` : 'not yet';
    out.push(
      q.ok
        ? { ok: true, line: `Grok ${q.label?.toLowerCase() ?? 'usage'}: ${Math.round(q.pct ?? 0)}% used (checked ${ago})` }
        : { ok: false, line: `Grok usage unavailable (checked ${ago}): ${q.error ?? 'no reading yet'}` },
    );
  } else if (guard && !budget)
    out.push({
      ok: true,
      line: 'Grok has no % limit on disk: turn on the weekly % with `limitcast grok-usage on`, or set a 5-hour dollar cap so the guard can block (`limitcast budget grok <usd>`)',
    });
  else if (budget)
    out.push({
      ok: true,
      line: `Grok budget: ${Object.entries(budget)
        .map(([w, v]) => `${w} $${v}`)
        .join(', ')}`,
    });
  return out;
}

/**
 * Wrap or insert [ui.status_line] so it runs `self statusline`, keeping an existing command underneath.
 * @param {string} toml
 * @param {string} self
 */
export function wrapGrokStatusLine(toml, self) {
  const cmd = `${self} statusline`;
  const range = tableRange(toml, 'ui.status_line');
  if (!range) {
    const block = ['', '[ui.status_line]', 'type = "command"', `command = ${tomlString(`${cmd}`)}`, 'refresh_interval = 60', ''].join('\n');
    return `${toml.trimEnd()}${block}`;
  }
  const keys = parseTable(range.body);
  const current = keys.command ?? '';
  const inner = isLimitcastStatus(current) ? unwrapStatusline(current) : current;
  keys.type = 'command';
  keys.command = inner ? `${cmd} -- sh -c ${shQuote(inner)}` : cmd;
  delete keys.items; // builtin item lists are not valid on a command row
  if (keys.refresh_interval === undefined) keys.refresh_interval = '60';
  return toml.slice(0, range.start) + renderTable('ui.status_line', keys, range.body) + toml.slice(range.end);
}

/**
 * The [ui.status_line] table text, or null when the file has none.
 * @param {string} toml
 */
export function statusLineTable(toml) {
  const range = tableRange(toml, 'ui.status_line');
  return range ? range.body.trim() : null;
}

/**
 * @param {string} toml
 * @param {string|null} previous
 */
export function restoreStatusLine(toml, previous) {
  const range = tableRange(toml, 'ui.status_line');
  if (!range) return toml;
  if (!previous) {
    const before = toml.slice(0, range.start).trimEnd();
    const after = toml.slice(range.end).replace(/^\n+/, '');
    return after ? `${before}\n\n${after}` : `${before}\n`;
  }
  return `${toml.slice(0, range.start)}${previous.trim()}${toml.slice(range.end)}`;
}

/**
 * A one-line session summary from Grok's status-line JSON (model, context %, session cost).
 * @param {any} feed
 */
/**
 * Set or clear a Grok `[subagents.models]` pin. A non-grok model (or null) removes that type's key.
 * @param {string} type
 * @param {string|null} model
 * @param {{path?:string}} [opts]
 */
export function applyGrokSubagentModel(type, model, { path = grokConfigPath() } = {}) {
  if (!existsSync(path)) return false;
  const grokId = typeof model === 'string' && /^grok-[a-z0-9.-]+$/i.test(model) ? model : null;
  const prev = readFileSync(path, 'utf8');
  const next = patchGrokSubagentModel(prev, type, grokId);
  if (next === prev) return false;
  backup(path);
  writeText(path, next);
  return true;
}

/**
 * Pure TOML patch for `[subagents.models.<type>]`. `model` null deletes the key; an empty table is removed.
 * @param {string} toml
 * @param {string} type
 * @param {string|null} model
 */
export function patchGrokSubagentModel(toml, type, model) {
  const key = type.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!key) return toml;
  const range = tableRange(toml, 'subagents.models');
  if (!range) {
    if (!model) return toml;
    return `${toml.trimEnd()}\n\n[subagents.models]\n${key} = ${tomlString(model)}\n`;
  }
  const keys = parseTable(range.body);
  if (model) keys[key] = model;
  else delete keys[key];
  if (!Object.keys(keys).length) {
    const before = toml.slice(0, range.start).trimEnd();
    const after = toml.slice(range.end).replace(/^\n+/, '');
    return after ? `${before}\n\n${after}` : `${before}\n`;
  }
  return toml.slice(0, range.start) + renderTable('subagents.models', keys, range.body) + toml.slice(range.end);
}

export function grokSessionLine(feed) {
  if (!feed || typeof feed !== 'object') return '';
  if (feed.rate_limits) return ''; // Claude Code feed
  const bits = [];
  if (typeof feed.model?.display_name === 'string' && feed.model.display_name) bits.push(feed.model.display_name);
  const pct = Number(feed.context_window?.used_percentage);
  if (Number.isFinite(pct)) bits.push(`${pct}% ctx`);
  const usd = Number(feed.cost?.total_cost_usd);
  if (Number.isFinite(usd) && usd >= 0.005) bits.push(`$${usd.toFixed(2)}`);
  return bits.join(' · ');
}

/** Epoch-aligned window start for `win` ("5h", "7d"). */
export function alignedStart(now, win) {
  const len = windowMs(win);
  return Math.floor(now / len) * len;
}

/**
 * @param {string} root
 * @param {number} since
 * @returns {{t:number, usd:number}[]}
 */
function grokCosts(root, since) {
  /** @type {{t:number, usd:number}[]} */
  const out = [];
  const table = priceTable();
  const files = [...grokSessionFiles(root, since, 'usage.json'), ...grokAgentHostLedgers(grokAgentHostRoot(root), since).map((l) => l.file)];
  for (const file of files) {
    let ledger;
    try {
      ledger = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    for (const turn of Array.isArray(ledger?.turns) ? ledger.turns : []) {
      const t = Date.parse(turn?.endedAt);
      if (!Number.isFinite(t) || t < since) continue;
      out.push({ t, usd: turnUsd(turn, table) ?? 0 });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Dollars of one Grok turn: the cost Grok recorded, else (Grok Build records none) its tokens at list prices.
 * Null when neither is available.
 * @param {any} turn
 * @param {ReturnType<typeof priceTable>} table
 */
function turnUsd(turn, table) {
  const ticks = turn?.costUsdTicks == null ? NaN : Number(turn.costUsdTicks);
  if (Number.isFinite(ticks) && ticks >= 0) return ticks / TICKS;
  const models = turn?.modelUsage && typeof turn.modelUsage === 'object' ? Object.entries(turn.modelUsage) : [];
  const parts = models.length > 1 ? models.map(([model, m]) => ({ ...m, primaryModelId: model, endedAt: turn.endedAt })) : [turn];
  let usd = 0;
  let any = false;
  for (const part of parts) {
    const [u] = grokUsage({ turns: [part] }, '', '');
    const cost = u ? callCost(u, table) : null;
    if (cost === null) continue;
    any = true;
    usd += cost;
  }
  return any ? usd : null;
}

/**
 * @param {string} root
 * @param {number} since
 * @param {string} name
 */
function grokSessionFiles(root, since, name) {
  if (!existsSync(root)) return [];
  /** @type {string[]} */
  const out = [];
  for (const proj of readdirSync(root, { withFileTypes: true })) {
    if (!proj.isDirectory()) continue;
    for (const sess of readdirSync(join(root, proj.name), { withFileTypes: true })) {
      const file = join(root, proj.name, sess.name, name);
      if (sess.isDirectory() && existsSync(file) && statSync(file).mtimeMs >= since) out.push(file);
    }
  }
  return out;
}

/**
 * @param {string} dir
 * @param {(name:string)=>boolean} keep
 */
function newestFile(dir, keep) {
  return newestFiles(dir, keep)[0] ?? null;
}

/**
 * Every file under `dir` that `keep` accepts, newest first.
 * @param {string} dir
 * @param {(name:string)=>boolean} keep
 * @returns {string[]}
 */
function newestFiles(dir, keep) {
  if (!existsSync(dir)) return [];
  /** @type {{p:string, m:number}[]} */
  const found = [];
  /** @param {string} d */
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (keep(e.name)) {
        const m = mtimeMs(p);
        if (Number.isFinite(m)) found.push({ p, m });
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => b.m - a.m).map((f) => f.p);
}

/** @param {string} path @param {string} text */
function writeText(path, text) {
  const tmp = `${path}.limitcast-tmp-${process.pid}-${Date.now().toString(36)}`;
  const mode = existsSync(path) ? statSync(path).mode & 0o777 : 0o600;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(tmp, text, { mode });
  chmodSync(tmp, mode);
  renameRetrying(tmp, path);
}

/**
 * Peel nested `self statusline -- sh -c '...'` wraps until the original command, or '' if there was none.
 * @param {string} command
 */
function unwrapStatusline(command) {
  let cur = command;
  for (let i = 0; i < 8 && isLimitcastStatus(cur); i++) {
    const rest = cur.split(' statusline -- ')[1];
    if (!rest) return '';
    const m = rest.match(/^sh -c '((?:[^']|'\\'')*)'$/);
    if (m) {
      cur = m[1].replace(/'\\''/g, "'");
      continue;
    }
    const plain = rest.match(/^sh -c (\S+)$/);
    cur = plain ? plain[1] : rest;
  }
  return isLimitcastStatus(cur) ? '' : cur;
}

/** The [ui.status_line] command value, or ''. */
function statusLineCommand(toml) {
  const range = tableRange(toml, 'ui.status_line');
  return range ? (parseTable(range.body).command ?? '') : '';
}

/** @param {string} path */
function backup(path) {
  if (existsSync(path)) copyFileSync(path, `${path}.limitcast-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
}

/** @param {string} s */
const tomlString = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** @param {string} s */
const shQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

/**
 * @param {string} toml
 * @param {string} name
 * @returns {{start:number, end:number, body:string}|null}
 */
function tableRange(toml, name) {
  const re = new RegExp(`^\\[${name.replaceAll('.', '\\.')}\\][ \\t]*$`, 'm');
  const m = re.exec(toml);
  if (!m) return null;
  const start = m.index;
  const rest = toml.slice(start + m[0].length);
  const next = rest.search(/\n\[/);
  const end = next < 0 ? toml.length : start + m[0].length + next;
  return { start, end, body: toml.slice(start, end) };
}

/** @param {string} body */
function parseTable(body) {
  /** @type {Record<string, string>} */
  const keys = {};
  for (const line of body.split('\n').slice(1)) {
    const m = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    keys[m[1]] = unquote(m[2].trim());
  }
  return keys;
}

/** @param {string} v */
function unquote(v) {
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    const inner = v.slice(1, -1);
    return v.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner;
  }
  return v;
}

/**
 * @param {string} name
 * @param {Record<string, string>} keys
 * @param {string} previousBody
 */
function renderTable(name, keys, previousBody) {
  const order = [];
  for (const line of previousBody.split('\n').slice(1)) {
    const m = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line);
    if (m && keys[m[1]] !== undefined && !order.includes(m[1])) order.push(m[1]);
  }
  for (const k of Object.keys(keys)) if (!order.includes(k)) order.push(k);
  const lines = [`[${name}]`];
  for (const k of order) {
    const v = keys[k];
    lines.push(k === 'refresh_interval' && /^\d+$/.test(v) ? `${k} = ${v}` : `${k} = ${tomlString(v)}`);
  }
  return `${lines.join('\n')}\n`;
}
