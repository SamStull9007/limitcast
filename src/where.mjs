// @ts-check
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fmt } from './report.mjs';
import { attachmentPieces, pieceDiff } from './startup.mjs';
import { stateDir, writeAtomic } from './store.mjs';
import { BIG_RESULT, tipFor, toolKey } from './toolcheck.mjs';
import { jsonlFiles, jsonlLines, oldestFirst } from './usage.mjs';

// `limitcast report --why`: where the new tokens went, which is what moves the limit (cached reads barely count).
// A model call's new tokens are input + cache writes + output. The input of call i is what entered the context since
// call i-1: its own output (written to the cache) plus the tool results it asked for plus your messages. So the input
// of call i, less call i-1's output, is attributed to the tools call i-1 used. Claude Code transcripts only.

/** @typedef {{t:number, input:number, cacheWrite:number, cacheRead:number, output:number, tools:string[], side:boolean, entry:string, project:string, model?:string, prompt?:string, agentType?:string, startup?:import('./startup.mjs').Piece[]}} Call
 *  prompt: first words of the session's first message, on its first main-thread call; agentType: a subagent transcript's type, on its first call; startup: context loaded before the first response */

const COLD_MIN = 100_000; // prompt size from which a missed cache is called a rebuild after idle
const NO_TOOL = '(your messages)';
const TIP_MIN_PER_CALL = 2000; // a tip is only worth showing for a source whose results average at least this many new tokens

/**
 * The first words of a transcript line that is the session's own first message, else undefined.
 * @param {string} line
 */
