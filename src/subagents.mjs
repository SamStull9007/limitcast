// @ts-check
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fmtUsd } from './prices.mjs';
import { stateDir, updateConfig } from './store.mjs';

// Subagent receipts and budgets. A SubagentStop hook prices each finished subagent against the 5-hour window
// (from the user's own calibration) and logs it; the guard holds new subagents once a window's budget is spent.

/** @typedef {{t:number, id?:string, sid?:string, type?:string, src?:'claude'|'codex'|'grok', calls:number, fresh:number, read:number, pct?:number, usd?:number}} SubagentEntry
 *   src: the tool that ran it (absent = Claude Code, before receipts covered the others); pct: % of Claude's 5-hour window;
 *   usd: API-equivalent dollars (Codex and Grok, which have no 5-hour calibration) */

const ledger = () => join(stateDir(), 'subagents.jsonl');
const configFile = () => join(stateDir(), 'config.json');
const FIVE_H = 5 * 3600_000;

/**
 * New (input, cache writes, output) and cached tokens a subagent used, and its model calls.
 * A call's usage repeats on every content block it streamed, so calls are counted once by message id.
 * @param {string} path the subagent's transcript
 */
export function subagentUsage(path) {
  const file = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
  /** @type {Map<string, any>} */
  const calls = new Map();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    try {
      const m = JSON.parse(line)?.message;
      if (m?.usage) calls.set(m.id ?? `line${calls.size}`, m.usage);
    } catch {
      /* a partial line */
    }
  }
  let fresh = 0;
  let read = 0;
  for (const u of calls.values()) {
    fresh += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
    read += u.cache_read_input_tokens ?? 0;
  }
  return { fresh, read, calls: calls.size };
}

/**
 * "limitcast: that Explore subagent used ≈2.1% of your 5-hour window (34 calls)."
 * @param {string} type
 * @param {{fresh:number, read:number, calls:number}} u
 * @param {number|null} pct
 * @param {number|null} [usd] API-equivalent dollars, for a tool with no 5-hour calibration
 */
export function receiptMessage(type, u, pct, usd = null) {
  const what = type ? `that ${type} subagent` : 'that subagent';
  const calls = `${u.calls} call${u.calls === 1 ? '' : 's'}`;
  if (pct === null && usd !== null)
    return `limitcast: ${what} used ${k(u.fresh + u.read)} tokens, ${k(u.fresh)} of them new (${calls}): about ${fmtUsd(usd)} at API list prices.`;
  if (pct === null) return `limitcast: ${what} used ${k(u.fresh + u.read)} tokens, ${k(u.fresh)} of them new (${calls}).`;
  return `limitcast: ${what} used ≈${pct < 1 ? pct.toFixed(2) : pct.toFixed(1)}% of your 5-hour window (${calls}, ${k(u.fresh)} new tokens).`;
}

const k = (/** @type {number} */ n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);
const pct1 = (/** @type {number} */ p) => (p < 1 ? p.toFixed(2) : p.toFixed(1));

const NOTICE_MIN_RUNS = 3;
const NOTICE_MIN_PCT = 1; // a typical run under 1% of a window is not worth a message

/**
 * Before a subagent starts: what that kind has cost you so far, from the receipts ledger.
 * "limitcast: Explore subagents have cost you a median ≈1.2% (max ≈3.6%) of a 5-hour window over 7 runs; this window is 38% used."
 * Uses the same type when it has at least 3 priced runs, else every subagent. Null with too little history, or when
 * the typical run is under 1% of a window and the window is not NEAR.
 * @param {SubagentEntry[]} entries
 * @param {unknown} type the subagent type about to start
 * @param {{pct:number, verdict:string}|undefined} win the current 5-hour window
 * @param {'claude'|'codex'|'grok'} [src] the tool about to spawn it: only its own receipts count (type names differ by tool)
 */
