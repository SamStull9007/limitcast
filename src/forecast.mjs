// @ts-check

/** @typedef {{t:number, src:string, win:string, pct:number, reset:number, sid?:string}} Sample  t: epoch ms, reset: epoch s, sid: Claude session */

const RESET_JITTER_S = 120; // Codex resets_at drifts by seconds between events
// Sessions running side by side report a few points behind each other (up to 10 seen in a month of readings).
const LAG_PCT = 10;
const WEEK_S = 7 * 86400;
const RECENT_MS = 60 * 60 * 1000;
const NEAR_PCT = 95;
const DAY_MS = 24 * 3600_000;
const IMMINENT_MS = 60 * 60_000;

/**
 * Burn rate and limit forecast for one (src, win) series.
 * @param {Sample[]} samples
 * @param {number} now epoch ms
 */
export function forecast(samples, now) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const newest = sorted[sorted.length - 1];
  const window = sorted.filter((s) => Math.abs(s.reset - newest.reset) <= RESET_JITTER_S);
  // Usage only rises within a window, so a lower Claude reading that arrives late is not the current one.
  const last = newest.src === 'claude' ? { ...newest, pct: window.reduce((top, s) => Math.max(top, s.pct), 0) } : newest;
  const resetMs = last.reset * 1000;
  const base = { src: last.src, win: last.win, pct: last.pct, reset: resetMs, rate: null, wall: null };
  if (resetMs <= now) return { ...base, pct: 0, verdict: 'RESET' };
  if (last.pct >= 100) return { ...base, verdict: 'HIT' };

  const recent = window.filter((s) => s.t >= now - RECENT_MS);
  const short = slopePerHour(recent);
  // NEAR: so close to the limit that one heavy turn can finish it, even with no burn rate to go on yet.
  const calm = last.pct >= NEAR_PCT ? 'NEAR' : 'OK';
  const runout = (/** @type {number|null} */ r) => (r === null || r <= 0 ? null : last.t + ((100 - last.pct) / r) * 3600_000);

  let rate = short;
  let wall = runout(short);
  // A multi-day window spans nights and idle days: one busy hour projected across them predicts a runout days
  // early. Use the average pace over the last full day, idle time included, unless the last hour's pace runs
  // the window out within the hour (a burst near the end of the week must still be caught).
  const len = windowMs(last.win);
  if (len >= DAY_MS && !(wall !== null && wall - now <= IMMINENT_MS)) {
    const from = now - DAY_MS;
    // Usage a day ago: 0% if the window began since then, else the last reading before then (or the first one).
    const before = window.filter((s) => s.t <= from);
    const then = resetMs - len >= from ? 0 : (before.at(-1) ?? window[0]).pct;
    rate = (last.pct - then) / 24;
    wall = runout(rate);
  }
  const today = len >= DAY_MS ? allowance(window, last, now, resetMs - len) : null;
  if (wall === null) return { ...base, rate, verdict: calm, today };
  return { ...base, rate, wall, verdict: wall < resetMs ? 'AT_RISK' : calm, today };
}

/**
 * When to run a job queued for after a window's reset: now if it already reset, else a minute after the reset
 * (the provider's reset time and the first reading after it can differ by seconds).
 * @param {{verdict:string, reset:number}} f
 * @param {number} now
 */
export const resetTarget = (f, now) => (f.verdict === 'RESET' || f.reset <= now ? now : f.reset + 60_000);

/**
 * Daily allowance for a multi-day window: an even share of what was left at the start of today (local time)
 * across the days until the reset, and how much of it today has used.
 * @param {Sample[]} window readings of the current window, sorted
 * @param {Sample} last
 * @param {number} now epoch ms
 * @param {number} start epoch ms the window began
 */
export function allowance(window, last, now, start) {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const from = Math.max(midnight, start);
  // Usage at the start of today: 0% if the window began today, else the last reading before midnight.
  // shortcut: with no reading before midnight (limitcast installed today), today's first reading stands in.
  const then = start >= midnight ? 0 : (window.filter((s) => s.t <= from).at(-1) ?? window[0]).pct;
  const daysLeft = (last.reset * 1000 - from) / DAY_MS;
  const budget = (100 - then) / Math.max(1, daysLeft);
  const used = last.pct - then;
  return { budget, used, left: budget - used };
}

/**
 * Length of a window from its name ("5h", "7d", "90m"), in ms; 0 if unknown.
 * @param {string} win
 */
export function windowMs(win) {
  const m = /^(\d+)([mhd])$/.exec(win);
  return m ? Number(m[1]) * { m: 60_000, h: 3600_000, d: DAY_MS }[/** @type {'m'|'h'|'d'} */ (m[2])] : 0;
}