function firstPrompt(line) {
  try {
    const ev = JSON.parse(line);
    if (ev?.type !== 'user' || ev.isSidechain || ev.isMeta) return undefined;
    const c = ev.message?.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join(' ') : '';
    return text.replace(/\s+/g, ' ').trim().slice(0, 80) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * One transcript's model calls in order. A call's usage repeats on every content block it streamed, so calls are
 * merged by message id and their tool_use names collected. The first main-thread call also carries the session's
 * first words (`prompt`), which tell a scheduled job's runs apart.
 * @param {string} file
 * @returns {Promise<Call[]>}
 */
export async function readCalls(file) {
  /** @type {Map<string, Call>} */
  const calls = new Map();
  /** @type {string|undefined} */
  let prompt;
  /** @type {import('./startup.mjs').Piece[]} */
  const startup = [];
  let startupOpen = true;
  for await (const line of jsonlLines(file)) {
    if (startupOpen && line.includes('"type":"attachment"')) {
      try {
        const ev = JSON.parse(line);
        if (ev?.type === 'attachment') startup.push(...attachmentPieces(ev.attachment));
      } catch {
        /* a torn line: the call list is what matters */
      }
    }
    if (prompt === undefined && line.includes('"type":"user"')) prompt = firstPrompt(line);
    if (!line.includes('"usage"')) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    const m = ev?.message;
    const u = m?.usage;
    const t = Date.parse(ev?.timestamp);
    if (ev?.type !== 'assistant' || !u || !Number.isFinite(t)) continue;
    startupOpen = false;
    const id = `${m.id ?? ''}:${ev.requestId ?? ''}`;
    let c = calls.get(id);
    if (!c || id === ':') {
      c = {
        t,
        input: u.input_tokens ?? 0,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        output: u.output_tokens ?? 0,
        tools: [],
        side: !!ev.isSidechain,
        entry: String(ev.entrypoint ?? ''),
        project: ev.cwd ?? '',
        model: String(m.model ?? ''),
        ...(id !== ':' ? { id } : {}),
      };
      calls.set(id === ':' ? `line${calls.size}` : id, c);
    }
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type === 'tool_use' && typeof b.name === 'string' && !c.tools.includes(toolKey(b.name))) c.tools.push(toolKey(b.name));
    }
  }
  const all = [...calls.values()];
  const first = all.find((c) => !c.side);
  if (first && prompt) first.prompt = prompt;
  if (first && startup.length) first.startup = startup;
  // A subagent's transcript has its type in a file next to it: agent-<id>.jsonl and agent-<id>.meta.json.
  if (all.length && /[/\\]subagents[/\\]/.test(file)) {
    try {
      const type = JSON.parse(readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')).agentType;
      if (typeof type === 'string') all[0].agentType = type;
    } catch {
      /* no meta file: the type stays unknown */
    }
  }
  return all;
}

/**
 * Sort a week of calls into categories. The categories add up to `total` exactly.
 * @param {Call[][]} sessions one entry per transcript, calls in order
 * @param {number} since epoch ms; earlier calls are skipped (they still serve as the previous call)
 */
export function attribute(sessions, since = 0) {
  const r = {
    total: 0,
    subagents: 0,
    startInteractive: 0,
    startHeadless: 0,
    sessionsInteractive: 0,
    sessionsHeadless: 0,
    rebuilds: 0,
    output: 0,
    other: 0,
    /** @type {Map<string, {tokens:number, calls:number}>} */
    tools: new Map(),
    /** @type {{tokens:number, tool:string, t:number, project:string}[]} */
    steps: [],
    /** @type {{t:number, tokens:number, size:number, calls:number, prompt:string, project:string, entry:string, tools:string[], startup?:import('./startup.mjs').Piece[]}[]} headless session starts: when, new tokens, the whole starting prompt (cached or not), and the tools the run called */
    starts: [],
    /** @type {Map<string, number>} every new token, by model */
    byModel: new Map(),
    /** @type {Map<string, {type:string, model:string, tokens:number, runs:number}>} subagent new tokens, by type and model */
    subagentsBy: new Map(),
  };
  /** @param {Call} c */
  const byModel = (c) => {
    const k = c.model || '(unknown)';
    r.byModel.set(k, (r.byModel.get(k) ?? 0) + c.input + c.cacheWrite + c.output);
  };
  for (const calls of sessions) {
    const main = calls.filter((c) => !c.side);
    const type = calls.find((c) => c.agentType)?.agentType ?? '(unknown)';
    const counted = new Set(); // one run per transcript for each type and model
    /** @type {(typeof r.starts)[number]|null} */
    let headlessStart = null;
    for (const c of calls.filter((x) => x.side && x.t >= since)) {
      const n = c.input + c.cacheWrite + c.output;
      r.total += n;
      r.subagents += n;
      byModel(c);
      const k = `${type}\0${c.model || '(unknown)'}`;
      const e = r.subagentsBy.get(k) ?? { type, model: c.model || '(unknown)', tokens: 0, runs: 0 };
      e.tokens += n;
      if (!counted.has(k)) {
        counted.add(k);
        e.runs++;
      }
      r.subagentsBy.set(k, e);
    }
    main.forEach((c, i) => {
      if (c.t < since) return;
      r.total += c.input + c.cacheWrite + c.output;
      byModel(c);
      r.output += c.output;
      if (i === 0) {
        const interactive = c.entry === 'cli';
        r[interactive ? 'startInteractive' : 'startHeadless'] += c.input + c.cacheWrite;
        r[interactive ? 'sessionsInteractive' : 'sessionsHeadless']++;
        if (!interactive) {
          headlessStart = {
            t: c.t,
            tokens: c.input + c.cacheWrite,
            size: c.input + c.cacheWrite + c.cacheRead,
            calls: main.filter((x) => x.t >= since).length,
            prompt: c.prompt ?? '',
            project: c.project,
            entry: c.entry,
            tools: [...c.tools],
            ...(c.startup?.length ? { startup: c.startup } : {}),
          };
          r.starts.push(headlessStart);
        }
        return;
      }
      if (headlessStart) {
        for (const tool of c.tools) if (!headlessStart.tools.includes(tool)) headlessStart.tools.push(tool);
      }
      const p = main[i - 1];
      r.output += p.output; // the previous call's output, written to the cache again as this call's input
      const added = c.input + c.cacheWrite - p.output;
      const prompt = p.input + p.cacheRead + p.cacheWrite;
      if (added <= 0) r.other += added;
      else if (prompt > COLD_MIN && c.cacheRead < prompt / 2) r.rebuilds += added;
      else {
        const tool = p.tools.length > 1 ? 'several tools in one step' : (p.tools[0] ?? NO_TOOL);
        const e = r.tools.get(tool) ?? { tokens: 0, calls: 0 };
        e.tokens += added;
        e.calls++;
        r.tools.set(tool, e);
        r.steps.push({ tokens: added, tool, t: c.t, project: c.project });
      }
    });
  }
  return r;
}

/**
 * The largest slices of new Claude tokens, for the local dashboard. Cached reads are not included.
 * @param {ReturnType<typeof attribute>|null|undefined} r
 * @returns {{label:string, tokens:number, share:number}[]}
 */
export function whySlices(r) {
  if (!r?.total) return [];
  const toolTokens = [...r.tools.values()].reduce((a, e) => a + e.tokens, 0);
  return /** @type {[string, number][]} */ ([
    ['Subagents', r.subagents],
    ['Interactive starts', r.startInteractive],
    ['Headless starts', r.startHeadless],
    ['Cache rebuilds', r.rebuilds],
    ['Tool results', toolTokens],
    ['Model output', r.output],
    ['Other', r.other],
  ])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, tokens]) => ({ label, tokens, share: Math.round((tokens / r.total) * 100) }));
}