export function spawnNotice(entries, type, win, src = 'claude') {
  const mine = entries.filter((e) => (e.src ?? 'claude') === src);
  if (src !== 'claude') return dollarNotice(mine, type, win);
  const priced = mine.filter((e) => typeof e.pct === 'number');
  const same = typeof type === 'string' && type ? priced.filter((e) => e.type === type) : [];
  const runs = same.length >= NOTICE_MIN_RUNS ? same : priced;
  if (runs.length < NOTICE_MIN_RUNS) return null;
  const sorted = runs.map((e) => /** @type {number} */ (e.pct)).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  if (median < NOTICE_MIN_PCT && win?.verdict !== 'NEAR') return null;
  const who = runs === same ? `${type} subagents have` : 'Your subagents have';
  const used = win ? `; this window is ${Math.round(win.pct)}% used` : '';
  return `limitcast: ${who} cost you a median ≈${pct1(median)}% (max ≈${pct1(sorted.at(-1) ?? 0)}%) of a 5-hour window over ${runs.length} runs${used}.`;
}

const NOTICE_MIN_USD = 0.1; // the dollar counterpart of the 1% floor

/**
 * The same hint for Codex and Grok, which have no 5-hour calibration: what that kind has cost in API-equivalent dollars.
 * @param {SubagentEntry[]} entries receipts of the spawning tool
 * @param {unknown} type
 * @param {{pct:number, verdict:string}|undefined} win
 */
function dollarNotice(entries, type, win) {
  const priced = entries.filter((e) => typeof e.usd === 'number');
  const same = typeof type === 'string' && type ? priced.filter((e) => e.type === type) : [];
  const runs = same.length >= NOTICE_MIN_RUNS ? same : priced;
  if (runs.length < NOTICE_MIN_RUNS) return null;
  const sorted = runs.map((e) => /** @type {number} */ (e.usd)).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  if (median < NOTICE_MIN_USD && win?.verdict !== 'NEAR') return null;
  const who = runs === same ? `${type} subagents have` : 'Your subagents have';
  const used = win ? `; this window is ${Math.round(win.pct)}% used` : '';
  return `limitcast: ${who} cost a median ≈${fmtUsd(median)} (max ≈${fmtUsd(sorted.at(-1) ?? 0)}) at API list prices over ${runs.length} runs${used}.`;
}

/** @param {SubagentEntry} e */
export function logSubagent(e) {
  mkdirSync(stateDir(), { recursive: true });
  appendFileSync(ledger(), `${JSON.stringify(e)}\n`);
}

/**
 * Subagents that finished since `since`. A subagent that stops twice (a hook kept it going) counts once, as its last.
 * shortcut: never pruned; one short line per subagent, prune when someone's ledger passes a few MB.
 * @param {number} since epoch ms
 * @returns {SubagentEntry[]}
 */
export function loadSubagents(since) {
  if (!existsSync(ledger())) return [];
  /** @type {Map<string, SubagentEntry>} */
  const out = new Map();
  for (const line of readFileSync(ledger(), 'utf8').split('\n')) {
    try {
      const e = JSON.parse(line);
      if (e.t >= since) out.set(e.id ?? `t${e.t}`, e);
    } catch {
      /* blank or partial line */
    }
  }
  return [...out.values()];
}

/** @returns {number|null} % of each 5-hour window subagents may use */
export function getBudget() {
  try {
    const b = JSON.parse(readFileSync(configFile(), 'utf8')).subagentBudget;
    return typeof b === 'number' && b > 0 ? b : null;
  } catch {
    return null;
  }
}

/** @param {number|null} pct */
export function setBudget(pct) {
  updateConfig((cfg) => ({ ...cfg, subagentBudget: pct }));
}

/**
 * One spelling for the default subagent type: Grok Build calls it generalPurpose, Claude Code and Grok general-purpose.
 * @param {string} type
 */
export const canonicalType = (type) => (/^general[-_ ]?purpose$/i.test(type.trim()) ? 'general-purpose' : type.trim());