/**
 * Least-squares slope of pct over time, in % per hour.
 * Needs 2+ distinct timestamps spanning at least 5 minutes, or the coarse integer percents are noise.
 * @param {Sample[]} pts
 */
export function slopePerHour(pts) {
  if (pts.length < 2) return null;
  const t0 = pts[0].t;
  const xs = pts.map((p) => (p.t - t0) / 3600_000);
  if (xs[xs.length - 1] - xs[0] < 5 / 60) return null;
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = pts.reduce((a, p) => a + p.pct, 0) / n;
  let num = 0,
    den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (pts[i].pct - my);
    den += (xs[i] - mx) ** 2;
  }
  return den === 0 ? null : num / den;
}

/**
 * Group samples by src+win and forecast each.
 * @param {Sample[]} samples
 * @param {number} now
 */
export function forecastAll(samples, now) {
  /** @type {Map<string, Sample[]>} */
  const groups = new Map();
  for (const s of samples) {
    const k = `${s.src}:${s.win}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)?.push(s);
  }
  return [...groups.values()].map((g) => forecast(g, now)).filter((f) => f !== null);
}

/**
 * Claude sessions can belong to different accounts with different limits, and the feed has no account id.
 * Keep the Claude samples of one account: the one `sid` belongs to if it has readings, else the most recently active one.
 * Codex is untouched. Untagged Claude samples (recorded before 0.2) can't be attributed, so they're dropped once tagged ones exist.
 * @param {Sample[]} samples
 * @param {string} [sid]
 */
export function oneClaudeAccount(samples, sid) {
  const accounts = claudeAccounts(samples);
  if (!accounts.length) return samples;
  const pick = accounts.find((a) => a.some((s) => s.sid === sid)) ?? accounts[0];
  return [...samples.filter((s) => s.src !== 'claude'), ...pick];
}

/**
 * Tagged Claude samples grouped by account, most recently active account first.
 * Each session reports the same account windows, and a session only records when a reading changes, so one
 * session alone often holds too few readings to forecast from. Sessions are the same account when they share
 * at least one window (same reset time), their weeks turn over at the same weekday and hour, and no shared window
 * has a reading more than LAG_PCT below an earlier one: usage within a window only rises.
 * shortcut: two accounts with identical weekly and 5h resets within LAG_PCT of each other would merge; split on
 * a feed account id if Claude Code adds one.
 * @param {Sample[]} samples
 * @returns {Sample[][]}
 */
export function claudeAccounts(samples) {
  /** @type {Map<string, Sample[]>} */
  const sessions = new Map();
  for (const s of samples) {
    if (s.src !== 'claude' || !s.sid) continue;
    sessions.set(s.sid, [...(sessions.get(s.sid) ?? []), s]);
  }
  const latest = (/** @type {Sample[]} */ g) => Math.max(...g.map((s) => s.t));
  /** @type {Sample[][]} */
  const accounts = [];
  for (const g of [...sessions.values()].sort((a, b) => latest(b) - latest(a))) {
    const a = accounts.find((acc) => sameAccount(acc, g));
    if (a) a.push(...g);
    else accounts.push([...g]);
  }
  return accounts;
}

/**
 * @param {Sample[]} a
 * @param {Sample[]} b
 */
function sameAccount(a, b) {
  const weeks = (/** @type {Sample[]} */ g) => [...new Set(g.filter((s) => s.win === '7d').map((s) => s.reset))];
  const apart = (/** @type {number} */ d) => Math.min(d % WEEK_S, WEEK_S - (d % WEEK_S));
  const [wa, wb] = [weeks(a), weeks(b)];
  if (wa.length && wb.length && !wb.some((r) => wa.some((q) => apart(Math.abs(r - q)) <= RESET_JITTER_S))) return false;
  let shared = false;
  const same = (/** @type {Sample} */ x, /** @type {Sample} */ s) => x.win === s.win && Math.abs(x.reset - s.reset) <= RESET_JITTER_S;
  // One representative reading per window of b; the status line runs this, so keep it to a few passes.
  const windows = b.filter((s, i) => b.findIndex((x) => same(x, s)) === i);
  for (const s of windows) {
    const series = a.filter((x) => same(x, s));
    if (!series.length) continue;
    shared = true;
    const merged = [...series, ...b.filter((x) => same(x, s))].sort((x, y) => x.t - y.t);
    let top = Number.NEGATIVE_INFINITY;
    for (const x of merged) {
      if (x.pct < top - LAG_PCT) return false;
      top = Math.max(top, x.pct);
    }
  }
  return shared;
}

/** @param {number} minutes */
export function windowName(minutes) {
  if (minutes === 300) return '5h';
  if (minutes === 10080) return '7d';
  return minutes % 1440 === 0 ? `${minutes / 1440}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}