/**
 * Markdown: where the new tokens went, tool results by source, the largest single steps.
 * @param {ReturnType<typeof attribute>} r
 * @param {{since:number, now:number, calib?:{fresh:number}|null}} o calib.fresh: % of a 5-hour window per million new tokens
 */
export function whyReport(r, { since, now, calib }) {
  const day = (/** @type {number} */ t) => new Date(t).toLocaleDateString('sv-SE');
  const lines = ['# limitcast: where your new tokens went', '', `${day(since)} to ${day(now)} · Claude Code only`, ''];
  if (!r.total) return [...lines, 'No Claude Code usage in this period.'].join('\n');
  const toolTokens = [...r.tools.values()].reduce((a, e) => a + e.tokens, 0);
  const windows = (/** @type {number} */ n) => {
    if (!calib) return '';
    const w = ((n / 1e6) * calib.fresh) / 100;
    return ` | ≈${w < 10 ? w.toFixed(1) : Math.round(w)}`;
  };
  const share = (/** @type {number} */ n) => `${Math.round((n / r.total) * 100)}%`;
  const rows = /** @type {[string, number][]} */ ([
    ['Subagents', r.subagents],
    [`Session starts, interactive (${r.sessionsInteractive})`, r.startInteractive],
    [`Session starts, headless runs (${r.sessionsHeadless})`, r.startHeadless],
    ['Cache rebuilds after an idle pause', r.rebuilds],
    ['Tool results', toolTokens],
    ['Model output (generated, then cached on the next call)', r.output],
    ['Other', r.other],
  ])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  lines.push(`${fmt(r.total)} new tokens (input, cache writes and output; cached reads are left out).`, '');
  lines.push(`| where | new tokens | share${calib ? ' | 5-hour windows' : ''} |`, `|---|---:|---:${calib ? '|---:' : ''}|`);
  for (const [k, n] of rows) lines.push(`| ${k} | ${fmt(n)} | ${share(n)}${windows(n)} |`);
  if (r.starts.length) lines.push('', 'Headless runs by job: `limitcast report --jobs`.');

  if (r.subagentsBy.size) {
    lines.push(
      '',
      '## Subagents by type and model',
      '',
      '| type | model | runs | new tokens | share of subagent tokens | per run |',
      '|---|---|---:|---:|---:|---:|',
    );
    for (const e of [...r.subagentsBy.values()].sort((a, b) => b.tokens - a.tokens).slice(0, 8)) {
      lines.push(
        `| ${e.type} | ${e.model} | ${e.runs} | ${fmt(e.tokens)} | ${Math.round((e.tokens / r.subagents) * 100)}% | ${fmt(Math.round(e.tokens / e.runs))} |`,
      );
    }
  }
  if (r.byModel.size > 1) {
    lines.push('', '## New tokens by model', '', '| model | new tokens | share |', '|---|---:|---:|');
    for (const [k, n] of [...r.byModel].sort((a, b) => b[1] - a[1]).slice(0, 6)) lines.push(`| ${k} | ${fmt(n)} | ${share(n)} |`);
    lines.push(
      '',
      'Models may count differently against your limit; limitcast cannot tell them apart, so these are token counts, not window shares.',
    );
  }

  if (r.tools.size) {
    lines.push('', '## Tool results by source', '', '| tool | new tokens | calls | per call |', '|---|---:|---:|---:|');
    for (const [k, e] of [...r.tools].sort((a, b) => b[1].tokens - a[1].tokens).slice(0, 8)) {
      lines.push(`| ${k} | ${fmt(e.tokens)} | ${e.calls} | ${fmt(Math.round(e.tokens / e.calls))} |`);
    }
    lines.push('', '## Largest single steps', '', '| new tokens | tool | project | day |', '|---:|---|---|---|');
    for (const s of [...r.steps].sort((a, b) => b.tokens - a.tokens).slice(0, 5)) {
      lines.push(`| ${fmt(s.tokens)} | ${s.tool} | ${s.project.replace(homedir(), '~') || '(unknown)'} | ${day(s.t)} |`);
    }
    const big = r.steps.filter((s) => s.tokens >= BIG_RESULT);
    const tips = [...r.tools]
      .sort((a, b) => b[1].tokens - a[1].tokens)
      .filter(([k, e]) => tipFor(k) && e.tokens / e.calls >= TIP_MIN_PER_CALL)
      .slice(0, 3);
    if (big.length || tips.length) {
      lines.push('', '## What to try', '');
      if (big.length) {
        const bigTokens = big.reduce((a, s) => a + s.tokens, 0);
        const by = new Map();
        for (const s of big) by.set(s.tool, (by.get(s.tool) ?? 0) + s.tokens);
        const top = [...by].sort((a, b) => b[1] - a[1])[0][0];
        lines.push(
          `- ${big.length} single steps added over ${fmt(BIG_RESULT)} new tokens each: ${Math.round((bigTokens / toolTokens) * 100)}% of all tool-result tokens, mostly ${top}.`,
        );
      }
      for (const [k, e] of tips) lines.push(`- ${k} (${fmt(e.tokens)}, ${fmt(Math.round(e.tokens / e.calls))} per call): ${tipFor(k)}.`);
    }
  }
  lines.push(
    '',
    '_Estimated from your local transcripts: a step is the new tokens that entered the context after a model call, assigned to the tools that call used._',
  );
  return lines.join('\n');
}

