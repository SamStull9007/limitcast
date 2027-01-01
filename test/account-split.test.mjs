import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calibrate } from '../src/calibrate.mjs';
import { claudeAccounts, forecast } from '../src/forecast.mjs';

const t0 = Date.UTC(2026, 9, 24, 12);
const M = 60_000;
const reset = t0 / 1000 + 5 * 3600;
const week = t0 / 1000 + 3 * 86400;
const s = (min, pct, sid, win = '5h', at = win === '5h' ? reset : week) => ({ t: t0 + min * M, src: 'claude', win, pct, reset: at, sid });

test('parallel sessions that report a few points behind each other stay one account', () => {
  const samples = [s(0, 21, 'a'), s(1, 29, 'a'), s(2, 23, 'b'), s(3, 28, 'b'), s(4, 29, 'c')];
  assert.equal(claudeAccounts(samples).length, 1);
});

test('a different weekly reset means a different account, however close the 5h readings are', () => {
  const a = [s(0, 20, 'a'), s(0, 40, 'a', '7d')];
  const b = [s(1, 22, 'b'), s(1, 41, 'b', '7d', week + 3600)];
  assert.equal(claudeAccounts([...a, ...b]).length, 2);
  // The same weekday and hour a week earlier is the same account.
  const old = [s(-60, 18, 'b'), s(-60, 90, 'b', '7d', week - 7 * 86400)];
  assert.equal(claudeAccounts([...a, ...old]).length, 1);
});

test('a reading that arrives late does not lower the Claude percent', () => {
  const now = t0 + 10 * M;
  assert.equal(forecast([s(0, 90, 'a'), s(8, 100, 'a'), s(9, 96, 'b')], now).verdict, 'HIT');
  assert.equal(forecast([s(0, 40, 'a'), s(8, 50, 'a'), s(9, 47, 'b')], now).pct, 50);
});

test('calibration counts a rise once when a late lower reading comes between', () => {
  // Truth: 5 %/M new, 0.1 %/M cached; the meter rises 1% a minute, and a second session keeps reporting 3% behind.
  const samples = [];
  const usage = [];
  for (let i = 0; i <= 40; i++) {
    samples.push(s(i, i, 'a'));
    if (i >= 3 && i % 4 === 0) samples.push(s(i + 0.2, i - 3, 'b'));
    if (!i) continue;
    const k = (i % 5) / 5;
    usage.push({
      t: t0 + i * M - 1000,
      src: 'claude',
      session: 'a',
      input: k * 200_000,
      cacheWrite: 0,
      output: 0,
      cacheRead: (1 - k) * 10_000_000,
    });
  }
  const c = calibrate(samples, usage);
  assert.ok(Math.abs(c.fresh - 5) < 0.01, `fresh ${c.fresh}`);
  assert.ok(Math.abs(c.read - 0.1) < 0.001, `read ${c.read}`);
  assert.equal(c.n, 40);
});
