// @ts-check
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { stateDir, writeAtomic } from './store.mjs';
import { mcpParts, toolKey } from './toolcheck.mjs';

// PreToolUse: a native Read/Grep whose recent results are fat is bounded before it runs.
// Rewriting a limit that is already present but huge keeps the call and caps it. Bash and WebFetch are left
// alone: they have no limit argument, so a missing one is every call. Stats come from `report --why` / `--jobs`.

export const FAT_AVG = 5_000;
export const FAT_TOTAL = 200_000; // a tool under 5k a call still counts when its results add up
export const MIN_CALLS = 3;
// Live PreToolUse matcher. HubSpot search is the only MCP family whose `limit` is a page size. The matcher stays broad
// so installed hooks keep matching; toolLimitDecision acts only on the tools that take a limit.
export const TOOL_LIMIT_MATCHER =
  'Read|Grep|mcp__.*[Hh]ub[Ss]pot.*__search_.*|mcp__.*[Hh]ub[Ss]pot.*__query_crm_data|[Hh]ub[Ss]pot__search_.*|[Hh]ub[Ss]pot__query_crm_data';

/**
 * @param {ToolStat|undefined} stat
 */
export function fatStat(stat) {
  return !!stat && stat.calls >= MIN_CALLS && (stat.avg >= FAT_AVG || stat.avg * stat.calls >= FAT_TOTAL);
}

const READ_CAP = 400;
const MCP_CAP = 100;
const READ_FIT_TOKENS = 8_000;
const LIMIT_KEYS = new Set(['limit', 'max_results', 'maxresults', 'page_size', 'pagesize', 'top_k', 'topk', 'first']);

/** @typedef {{avg:number, calls:number}} ToolStat */
/** @typedef {{path:string[], value:number}} LimitField */

/**
 * @param {Map<string, {tokens:number, calls:number}>} tools attribution totals, keyed the way reports key them
 */
export function toolStats(tools) {
  /** @type {Record<string, ToolStat>} */
  const stats = {};
  for (const [key, e] of tools) {
    if (e.calls > 0) stats[key] = { avg: Math.round(e.tokens / e.calls), calls: e.calls };
  }
  return stats;
}

const statsFile = () => join(stateDir(), 'tool-stats.json');

/** @param {Record<string, ToolStat>} stats */
export function saveToolStats(stats) {
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(statsFile(), JSON.stringify(stats));
}