/**
 * A start is cold when most of its prompt was new tokens, so the prompt cache did not have it.
 * @param {{tokens:number, size:number}} s
 */
const isCold = (s) => s.tokens * 2 > s.size;

const GAPS = /** @type {[string, number][]} */ ([
  ['within 5 min', 5],
  ['5 to 60 min', 60],
  ['over 60 min', Number.POSITIVE_INFINITY],
]);

/**
 * "Cold starts": how many runs started without the cache, what that cost beyond the same job's warm runs, and how
 * the gap since the job's previous run decides it (so you can see how close together runs must be).
 * @param {number} runs
 * @param {{runs:number, tokens:number, size:number, cold:number, coldTokens:number, warmTokens:number, starts:{t:number, tokens:number, size:number}[]}[]} jobs
 */
function coldSection(runs, jobs) {
  const cold = jobs.reduce((a, j) => a + j.cold, 0);
  const lines = ['', '## Cold starts', ''];
  // Only a job with both kinds of start can say what a cold one costs extra: cold runs times the difference.
  const extra = jobs.reduce((a, j) => {
    const warm = j.runs - j.cold;
    return j.cold && warm ? a + j.cold * Math.max(0, j.coldTokens / j.cold - j.warmTokens / warm) : a;
  }, 0);
  const newTokens = jobs.reduce((a, j) => a + j.tokens, 0);
  const prompts = jobs.reduce((a, j) => a + j.size, 0);
  lines.push(
    `${cold} of ${runs} runs (${Math.round((cold / runs) * 100)}%) started cold: more than half of their starting prompt was new tokens, not served from the prompt cache. ` +
      `On average ${Math.round((1 - newTokens / prompts) * 100)}% of a starting prompt came from the cache.` +
      (extra >= 1000 ? ` Against the warm runs of the same jobs, the cold ones cost about ${fmt(Math.round(extra))} more new tokens.` : ''),
  );
  const bucket = GAPS.map(() => ({ runs: 0, cold: 0 }));
  for (const j of jobs) {
    const sorted = [...j.starts].sort((a, b) => a.t - b.t);
    for (let i = 1; i < sorted.length; i++) {
      const gap = (sorted[i].t - sorted[i - 1].t) / 60_000;
      if (!Number.isFinite(gap)) continue;
      const b = bucket[GAPS.findIndex(([, max]) => gap <= max)];
      b.runs++;
      if (isCold(sorted[i])) b.cold++;
    }
  }
  if (bucket.some((b) => b.runs)) {
    lines.push('', '| time since the same job last ran | runs | started cold |', '|---|---:|---:|');
    GAPS.forEach(([label], i) => {
      if (bucket[i].runs) lines.push(`| ${label} | ${bucket[i].runs} | ${Math.round((bucket[i].cold / bucket[i].runs) * 100)}% |`);
    });
    const near = bucket[0];
    if (near.runs >= 5) {
      lines.push(
        '',
        near.cold / near.runs > 0.5
          ? "In this sample, even runs within 5 minutes of the same job's previous run mostly started cold. The transcripts show how much was cached without showing why a prefix missed."
          : "In this sample, runs within 5 minutes of the same job's previous run mostly started warm. Compare the cached share after batching to see whether that pattern holds.",
      );
    }
  }
  return lines;
}

const tok = (/** @type {number} */ chars) => Math.round(chars / 4);

/**
 * The latest run of each heavy job: named startup groups, the unitemized prompt, and main-thread MCP activity.
 * @param {[string, {starts:{t:number, size:number, tools?:string[], startup?:import('./startup.mjs').Piece[]}[]}][]} ranked
 */