/** @returns {Map<string, number>} how many of each subagent type one session may start */
function normalizedTypeCaps(raw) {
  const caps = new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return caps;
  for (const [type, count] of Object.entries(raw)) {
    const key = canonicalType(type).toLowerCase();
    if (key && typeof count === 'number' && count >= 1 && count <= 100) {
      // Older versions could store conflicting aliases. Keep the stricter cap until it is explicitly changed.
      caps.set(key, Math.min(caps.get(key) ?? count, count));
    }
  }
  return caps;
}

export function getTypeCaps() {
  try {
    return normalizedTypeCaps(JSON.parse(readFileSync(configFile(), 'utf8')).subagentTypeCaps);
  } catch {
    return new Map();
  }
}

/**
 * Cap how many subagents of one type a session may start, or null to remove the cap.
 * @param {string} type
 * @param {number|null} count
 */
export function setTypeCap(type, count) {
  updateConfig((cfg) => {
    const caps = normalizedTypeCaps(cfg.subagentTypeCaps);
    const key = canonicalType(type).toLowerCase();
    if (count === null) caps.delete(key);
    else caps.set(key, count);
    return { ...cfg, subagentTypeCaps: Object.fromEntries(caps) };
  });
}

/** New tokens one subagent run may use before its next tool call is held. Null until set. */
export function getRunCap() {
  try {
    const v = JSON.parse(readFileSync(configFile(), 'utf8')).subagentRunTokens;
    return typeof v === 'number' && v >= 1000 && v <= 50_000_000 ? v : null;
  } catch {
    return null;
  }
}

/** @param {number|null} tokens */
export function setRunCap(tokens) {
  updateConfig((cfg) => ({ ...cfg, subagentRunTokens: tokens }));
}

/**
 * The transcript of the subagent a tool hook fired in. Claude Code's PreToolUse names the subagent in `agent_id`
 * but reports the main session's `transcript_path`; the subagent's own file sits beside it under subagents/.
 * @param {any} hook
 * @returns {unknown}
 */
export function subagentTranscript(hook) {
  if (typeof hook?.agent_transcript_path === 'string') return hook.agent_transcript_path;
  const path = hook?.transcript_path ?? hook?.transcriptPath;
  const id = hook?.agent_id;
  if (typeof path !== 'string' || typeof id !== 'string' || !/^[\w-]+$/.test(id)) return path;
  if (/[/\\]subagents[/\\]/.test(path) || !path.endsWith('.jsonl')) return path;
  const name = id.startsWith('agent-') ? id : `agent-${id}`;
  return join(path.slice(0, -'.jsonl'.length), 'subagents', `${name}.jsonl`);
}

/**
 * Deny reason once a Claude Code subagent transcript is past the per-run cap. Other transcripts are left alone.
 * @param {unknown} path
 * @param {number|null} [cap]
 */
export function runCapReason(path, cap = getRunCap()) {
  if (!cap || typeof path !== 'string' || !/[/\\]subagents[/\\]/.test(path)) return null;
  let fresh = 0;
  try {
    fresh = subagentUsage(path).fresh;
  } catch {
    return null;
  }
  if (fresh < cap) return null;
  return (
    `limitcast: this subagent has used ${k(fresh)} new tokens, past your ${k(cap)} cap for one run. ` +
    'Stop calling tools now. Return partial findings and remaining checks to the parent. The parent needs user approval to change or bypass the cap or start a replacement.'
  );
}

/**
 * Deny reason once the guard has admitted `already` starts of this type in a session, or null to allow.
 * @param {string} type
 * @param {number|undefined} cap
 * @param {number} already
 */
export function typeCapReason(type, cap, already) {
  if (cap === undefined || already < cap) return null;
  const noun = already === 1 ? 'subagent' : 'subagents';
  return (
    `limitcast: this session already admitted ${already} ${type} ${noun}, reaching your cap of ${cap}. ` +
    'Finish with the agents already running and report any remaining checks. Ask the user before changing or bypassing the cap.'
  );
}

