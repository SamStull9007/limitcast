// @ts-check
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { forecastAll, oneClaudeAccount } from './forecast.mjs';
import { getGrokBudget, grokQuotaSamples, grokSamples } from './grok.mjs';
import { guardDecision } from './guard.mjs';
import { bindingLine, lineText } from './hints.mjs';
import { usageJson } from './report.mjs';
import { readCodex } from './sources.mjs';
import { KEEP_MS, load } from './store.mjs';
import { readUsage } from './usage.mjs';

// `limitcast mcp`: a read-only MCP server over stdio, so an agent can check its own limits before it spends them.
// Two tools, status and report. Nothing here writes, spawns or makes a network request. It is opt-in: the plugin
// does not register it, because every tool definition a server lists is added to each session's starting context.

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const version = () => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
};

const TOOLS = [
  {
    name: 'limitcast_status',
    description:
      'Usage-limit forecast for Claude Code, Codex and Grok: percent used, burn rate, when each window runs out or resets, and whether starting a subagent is advisable now. Call before spawning subagents or a long task.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'Limit forecast', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'limitcast_report',
    description: 'Token use and API-equivalent dollars from local logs, as rows per day, tool, project and model.',
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'number', minimum: 1, maximum: 365, description: 'How many days back. Default 7.' } },
      additionalProperties: false,
    },
    annotations: { title: 'Usage report', readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
];

/** @param {number} ms */
const iso = (ms) => new Date(ms).toISOString();

/** Current forecast for every window limitcast can see, plus the guard's answer for starting a subagent. @param {number} now */
export async function statusSnapshot(now) {
  const forecasts = forecastAll(oneClaudeAccount([...load(now - KEEP_MS), ...(await readCodex(now - KEEP_MS)), ...grokSamples(now)]), now);
  const when = (/** @type {number} */ ms) => new Date(ms).toLocaleString();
  const hold = guardDecision('Task', forecasts, now, 30);
  return {
    summary: lineText(forecasts, when),
    advice: bindingLine(forecasts, getGrokBudget(), when, grokQuotaSamples(now).length > 0),
    claudeSubagents: hold ? { advisable: false, reason: hold } : { advisable: true, reason: null },
    windows: forecasts.map((f) => ({
      tool: f.src,
      window: f.win,
      usedPercent: Math.round(f.pct * 10) / 10,
      burnPercentPerHour: f.rate === null ? null : Math.round(f.rate * 10) / 10,
      status: f.verdict,
      runsOutAt: f.verdict === 'AT_RISK' && f.wall !== null ? iso(f.wall) : null,
      resetsAt: f.reset ? iso(f.reset) : null,
      today: f.today ?? null,
    })),
    note: 'status: OK, NEAR (close to the limit), AT_RISK (on pace to hit it before the reset), HIT (reached), RESET (window has reset).',
  };
}

/**
 * @param {string} name
 * @param {any} args
 * @param {number} now
 */
async function callTool(name, args, now) {
  if (name === 'limitcast_status') return statusSnapshot(now);
  if (name === 'limitcast_report') {
    const days = args?.days === undefined ? 7 : Number(args.days);
    if (!Number.isFinite(days) || days < 1 || days > 365) throw new Error('days must be a number from 1 to 365');
    const since = now - days * 86400_000;
    return usageJson(await readUsage(since), { since, now });
  }
  throw new Error(`unknown tool: ${name}`);
}

/**
 * One JSON-RPC message in, the response to send (or null for a notification).
 * @param {any} msg
 * @param {() => number} [clock]
 */
export async function handle(msg, clock = Date.now) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = msg;
  if (id === undefined) return null; // a notification (such as notifications/initialized) gets no reply
  const ok = (/** @type {unknown} */ result) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize') {
    const asked = params?.protocolVersion;
    return ok({
      protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'limitcast', version: version() },
    });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: TOOLS });
  if (method === 'tools/call') {
    try {
      const data = await callTool(String(params?.name), params?.arguments, clock());
      return ok({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data });
    } catch (e) {
      return ok({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true });
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

/** Serve newline-delimited JSON-RPC on stdin and stdout until stdin closes. Only protocol messages go to stdout. */
export async function serve() {
  const rl = createInterface({ input: process.stdin });
  const pending = new Set();
  for await (const line of rl) {
    if (!line.trim()) continue;
    const job = (async () => {
      let reply;
      try {
        reply = await handle(JSON.parse(line));
      } catch (e) {
        reply = e instanceof SyntaxError ? { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } } : null;
      }
      if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
    })();
    pending.add(job);
    job.finally(() => pending.delete(job));
  }
  await Promise.all(pending);
}