function compositionSection(ranked) {
  /** @type {string[]} */
  const lines = [];
  for (const [name, job] of ranked.slice(0, 3)) {
    const latest = [...job.starts].sort((a, b) => a.t - b.t).at(-1);
    if (!latest || latest.size <= 0) continue;
    /** @type {Map<string, number>} */
    const groups = new Map();
    /** @type {Set<string>} */
    const loaded = new Set();
    for (const p of latest.startup ?? []) {
      groups.set(p.group, (groups.get(p.group) ?? 0) + p.chars);
      if (p.group === 'MCP server instructions' || (p.group === 'Tool names' && p.name !== '(built-in)')) loaded.add(p.name);
    }
    const measured = tok([...groups.values()].reduce((a, c) => a + c, 0));
    const called = new Set((latest.tools ?? []).filter((t) => t.startsWith('mcp:')).map((t) => t.slice(4).toLowerCase()));
    const unused = [...loaded].filter((n) => !called.has(n.toLowerCase())).sort();
    if (!lines.length) {
      lines.push(
        '',
        '## What the latest run loaded',
        '',
        'Token counts are characters divided by 4. "Not broken out" is the starting prompt minus those pieces: Claude Code\'s own prompt and built-in tools, which the transcript does not itemize.',
        '',
      );
    }
    lines.push(`### ${name.replace(/\|/g, '/').slice(0, 45)}`, '');
    lines.push(`Starting prompt ${fmt(latest.size)}. Named pieces ${fmt(measured)}. Not broken out ${fmt(Math.max(0, latest.size - measured))}.`, '');
    if (groups.size) {
      lines.push('| piece | tokens |', '|---|---:|');
      for (const [group, chars] of [...groups].sort((a, b) => b[1] - a[1])) lines.push(`| ${group} | ${fmt(tok(chars))} |`);
      lines.push('');
    }
    if (called.size) lines.push(`Called on the main thread: ${[...called].sort().join(', ')}.`);
    if (unused.length) lines.push(`Loaded at start without a recorded main-thread call: ${unused.join(', ')}.`);
    if (called.size || unused.length) lines.push('');
  }
  if (lines.length) {
    lines.push('The connector list covers the main thread. A child agent or hook may still use a server listed here.');
  }
  return lines;
}

/**
 * Which startup piece changed between the earliest and latest recorded run of a job.
 * Only jobs with two startup breakdowns are named. A stable prefix is omitted.
 * @param {[string, {starts:{startup?:import('./startup.mjs').Piece[]}[]} ][]} ranked
 */
function driftSection(ranked) {
  /** @type {string[]} */
  const rows = [];
  for (const [name, job] of ranked) {
    const marked = job.starts.filter((s) => s.startup?.length);
    if (marked.length < 2) continue;
    const diff = pieceDiff(
      /** @type {import('./startup.mjs').Piece[]} */ (marked[0].startup),
      /** @type {import('./startup.mjs').Piece[]} */ (marked[marked.length - 1].startup),
    );
    for (const d of diff.slice(0, 5)) {
      rows.push(`| ${name.replace(/\|/g, '/').slice(0, 45)} | ${d.group}: ${d.name} | ${fmt(tok(d.from))} | ${fmt(tok(d.to))} |`);
    }
  }
  if (!rows.length) return [];
  return [
    '',
    '## What changed between runs',
    '',
    'The earliest and latest run of each job that recorded its startup. A piece that changes every run (a hook that prints a date or a count) keeps the prompt cache from being reused, so running the job again sooner does not warm it.',
    '',
    '| job | piece | earlier | later |',
    '|---|---|---:|---:|',
    ...rows,
  ];
}

/**
 * Markdown: the scheduled (headless) jobs whose runs spent the most new tokens just starting. A run's start is what
 * it loads before reading its prompt: settings, plugins, hooks, MCP servers, skills and instruction files.
 * @param {ReturnType<typeof attribute>} r
 * @param {{since:number, now:number}} o
 */
/**
 * Headless runs grouped by the first 45 characters of their prompt.
 * @param {ReturnType<typeof attribute>['starts']} starts
 */
function groupStarts(starts) {
  /** @type {Map<string, {runs:number, tokens:number, size:number, calls:number, cold:number, coldTokens:number, warmTokens:number, starts:typeof starts}>} */
  const jobs = new Map();
  for (const s of starts) {
    const k = s.prompt.slice(0, 45) || s.project || '(unknown)';
    const j = jobs.get(k) ?? { runs: 0, tokens: 0, size: 0, calls: 0, cold: 0, coldTokens: 0, warmTokens: 0, starts: [] };
    j.runs++;
    j.tokens += s.tokens;
    j.size += s.size;
    j.calls += s.calls;
    if (isCold(s)) {
      j.cold++;
      j.coldTokens += s.tokens;
    } else j.warmTokens += s.tokens;
    j.starts.push(s);
    jobs.set(k, j);
  }
  return jobs;
}