/** @returns {Record<string, ToolStat>} */
export function loadToolStats() {
  try {
    const parsed = JSON.parse(readFileSync(statsFile(), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Codex and Grok have no per-tool attribution report to feed the stats, so the tool-check hook records the size of each
// result it sees: a tool name and a token estimate per line, never the result. The newest 1000 lines are the stats.
const LIVE_LINES = 1000;
const LIVE_PRUNE_BYTES = 120_000;
const liveFile = (/** @type {string} */ host) => join(stateDir(), `tool-sizes-${host}.jsonl`);

/**
 * @param {string} host
 * @param {string} key a toolKey
 * @param {number} tokens estimated size of one result
 * shortcut: the trim can drop a line another hook appends in that instant; it only blurs an average.
 */
export function recordToolSize(host, key, tokens) {
  mkdirSync(stateDir(), { recursive: true });
  const file = liveFile(host);
  appendFileSync(file, `${JSON.stringify({ k: key, n: Math.round(tokens) })}\n`);
  if (statSync(file).size > LIVE_PRUNE_BYTES) writeAtomic(file, `${readFileSync(file, 'utf8').trim().split('\n').slice(-LIVE_LINES).join('\n')}\n`);
}

/**
 * Average result size per tool for a host that records them live. Empty until the hook has seen some calls.
 * @param {string} host
 * @returns {Record<string, ToolStat>}
 */
export function loadLiveStats(host) {
  /** @type {Map<string, {tokens:number, calls:number}>} */
  const sums = new Map();
  try {
    for (const line of readFileSync(liveFile(host), 'utf8').trim().split('\n').slice(-LIVE_LINES)) {
      try {
        const { k, n } = JSON.parse(line);
        if (typeof k !== 'string' || !Number.isFinite(n)) continue;
        const e = sums.get(k) ?? { tokens: 0, calls: 0 };
        e.tokens += n;
        e.calls += 1;
        sums.set(k, e);
      } catch {
        /* a partial line */
      }
    }
  } catch {
    return {};
  }
  return toolStats(sums);
}

/**
 * Limit-shaped numbers anywhere in the arguments, a few levels down (MCP tools nest them).
 * @param {unknown} input
 * @returns {LimitField[]}
 */
export function findLimits(input) {
  /** @type {LimitField[]} */
  const found = [];
  const walk = (/** @type {any} */ node, /** @type {string[]} */ path, /** @type {number} */ depth) => {
    if (!node || typeof node !== 'object' || depth > 4) return;
    for (const [key, value] of Object.entries(node)) {
      const here = [...path, key];
      if (LIMIT_KEYS.has(key.toLowerCase())) {
        const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
        if (Number.isFinite(n)) found.push({ path: here, value: n });
      } else walk(value, here, depth + 1);
    }
  };
  walk(input, [], 0);
  return found;
}

/**
 * Cap a HubSpot search page. A limit already within the cap is left as the caller set it.
 * @param {any} obj
 * @param {ToolStat} stat
 * @param {boolean} rewrite
 */
function pageDecision(obj, stat, rewrite) {
  const limits = findLimits(obj);
  if (limits.some((f) => f.value > 0 && f.value <= MCP_CAP)) return null;
  const big = limits.find((f) => f.value > MCP_CAP);
  if (big && !rewrite) {
    return {
      deny: `limitcast: HubSpot search results average ≈${k(stat.avg)} tokens a call over ${stat.calls} calls. Use a limit of ${MCP_CAP} or fewer (this call asked for ${big.value}), then retry. Set LIMITCAST_ALLOW=1 to run it as written.`,
    };
  }
  if (big) {
    return {
      updatedInput: setAt(obj, big.path, MCP_CAP),
      reason: `limitcast: HubSpot search results average ≈${k(stat.avg)} tokens a call, so this limit was lowered to ${MCP_CAP}. Set LIMITCAST_ALLOW=1 to keep ${big.value}.`,
    };
  }
  return {
    deny: `limitcast: HubSpot search results average ≈${k(stat.avg)} tokens a call over ${stat.calls} calls. This call sets no limit. Add a limit of ${MCP_CAP} or fewer, then retry. Set LIMITCAST_ALLOW=1 to run it as written.`,
  };
}

function setAt(input, path, value) {
  const copy = structuredClone(input);
  let node = copy;
  for (let i = 0; i < path.length - 1; i++) node = node[path[i]];
  node[path[path.length - 1]] = value;
  return copy;
}

const k = (/** @type {number} */ n) => `${Math.max(1, Math.round(n / 1000))}k`;

/**
 * A Read of a file that is already inside the cap. Missing files stay capped: the history says this tool runs fat.
 * @param {string} filePath
 */
export function readFits(filePath) {
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size > 2_000_000) return false;
    if (st.size / 4 <= 2_000) return true;
    const text = readFileSync(filePath, 'utf8');
    return text.split('\n').length <= READ_CAP && text.length / 4 <= READ_FIT_TOKENS;
  } catch {
    return false;
  }
}

/** @param {any} obj */
function readArg(obj) {
  for (const key of ['file_path', 'path', 'filePath', 'target_file']) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

/**
 * HubSpot search and query tools, whose `limit` is a page size. Every other MCP tool stays untouched:
 * an argument named limit can be a business field.
 * @param {string} toolName
 * @param {'claude'|'codex'|'grok'} host
 */
function pagedHubSpot(toolName, host) {
  const mcp = mcpParts(toolName, host);
  if (!mcp || !/hubspot/i.test(mcp.server)) return null;
  if (mcp.tool.startsWith('search_')) return mcp;
  return null;
}

// HubSpot search tools whose schema has a `limit`. Others, such as search_properties, reject one, so asking for it
// would hold them for good.
const PAGED_HUBSPOT = new Set(['search_crm_objects', 'search_owners', 'search_communications']);

const IMAGE_CAP_BYTES = 200_000;

/**
 * Bytes of the image a view_image call opens, or null when it cannot be read.
 * @param {any} obj
 * @param {unknown} cwd
 */
function imageBytes(obj, cwd) {
  const file = readArg(obj);
  if (!file) return null;
  try {
    const path = file.startsWith('~/')
      ? join(homedir(), file.slice(2))
      : isAbsolute(file)
        ? file
        : resolve(typeof cwd === 'string' ? cwd : '.', file);
    const st = statSync(path);
    return st.isFile() ? st.size : null;
  } catch {
    return null;
  }
}

/**
 * What to do with one tool call, or null to leave it alone.
 * Deny reaches the model as the hook reason so it can retry with a limit. A cap rewrites the arguments in place.
 * @param {string} toolName
 * @param {unknown} input
 * @param {Record<string, ToolStat>} stats
 * @param {{host?:'claude'|'codex'|'grok', rewrite?:boolean, cwd?:unknown}} [o] rewrite: false for a host that may not honor a rewritten
 *   input (Codex), so a limit that is too large is denied with the number to use instead of being lowered in place
 * @returns {{deny:string}|{updatedInput:any, reason:string}|null}
 */
export function toolLimitDecision(toolName, input, stats, { host = 'claude', rewrite = true, cwd } = {}) {
  const key = toolKey(toolName, host);
  const paged = pagedHubSpot(toolName, host);
  if ((toolName.startsWith('mcp__') || key.startsWith('mcp:')) && !paged) return null;
  const stat = stats?.[key];
  // A high total qualifies Read and Grep the same way a high average does. HubSpot search is the one MCP
  // family whose limit is a page size; every other MCP tool stays untouched.
  if (!fatStat(stat)) return null;
  const args = typeof input === 'string' ? tryJson(input) : input;
  const obj = args && typeof args === 'object' ? args : {};
  if (key === 'view_image' || toolName === 'view_image') {
    const bytes = imageBytes(obj, cwd);
    if (bytes === null || bytes <= IMAGE_CAP_BYTES) return null;
    return {
      deny: `limitcast: view_image results average ≈${k(stat.avg)} tokens a call over ${stat.calls} calls, and this image is ${Math.round(bytes / 1000)} KB. Attach a smaller image (${IMAGE_CAP_BYTES / 1000} KB or less), then retry. Set LIMITCAST_ALLOW=1 to run it as written.`,
    };
  }
  if (paged) {
    if (!PAGED_HUBSPOT.has(paged.tool) && !findLimits(obj).length) return null;
    return pageDecision(obj, stat, rewrite);
  }
  if (toolName === 'Grep' || key === 'Grep') {
    const path = /** @type {any} */ (obj).path ?? /** @type {any} */ (obj).file_path;
    const glob = /** @type {any} */ (obj).glob;
    if ((typeof path === 'string' && path.trim()) || (typeof glob === 'string' && glob.trim())) return null;
    return {
      deny: `limitcast: Grep results average ≈${k(stat.avg)} tokens a call over ${stat.calls} calls. Add a path or a glob, then retry. Set LIMITCAST_ALLOW=1 to run it as written.`,
    };
  }
  if (toolName !== 'Read' && key !== 'Read') return null;
  const file = readArg(obj);
  if (file && readFits(isAbsolute(file) || typeof cwd !== 'string' ? file : resolve(cwd, file))) return null;
  const cap = READ_CAP;
  const limits = findLimits({ limit: obj.limit });
  if (limits.some((f) => f.value > 0 && f.value <= cap)) return null;
  const big = limits.find((f) => f.value > cap);
  const label = toolName === 'Read' || key === 'Read' ? 'Read' : key.replace(/^mcp:/, '');
  if (big && !rewrite) {
    return {
      deny: `limitcast: ${label} results average ≈${k(stat.avg)} tokens a call over ${stat.calls} calls. Use a limit of ${cap} or fewer (this call asked for ${big.value}), then retry. Set LIMITCAST_ALLOW=1 to run it as written.`,
    };
  }
  if (big) {
    return {
      updatedInput: setAt(obj, big.path, cap),
      reason: `limitcast: ${label} results average ≈${k(stat.avg)} tokens a call, so this limit was lowered to ${cap}. Set LIMITCAST_ALLOW=1 to keep ${big.value}.`,
    };
  }
  const what =
    toolName === 'Read' || key === 'Read'
      ? `Pass offset and limit (${cap} lines or fewer)`
      : `Add a limit of ${cap} or fewer, and ask for fewer fields`;
  return {
    deny: `limitcast: ${label} results average ≈${k(stat.avg)} tokens a call over ${stat.calls} calls. This call sets no limit. ${what}, then retry. Set LIMITCAST_ALLOW=1 to run it as written.`,
  };
}

/** @param {string} text */
function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
