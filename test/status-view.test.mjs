import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lineText } from '../src/hints.mjs';
import { sandbox } from './fixtures/cli.mjs';

const bin = fileURLToPath(new URL('../bin/limitcast.mjs', import.meta.url));

/** Record one Claude Code status-line reading in the sandbox: both windows, resetting in the future. */
function feed(sb, five, seven) {
  const reset = (h) => Math.floor(Date.now() / 1000) + h * 3600;
  const input = JSON.stringify({
    session_id: 's1',
    rate_limits: { five_hour: { used_percentage: five, resets_at: reset(3) }, seven_day: { used_percentage: seven, resets_at: reset(100) } },
  });
  const r = sb.run(['statusline'], { input });
  assert.equal(r.code, 0, r.err);
}

test('status --line is one short line with no table and no newline inside', (t) => {
  const sb = sandbox(t);
  feed(sb, 42, 18);
  const r = sb.run(['status', '--line']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trimEnd().split('\n').length, 1);
  assert.match(r.out, /^5h 42% · 7d 18%/);
  assert.doesNotMatch(r.out, /window\s+used/);
});

test('lineText orders Claude, Codex, Grok and names the tool once several have readings', () => {
  const row = (src, win, pct, verdict = 'OK', wall = null) => ({ src, win, pct, verdict, wall, reset: 0, rate: null });
  const clock = (ms) => `t${ms}`;
  assert.equal(lineText([], clock), 'waiting for data');
  assert.equal(lineText([row('claude', '7d', 18), row('claude', '5h', 42)], clock), '5h 42% · 7d 18%');
  assert.equal(
    lineText([row('grok', '5h', 22), row('codex', '7d', 1), row('claude', '5h', 7, 'AT_RISK', 99), row('claude', '7d', 25, 'RESET')], clock),
    'claude 5h 7% ⚠ out t99 · claude 7d 0% · codex 7d 1% · grok 5h 22%',
  );
  assert.equal(lineText([row('claude', '5h', 100, 'HIT')], clock), '5h 100% ⛔ limit hit');
});

test('status --line without data says so instead of printing an empty line', (t) => {
  const r = sandbox(t).run(['status', '--line']);
  assert.equal(r.out.trim(), 'waiting for data');
});

test('status --line flags a window headed for its limit', (t) => {
  const sb = sandbox(t);
  feed(sb, 99, 10);
  assert.match(sb.run(['status', '--line']).out, /5h 99% ⚠ (out|near limit)|⛔/);
});

test('status --watch redraws on a timer and refuses --json', async (t) => {
  const sb = sandbox(t);
  feed(sb, 30, 10);
  assert.equal(sb.run(['status', '--watch', '--json']).code, 1);

  const child = spawn(process.execPath, [bin, 'status', '--watch', '--interval', '1'], { env: sb.env });
  t.after(() => child.kill());
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no second frame in time:\n${out}`)), 8000);
    child.stdout.on('data', () => {
      if ((out.match(/limitcast status · /g) ?? []).length >= 2) {
        clearTimeout(timer);
        resolve(undefined);
      }
    });
  });
  assert.match(out, /every 1s/);
  assert.match(out, /5h\s+30%/);
});