/** @param {{tools?:string[], startup?:import('./startup.mjs').Piece[]}|undefined} latest */
function connectors(latest) {
  /** @type {Set<string>} */
  const loaded = new Set();
  for (const p of latest?.startup ?? []) {
    if (p.group === 'MCP server instructions' || (p.group === 'Tool names' && p.name !== '(built-in)')) loaded.add(p.name);
  }
  const called = new Set((latest?.tools ?? []).filter((t) => t.startsWith('mcp:')).map((t) => t.slice(4).toLowerCase()));
  const unused = [...loaded].filter((n) => !called.has(n.toLowerCase())).sort();
  return { called: [...called].sort(), unused };
}

export function jobsReport(r, { since, now }) {
  const day = (/** @type {number} */ t) => new Date(t).toLocaleDateString('sv-SE');
  const lines = [
    '# limitcast: heaviest scheduled-job starts',
    '',
    `${day(since)} to ${day(now)} · headless runs (started by scripts and tools, not from the CLI) · Claude Code only`,
    '',
  ];
  if (!r.starts.length) return [...lines, 'No headless runs in this period.'].join('\n');
  const jobs = groupStarts(r.starts);
  const share = (/** @type {number} */ n) => `${Math.round((n / r.total) * 100)}%`;
  lines.push(
    `${r.starts.length} headless runs spent ${fmt(r.startHeadless)} new tokens just starting: ${share(r.startHeadless)} of all new tokens.`,
    '',
  );
  lines.push(
    '| job (first words of its prompt) | runs | new tokens at start | starting prompt | total start | share of all new | cold starts | calls per run |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  );
  const ranked = [...jobs].sort((a, b) => b[1].tokens - a[1].tokens);
  const avg = (/** @type {number} */ n, /** @type {{runs:number}} */ j) => fmt(Math.round(n / j.runs));
  for (const [k, j] of ranked.slice(0, 10)) {
    lines.push(
      `| ${k.replace(/\|/g, '/')} | ${j.runs} | ${avg(j.tokens, j)} | ${avg(j.size, j)} | ${fmt(j.tokens)} | ${share(j.tokens)} | ${Math.round((j.cold / j.runs) * 100)}% | ${(j.calls / j.runs).toFixed(1)} |`,
    );
  }
  lines.push(...coldSection(r.starts.length, [...jobs.values()]));
  lines.push(...driftSection(ranked));
  lines.push(...compositionSection(ranked));
  const [leanJob, lean] = [...jobs].sort((a, b) => a[1].size / a[1].runs - b[1].size / b[1].runs)[0];
  lines.push(
    '',
    '## Why a run starts this big',
    '',
    `Every run loads your settings, plugins, hooks, MCP servers, skills and instruction files before it reads its prompt. "New tokens at start" is what counts against your limit; "starting prompt" is the whole context, cached or not. The smallest starting prompt among these jobs averages ${avg(lean.size, lean)} (${leanJob.replace(/\|/g, '/')}); the heaviest job's averages ${avg(ranked[0][1].size, ranked[0][1])}.`,
    '',
    'Before testing a job with `claude -p --settings \'{"disableAllHooks": true}\'`, verify it can run without its user and project hooks, including approval and validation hooks. This setting keeps the claude.ai connectors.',
    '',
    'To leave out everything else too, add `--setting-sources "" --strict-mcp-config` (and `--mcp-config` for the servers it uses). That also drops the claude.ai connectors, plugins and permission rules, so a job that reads from one (HubSpot, Slack) cannot use it. Pass `--model` and `--permission-mode`, and check the job still does what it should.',
    '',
    'Per-job launch lines, and a check that the next start got smaller: `limitcast jobs lean`.',
    '',
    '_Estimated from your local transcripts. A job is its first 45 characters of prompt, so runs of the same job group together._',
  );
  return lines.join('\n');
}

/**
 * Launch lines for the three heaviest jobs, and how the latest start compares with a saved baseline.
 * @param {ReturnType<typeof attribute>} r
 * @param {Record<string, {tokens:number, at:number}>} [saved]
 */
export function leanReport(r, saved = {}) {
  const lines = ['# limitcast: lean launches for the heaviest jobs', ''];
  const ranked = [...groupStarts(r.starts)].sort((a, b) => b[1].tokens - a[1].tokens).slice(0, 3);
  if (!ranked.length) return [...lines, 'No headless runs in this period.'].join('\n');
  for (const [name, job] of ranked) {
    const latest = [...job.starts].sort((a, b) => a.t - b.t).at(-1);
    const use = latest ? connectors(latest) : { called: [], unused: [] };
    const label = name.replace(/\|/g, '/').slice(0, 45);
    const avg = Math.round(job.tokens / job.runs);
    lines.push(`## ${label}`, '', `${job.runs} runs, ${fmt(avg)} new tokens at start on average.`);
    const prior = saved[name];
    if (prior && latest && Number.isFinite(prior.tokens)) {
      const delta = latest.tokens - prior.tokens;
      lines.push(
        delta < 0
          ? `Latest start is ${fmt(latest.tokens)}, ${fmt(-delta)} under the saved ${fmt(prior.tokens)}.`
          : `Latest start is ${fmt(latest.tokens)}. Saved baseline was ${fmt(prior.tokens)}.`,
      );
    }
    lines.push(
      '',
      'Launch with user and project hooks off. This keeps the claude.ai connectors:',
      '',
      'claude -p --settings \'{"disableAllHooks": true}\'',
      '',
    );
    if (use.called.length) lines.push(`Called on the main thread: ${use.called.join(', ')}.`);
    if (use.unused.length)
      lines.push(
        `Loaded at start without a main-thread call: ${use.unused.join(', ')}. Leave those off for this job when the run does not need them.`,
      );
    lines.push('');
  }
  lines.push('`limitcast jobs lean` saves these start sizes. After the jobs run again, `limitcast jobs lean --check` compares them.');
  return lines.join('\n');
}

/**
 * Latest start size of every headless job, for `jobs lean` to save.
 * @param {ReturnType<typeof attribute>} r
 * @returns {Record<string, {tokens:number, at:number}>}
 */
export function leanBaseline(r) {
  /** @type {Record<string, {tokens:number, at:number}>} */
  const out = {};
  for (const [name, job] of groupStarts(r.starts)) {
    const latest = [...job.starts].sort((a, b) => a.t - b.t).at(-1);
    if (latest) out[name] = { tokens: latest.tokens, at: latest.t };
  }
  return out;
}

/**
 * Where new tokens went for Codex or Grok. Their ledgers are one row per token-count step (Codex) or per turn (Grok),
 * not one row per model call, and they do not name the tool that added the tokens.
 * @param {import('./usage.mjs').Usage[]} rows
 * @param {{since:number, now:number, src:'codex'|'grok'}} o
 */
export function hostWhyReport(rows, { since, now, src }) {
  const name = src === 'grok' ? 'Grok' : 'Codex';
  const unit = src === 'grok' ? 'turn' : 'token-count step';
  const day = (/** @type {number} */ t) => new Date(t).toLocaleDateString('sv-SE');
  const lines = ['# limitcast: where your new tokens went', '', `${day(since)} to ${day(now)} · ${name}`, ''];
  const fresh = (/** @type {import('./usage.mjs').Usage} */ u) => (u.input || 0) + (u.cacheWrite || 0) + (u.output || 0);
  const inWindow = rows.filter((u) => u.src === src && u.t >= since);
  const total = inWindow.reduce((a, u) => a + fresh(u), 0);
  if (!total) return [...lines, `No ${name} usage in this period.`].join('\n');
  const share = (/** @type {number} */ n) => `${Math.round((n / total) * 100)}%`;
  const sum = (/** @type {typeof inWindow} */ xs, /** @type {(u: import('./usage.mjs').Usage) => number} */ f) => xs.reduce((a, u) => a + f(u), 0);
  const side = inWindow.filter((u) => u.sidechain);
  const main = inWindow.filter((u) => !u.sidechain);
  const sideFresh = sum(side, fresh);
  const mainInput = sum(main, (u) => (u.input || 0) + (u.cacheWrite || 0));
  const mainOutput = sum(main, (u) => u.output || 0);
  const cache = sum(inWindow, (u) => u.cacheRead || 0);
  const prompt = sum(inWindow, (u) => (u.input || 0) + (u.cacheWrite || 0) + (u.cacheRead || 0));
  lines.push(
    `${fmt(total)} new tokens (input, cache writes and output; cached reads are left out).`,
    '',
    '| where | new tokens | share |',
    '|---|---:|---:|',
    `| Subagents | ${fmt(sideFresh)} | ${share(sideFresh)} |`,
    `| Main thread, new input | ${fmt(mainInput)} | ${share(mainInput)} |`,
    `| Main thread, model output | ${fmt(mainOutput)} | ${share(mainOutput)} |`,
    '',
    `Cached reads were ${fmt(cache)} (${prompt ? Math.round((cache / prompt) * 100) : 0}% of prompt tokens). They are not in the new-token total.`,
    '',
    `A ${name} record is a ${unit}, not one model call, and it does not name the tool that added the tokens. \`limitcast report --why\` without \`--src\` is the Claude Code tool-by-tool breakdown.`,
  );
  /** @type {Map<string, number>} */
  const byModel = new Map();
  for (const u of inWindow) {
    const k = u.model || '(unknown)';
    byModel.set(k, (byModel.get(k) ?? 0) + fresh(u));
  }
  if ([...byModel.keys()].some((k) => k !== '(unknown)')) {
    lines.push('', '## New tokens by model', '', '| model | new tokens | share |', '|---|---:|---:|');
    for (const [k, n] of [...byModel].sort((a, b) => b[1] - a[1]).slice(0, 6)) lines.push(`| ${k} | ${fmt(n)} | ${share(n)} |`);
  }
  /** @type {Map<string, {fresh:number, side:number, cache:number, turns:number, project:string}>} */
  const bySession = new Map();
  for (const u of inWindow) {
    const k = u.session || '(unknown)';
    const e = bySession.get(k) ?? { fresh: 0, side: 0, cache: 0, turns: 0, project: u.project || '' };
    e.fresh += fresh(u);
    if (u.sidechain) e.side += fresh(u);
    e.cache += u.cacheRead || 0;
    e.turns++;
    bySession.set(k, e);
  }
  lines.push(
    '',
    '## Largest sessions',
    '',
    '| session | project | new tokens | of which subagents | cached reads | records |',
    '|---|---|---:|---:|---:|---:|',
  );
  for (const [id, e] of [...bySession].sort((a, b) => b[1].fresh - a[1].fresh).slice(0, 5)) {
    const project = (e.project || '').replace(homedir(), '~').replace(/\|/g, '/') || '(unknown)';
    lines.push(`| ${id.slice(0, 12)} | ${project} | ${fmt(e.fresh)} | ${fmt(e.side)} | ${fmt(e.cache)} | ${e.turns} |`);
  }
  return lines.join('\n');
}

const CACHE_VERSION = 6; // 6: message ids, to count copied calls once; 5: Windows subagent paths; 4: U+2028 records; 2: first prompt; 3: model per call and subagent type
const CACHE_KEEP_MS = 35 * 86400_000;
const cacheFile = () => join(stateDir(), 'where-cache.json');

/** @returns {Record<string, {s:number, m:number, c:Call[]}>} the parsed calls of each transcript, by path */
function loadCache() {
  try {
    const d = JSON.parse(readFileSync(cacheFile(), 'utf8'));
    return d.v === CACHE_VERSION ? d.files : {};
  } catch {
    return {};
  }
}

/**
 * The calls of every Claude Code transcript touched since `since`. Parsed transcripts are cached by size and mtime,
 * so only new or changed ones are read again (a few GB of transcripts took 3 to 43 seconds uncached).
 * @param {string} root
 * @param {number} since
 * @returns {Promise<Call[][]>}
 */
export async function whySessions(root, since) {
  const cache = loadCache();
  /** @type {typeof cache} */
  const next = {};
  const files = jsonlFiles(root, since, () => true);
  const stats = files.map((f) => statSync(f));
  const fresh = (/** @type {number} */ i) => !(cache[files[i]] && cache[files[i]].s === stats[i].size && cache[files[i]].m === stats[i].mtimeMs);
  const cold = files.filter((_, i) => fresh(i)).length;
  // The first run reads every transcript (up to a minute on a big machine); say so instead of sitting silent.
  if (cold > 100) console.error(`limitcast: reading ${cold} transcripts for the first time. This can take a minute; later runs use a cache.`);
  for (const [i, f] of files.entries()) {
    next[f] = fresh(i) ? { s: stats[i].size, m: stats[i].mtimeMs, c: await readCalls(f) } : cache[f];
  }
  // Keep entries this run didn't need (another period) while they are recent; drop the rest.
  for (const [f, e] of Object.entries(cache)) if (!next[f] && e.m >= Date.now() - CACHE_KEEP_MS && existsSync(f)) next[f] = e;
  try {
    // Rewrite the file only when something was read or dropped; it is several MB on a busy machine.
    if (cold || Object.keys(next).length !== Object.keys(cache).length) {
      mkdirSync(stateDir(), { recursive: true });
      writeAtomic(cacheFile(), JSON.stringify({ v: CACHE_VERSION, files: next }));
    }
  } catch {
    /* a cache: the next run just reads the transcripts */
  }
  // A resumed or forked chat copies earlier calls into a new file: count each message once, in the oldest file.
  const counted = new Set();
  return oldestFirst(files).map((f) =>
    next[f].c.filter((c) => {
      if (!c.id) return true;
      if (counted.has(c.id)) return false;
      counted.add(c.id);
      return true;
    }),
  );
}
