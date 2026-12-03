import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { handle } from '../src/mcp.mjs';
import { sandbox } from './fixtures/cli.mjs';

const bin = fileURLToPath(new URL('../bin/limitcast.mjs', import.meta.url));

/** Start `limitcast mcp` in the sandbox, send each message, and return the parsed replies in order. */
async function talk(sb, messages, expect) {
  const child = spawn(process.execPath, [bin, 'mcp'], { env: sb.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  child.stderr.on('data', (d) => {
    err += d;
  });
  for (const m of messages) child.stdin.write(`${typeof m === 'string' ? m : JSON.stringify(m)}\n`);
  const deadline = Date.now() + 8000;
  while (out.split('\n').filter(Boolean).length < expect && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  child.stdin.end();
  await new Promise((r) => child.once('close', r));
  return {
    replies: out
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l)),
    err,
    raw: out,
  };
}

test('initialize, list and call over stdio; stdout carries only protocol messages', async (t) => {
  const sb = sandbox(t);
  const reset = (h) => Math.floor(Date.now() / 1000) + h * 3600;
  sb.run(['statusline'], {
    input: JSON.stringify({
      session_id: 's1',
      rate_limits: { five_hour: { used_percentage: 42, resets_at: reset(3) }, seven_day: { used_percentage: 18, resets_at: reset(100) } },
    }),
  });
  sb.transcript('app', [{ t: Date.now() - 1000, model: 'claude-sonnet-5-5', input: 1000, output: 200 }]);
  const { replies, raw } = await talk(
    sb,
    [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'limitcast_status', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'limitcast_report', arguments: { days: 3 } } },
    ],
    4,
  );
  assert.equal(replies.length, 4, raw);
  assert.equal(replies[0].result.protocolVersion, '2025-06-18');
  assert.equal(replies[0].result.serverInfo.name, 'limitcast');
  assert.deepEqual(
    replies[1].result.tools.map((x) => x.name),
    ['limitcast_status', 'limitcast_report'],
  );
  assert.ok(replies[1].result.tools.every((x) => x.annotations.readOnlyHint === true));

  const status = replies[2].result.structuredContent;
  assert.match(status.summary, /^5h 42% · 7d 18%/);
  assert.equal(status.windows.length, 2);
  assert.equal(status.claudeSubagents.advisable, true);
  assert.equal(JSON.parse(replies[2].result.content[0].text).windows.length, 2);

  const report = replies[3].result.structuredContent;
  assert.equal(report.totals.tokens, 1200);
});

test('errors: unknown method, bad arguments, unknown tool, malformed JSON', async (t) => {
  const sb = sandbox(t);
  const { replies } = await talk(
    sb,
    [
      { jsonrpc: '2.0', id: 1, method: 'resources/list' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'limitcast_report', arguments: { days: 9999 } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'rm_rf', arguments: {} } },
      '{not json',
      { jsonrpc: '2.0', id: 4, method: 'ping' },
    ],
    5,
  );
  const byId = Object.fromEntries(replies.map((r) => [String(r.id), r]));
  assert.equal(byId['1'].error.code, -32601);
  assert.equal(byId['2'].result.isError, true);
  assert.match(byId['2'].result.content[0].text, /days must be/);
  assert.equal(byId['3'].result.isError, true);
  assert.equal(byId.null.error.code, -32700);
  assert.deepEqual(byId['4'].result, {});
});

test('handle: an unsupported protocol version gets the newest one; a notification gets no reply', async () => {
  const r = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.equal(r.result.protocolVersion, '2025-06-18');
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((await handle([])).error.code, -32600);
});