/** Whether the guard holds new subagents once today's share of a weekly window is used up (`limitcast budget today on`). */
export function getTodayHold() {
  try {
    return JSON.parse(readFileSync(configFile(), 'utf8')).todayHold === true;
  } catch {
    return false;
  }
}

/** @param {boolean} on */
export function setTodayHold(on) {
  updateConfig((cfg) => ({ ...cfg, todayHold: on }));
}

/** A model a subagent type can be pinned to: sonnet, opus, haiku, a claude-... id, or a grok-... id. */
export const validModel = (/** @type {unknown} */ m) => typeof m === 'string' && /^(sonnet|opus|haiku|claude-[a-z0-9.-]+|grok-[a-z0-9.-]+)$/i.test(m);

/**
 * The pinned model for a subagent type, matching the stored name case-insensitively (Claude "Explore" vs Grok "explore").
 * With a host, only a model that host can run is returned: Grok takes grok-... ids, Claude takes everything else,
 * so `subagent-model explore grok-4.3` never rewrites a Claude `Explore` spawn.
 * @param {unknown} type
 * @param {'claude'|'codex'|'grok'} [host]
 */
export function pinnedModel(type, host) {
  if (typeof type !== 'string' || !type) return undefined;
  const fits = (/** @type {string} */ m) => (host === 'grok' ? /^grok-/i.test(m) : host === 'claude' ? !/^grok-/i.test(m) : host === undefined);
  const models = Object.entries(getSubagentModels()).filter(([, m]) => fits(m));
  const want = type.toLowerCase();
  return (models.find(([t]) => t === type) ?? models.find(([t]) => t.toLowerCase() === want))?.[1];
}

/** @returns {Record<string, string>} the model each subagent type runs on by default, e.g. {Explore: 'haiku'} */
export function getSubagentModels() {
  try {
    const m = JSON.parse(readFileSync(configFile(), 'utf8')).subagentModels;
    return m && typeof m === 'object' ? Object.fromEntries(Object.entries(m).filter(([, v]) => validModel(v))) : {};
  } catch {
    return {};
  }
}

/**
 * Pin a subagent type to a model, or null to remove it.
 * @param {string} type
 * @param {string|null} model
 */
export function setSubagentModel(type, model) {
  updateConfig((cfg) => {
    const models = { ...cfg.subagentModels };
    if (model === null) delete models[type];
    else models[type] = model;
    return { ...cfg, subagentModels: models };
  });
}

/**
 * When the current Claude 5-hour window started: its reset minus 5 hours, or 5 hours ago without a reading.
 * @param {{src:string, win:string, verdict:string, reset:number}[]} forecasts
 * @param {number} now
 */
export function windowStart(forecasts, now) {
  const f = forecasts.find((x) => x.src === 'claude' && x.win === '5h' && x.verdict !== 'RESET');
  return f ? f.reset - FIVE_H : now - FIVE_H;
}

/**
 * % of the window this account's subagents used: those of its sessions, and of sessions no account has readings
 * for yet. Subagents priced before the first calibration count 0.
 * @param {SubagentEntry[]} entries
 * @param {Set<string|undefined>} mine sessions of the account
 * @param {Set<string|undefined>} known sessions of every account
 */
export const budgetSpent = (entries, mine, known) =>
  entries.filter((e) => mine.has(e.sid) || !known.has(e.sid)).reduce((a, e) => a + (e.pct ?? 0), 0);

/**
 * @param {number} spent
 * @param {number} budget
 */
export const budgetMessage = (spent, budget) =>
  `limitcast: subagents have used ≈${spent.toFixed(1)}% of this 5-hour window, over your ${budget}% budget. ` +
  'Finish with the agents already running and report any remaining checks. Ask the user before changing or bypassing the budget.';
