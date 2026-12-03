import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { capLevel, sessionCost } from '../src/spend.mjs';
import { sandbox } from './fixtures/cli.mjs';

// claude-sonnet-5-5 lists at $2 per million input tokens and $10 per million output tokens.
const M = 'claude-sonnet-5-5';
const usd3 = (/** @type {number} */ t) => ({ t, model: M, input: 1_000_000, output: 100_000 }); // $3.00

test('capLevel: quiet below 80%, notice to the cap, then one level per whole multiple', () => {
  assert.equal(capLevel(3.9, 5), 0);
  assert.equal(capLevel(4, 5), 0.8);
  assert.equal(capLevel(4.99, 5), 0.8);
  assert.equal(capLevel(5, 5), 1);
  assert.equal(capLevel(9.99, 5), 1);
  assert.equal(capLevel(10, 5), 2);
});

test('sessionCost adds the session transcript and its subagents, and reports unpriced tokens', (t) => {
  const sb = sandbox(t);
  const now = Date.now();
  const file = sb.transcript('app', [usd3(now - 5000)]);
  const sub = join(dirname(file), 'sess-1', 'subagents');
  mkdirSync(sub, { recursive: true });
  const agent = JSON.stringify({
    type: 'assistant',
    timestamp: new Date(now - 4000).toISOString(),
    isSidechain: true,
    requestId: 'ra',
    message: { id: 'ma', model: M, usage: { input_tokens: 1_000_000, output_tokens: 100_000 } },
  });
  writeFileSync(join(sub, 'agent-1.jsonl'), `${agent}\n`);
  const s = sessionCost(file);
  assert.ok(s);
  assert.ok(Math.abs(s.usd - 6) < 1e-6, `expected $6, got ${s.usd}`);
  assert.equal(s.unpriced, 0);
  const odd = sb.transcript('app', [{ t: now - 3000, model: 'some-local-model', input: 500, output: 100 }], 'sess-odd');
  assert.deepEqual(sessionCost(odd), { usd: 0, unpriced: 600 }, 'an unpriced model is reported, not counted as free');
  assert.equal(sessionCost('/nonexistent/x.jsonl')?.usd ?? null, null);
  assert.equal(sessionCost(undefined), null);
});

test('budget session sets, shows and clears the cap, and rejects nonsense', (t) => {
  const sb = sandbox(t);
  assert.match(sb.run(['budget', 'session']).out, /No session dollar cap/);
  assert.match(sb.run(['budget', 'session', '5']).out, /Session cap: \$5\.00/);
  assert.match(sb.run(['budget', 'session']).out, /Session cap: \$5\.00/);
  assert.match(sb.run(['budget', 'session', 'off']).out, /No session dollar cap/);
  for (const bad of ['0', '-3', 'abc', 'Infinity', '1e999']) {
    const r = sb.run(['budget', 'session', bad]);
    assert.equal(r.code, 1, bad);
    assert.match(r.out, /Usage: limitcast budget session/);
  }
});

test('prompt-check: quiet under 80%, a notice at 80%, one hold at the cap, then the re-send goes through', (t) => {
  const sb = sandbox(t);
  sb.run(['budget', 'session', '5']);
  const now = Date.now();
  const hook = (file) => JSON.stringify({ session_id: 'sess-1', transcript_path: file, prompt: 'continue' });

  const low = sb.transcript('app', [usd3(now - 3000)]); // $3.00 = 60%
  assert.equal(sb.run(['prompt-check'], { input: hook(low) }).out.trim(), '');

  const near = sb.transcript('app', [usd3(now - 3000), { t: now - 2000, model: M, input: 600_000, output: 0 }]); // $4.20 = 84%
  const notice = JSON.parse(sb.run(['prompt-check'], { input: hook(near) }).out);
  assert.match(notice.systemMessage, /\$4\.20 of your \$5\.00 cap \(84%/);
  assert.equal(sb.run(['prompt-check'], { input: hook(near) }).out.trim(), '', 'the notice comes once');

  const over = sb.transcript('app', [usd3(now - 3000), usd3(now - 2000)]); // $6.00
  const held = JSON.parse(sb.run(['prompt-check'], { input: hook(over) }).out);
  assert.equal(held.decision, 'block');
  assert.match(held.reason, /\$6\.00 at API list prices, past your \$5\.00 session cap/);
  assert.match(held.reason, /Send your message again/);
  assert.equal(sb.run(['prompt-check'], { input: hook(over) }).out.trim(), '', 'the re-send goes through');

  const twice = sb.transcript('app', [usd3(now - 4000), usd3(now - 3000), usd3(now - 2000), usd3(now - 1000)]); // $12.00
  assert.equal(JSON.parse(sb.run(['prompt-check'], { input: hook(twice) }).out).decision, 'block', 'held again at twice the cap');
});

test('prompt-check does nothing without a cap or with LIMITCAST_ALLOW=1', (t) => {
  const sb = sandbox(t);
  const now = Date.now();
  const over = sb.transcript('app', [usd3(now - 3000), usd3(now - 2000)]);
  const input = JSON.stringify({ session_id: 'sess-1', transcript_path: over, prompt: 'hi' });
  assert.equal(sb.run(['prompt-check'], { input }).out.trim(), '');
  sb.run(['budget', 'session', '5']);
  assert.equal(sb.run(['prompt-check'], { input, env: { LIMITCAST_ALLOW: '1' } }).out.trim(), '');
});

test('guard holds a new subagent for a session over its cap, and only that session', (t) => {
  const sb = sandbox(t);
  sb.run(['budget', 'session', '5']);
  const now = Date.now();
  const over = sb.transcript('app', [usd3(now - 3000), usd3(now - 2000)]);
  const under = sb.transcript('app', [usd3(now - 3000)], 'sess-2');
  const spawn = (file, sid) =>
    sb.run(['guard'], {
      input: JSON.stringify({
        session_id: sid,
        transcript_path: file,
        tool_name: 'Task',
        tool_input: { subagent_type: 'general-purpose', prompt: 'x' },
      }),
    }).out;
  const denied = JSON.parse(spawn(over, 'sess-1'));
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /session cap/);
  assert.doesNotMatch(spawn(under, 'sess-2'), /session cap/);
  assert.equal(
    sb.run(['guard'], {
      input: JSON.stringify({ session_id: 'sess-1', transcript_path: over, tool_name: 'Task', tool_input: {} }),
      env: { LIMITCAST_ALLOW: '1' },
    }).out,
    '',
  );
});
