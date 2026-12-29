// @ts-check
import { homedir } from 'node:os';
import { join } from 'node:path';
import { menuPage } from './html.mjs';
import { fmtBig, valuePeriod } from './value.mjs';

// The top of `limitcast results --html`: figures limitcast can actually support, each one labeled.
// No disk and no transcripts. The command passes the records it already loaded.

/** @param {number} ms */
function localDayStart(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** @param {number} ms @param {number} n */
function addLocalDays(ms, n) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/** @param {number} ms */
function localISO(ms) {
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** @param {number} ms */
function spokenDate(ms) {
  return new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

/** @param {number} ms */
function monthName(ms) {
  return new Date(ms).toLocaleDateString('en-US', { month: 'long' });
}

/** Inclusive days inside one month, such as "June 1–15". @param {number} from @param {number} until */
function daySpan(from, until) {
  const a = new Date(from);
  const b = new Date(until);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) {
    if (a.getDate() === b.getDate()) return `${monthName(from)} ${a.getDate()}`;
    return `${monthName(from)} ${a.getDate()}–${b.getDate()}`;
  }
  return `${spokenDate(from)} – ${spokenDate(until)}`;
}

/** An ISO day from the hidden table, shown as "June 15, 2026" when it matches. @param {string} label */
function labelDate(label) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label);
  if (!m) return label;
  return spokenDate(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime());
}

/** Local midnight on the first of the month. @param {number} ms */
function monthStart(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/** Local midnight on 1 January. @param {number} ms */
function yearStart(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), 0, 1).getTime();
}

/**
 * The same clock time last month, or the start of this month when that date does not exist.
 * @param {number} now
 */
function sameMomentLastMonth(now) {
  const d = new Date(now);
  const shifted = new Date(d.getFullYear(), d.getMonth() - 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  const expected = (d.getMonth() + 11) % 12;
  if (shifted.getMonth() !== expected) return monthStart(now);
  return shifted.getTime();
}

/**
 * Estimated context tokens not re-sent for this month, the same point last month, and the year to date.
 * A month that started before the baseline is unavailable, not zero. Records without call timestamps stay out of the sums.
 * @param {import('./value.mjs').Value|null|undefined} value
 * @param {number} now
 */
export function savingsPace(value, now) {
  const asOf = Number.isFinite(now) ? now : null;
  const empty = { month: null, prior: null, ytd: null, asOf };
  if (!Number.isFinite(now) || !value || typeof value.sessions !== 'object' || value.sessions == null) return empty;
  const watched = Number.isFinite(value.contextSince) ? value.contextSince : null;
  if (watched == null || watched > now) return empty;
  const thisStart = monthStart(now);
  const priorAnchor = new Date(thisStart);
  const priorStart = new Date(priorAnchor.getFullYear(), priorAnchor.getMonth() - 1, 1).getTime();
  const priorUntil = sameMomentLastMonth(now);
  /** @param {number} since @param {number} until */
  const take = (since, until) => {
    try {
      const period = valuePeriod(value, since, until);
      return { tokens: finite(period.tokens), legacy: finite(period.legacy) };
    } catch {
      return null;
    }
  };
  const month = take(Math.max(thisStart, watched), now);
  const prior = take(priorStart, Math.max(priorStart, priorUntil));
  const ytd = take(Math.max(yearStart(now), watched), now);
  if (!month || !ytd) return empty;
  const priorOk = Boolean(prior) && watched <= priorStart;
  return {
    month: { tokens: month.tokens, from: Math.max(thisStart, watched), partial: watched > thisStart },
    prior: priorOk ? { tokens: prior.tokens, from: priorStart, until: priorUntil, capped: priorUntil === thisStart } : null,
    ytd: { tokens: ytd.tokens, from: Math.max(yearStart(now), watched), partial: watched > yearStart(now) },
    asOf,
  };
}

const HEAT_WEEKS = 26;

/** Monday of the week 25 weeks before the week that contains `now`. @param {number} now */
export function stripStart(now) {
  const today = localDayStart(now);
  const sinceMonday = (new Date(today).getDay() + 6) % 7;
  return addLocalDays(addLocalDays(today, -sinceMonday), -(HEAT_WEEKS - 1) * 7);
}

const esc = (/** @type {string} */ s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A figure we can print. Anything else becomes the fallback so the page never shows NaN. @param {unknown} n @param {number} [fallback] */
const finite = (n, fallback = 0) => (typeof n === 'number' && Number.isFinite(n) ? n : fallback);

const EXTRA_STALE_MS = 30 * 60 * 1000;
const EXTRA_SKEW_MS = 5 * 60 * 1000;

/**
 * Claude extra usage from the local cache the menu bar already writes. No network.
 * @param {string} text
 * @param {number} now
 * @returns {{used:number, limit:number, currency:string, at:number, stale:boolean}|null}
 */
export function parseExtraUsage(text, now) {
  if (typeof text !== 'string' || !Number.isFinite(now)) return null;
  const take = (/** @type {string} */ name) => {
    const found = new RegExp(`^${name}=(.*)$`, 'm').exec(text);
    return found ? found[1].trim() : '';
  };
  const ts = take('TIMESTAMP');
  const usedRaw = take('COST_USED');
  const limitRaw = take('COST_LIMIT');
  const currency = take('COST_CURRENCY');
  const amount = /^(?:\d+\.\d+|\d+)$/;
  if (!/^\d+$/.test(ts) || !amount.test(usedRaw) || !amount.test(limitRaw) || !/^[A-Z]{3}$/.test(currency)) return null;
  const used = Number(usedRaw);
  const limit = Number(limitRaw);
  let at = Number(ts);
  if (at < 1e12) at *= 1000;
  if (!Number.isFinite(used) || !Number.isFinite(limit) || !Number.isFinite(at) || used < 0 || limit < 0) return null;
  if (at > now + EXTRA_SKEW_MS) return null;
  const ahead = at > now;
  return { used, limit, currency, at: ahead ? now : at, stale: !ahead && now - at >= EXTRA_STALE_MS };
}

/** Cache path. LIMITCAST_EXTRA_USAGE wins, then XDG_CACHE_HOME, then ~/.cache. @param {NodeJS.ProcessEnv} [env] */
export function extraUsagePath(env = process.env) {
  if (env.LIMITCAST_EXTRA_USAGE) return env.LIMITCAST_EXTRA_USAGE;
  const home = env.HOME || homedir();
  return join(env.XDG_CACHE_HOME || join(home, '.cache'), 'tokscale', 'claude-extra-usage');
}

/** @param {number} n @param {string} currency */
function money(n, currency) {
  const sym = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : currency === 'GBP' ? '£' : `${currency} `;
  return `${sym}${n.toFixed(2)}`;
}

const KINDS = new Set(['hold', 'budget', 'today', 'switch', 'default', 'cold', 'run', 'spend', 'type', 'duplicate']);
const ACTION_ROWS = [
  ['hold', 'Held because a limit was close'],
  ['budget', 'Held a subagent over its budget'],
  ['today', 'Held a call that would use too much of today'],
  ['switch', 'Switched to a smaller model near a limit'],
  ['default', 'Chose a model for the task'],
  ['cold', 'Held a call that would rebuild a cold cache'],
  ['run', 'Stopped a subagent past its per-run token cap'],
  ['spend', 'Held a call at the session dollar cap'],
  ['type', 'Held a subagent over its per-session type cap'],
  ['duplicate', 'Held a duplicate subagent'],
];

/** @param {number} m minutes */
const fmtMin = (m) => (m >= 90 ? `${(m / 60).toFixed(1)} h` : `${Math.round(m)} min`);

/**
 * @param {import('./results.mjs').Block[]} blocks
 * @param {number} start
 * @param {number} end
 */
function appliedEvents(blocks, start, end) {
  let n = 0;
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (!b || b.shadow || !Number.isFinite(b.t) || b.t < start || b.t >= end || !KINDS.has(b.kind ?? 'hold')) continue;
    n++;
  }
  return n;
}

/**
 * @param {import('./value.mjs').Value} value
 * @param {import('./results.mjs').Block[]} blocks
 * @param {number} start
 * @param {number} end
 */
function dayTokens(value, start, end) {
  if (!value || typeof value.sessions !== 'object' || value.sessions == null) return 0;
  try {
    return finite(valuePeriod(value, start, end).tokens);
  } catch {
    return 0;
  }
}

function oneDay(value, blocks, start, end) {
  return {
    start,
    label: localISO(start),
    tokens: dayTokens(value, start, end),
    events: appliedEvents(blocks, start, end),
  };
}

/**
 * @param {{now:number, days:number, value:import('./value.mjs').Value, totals:ReturnType<import('./value.mjs').valueTotals>, start:{first:number, last:number}|null, insight:ReturnType<import('./insights.mjs').periodInsights>, stripBlocks:import('./results.mjs').Block[], hasReadings:boolean}} r
 */
export function overviewModel({ now, days, value, totals, start, insight, stripBlocks, hasReadings }) {
  const dayCount = Math.max(1, Math.round(finite(days, 7)) || 7);
  const safeInsight = insight && typeof insight === 'object' ? insight : {};
  const safeTotals = totals && typeof totals === 'object' ? totals : {};
  const safeStart = start && Number.isFinite(start.first) && Number.isFinite(start.last) ? start : null;
  if (!hasReadings || !Number.isFinite(now)) {
    return { hasReadings: false, days: dayCount, strip: [], legacy: 0, totals: safeTotals, start: safeStart, insight: safeInsight };
  }
  const today = localDayStart(now);
  const first = stripStart(now);
  /** @type {{start:number, label:string, tokens:number, events:number}[]} */
  const strip = [];
  for (let t = first; Number.isFinite(t) && t < today; t = addLocalDays(t, 1)) strip.push(oneDay(value, stripBlocks, t, addLocalDays(t, 1)));
  strip.push(oneDay(value, stripBlocks, today, now));
  const sessions = value && typeof value.sessions === 'object' && value.sessions ? Object.values(value.sessions) : [];
  const legacy = sessions.filter((s) => !s || typeof s !== 'object' || !Array.isArray(s.calls)).length;
  return {
    hasReadings: true,
    days: dayCount,
    strip,
    legacy,
    totals: safeTotals,
    start: safeStart,
    insight: safeInsight,
    pace: savingsPace(value, now),
  };
}

/** @param {string} title @param {string} mark @param {string} body @param {string} [id] */
const card = (title, mark, body, id = '') =>
  `<article class="card"${id ? ` id="${id}"` : ''}><header class="card-h"><h2>${esc(title)}</h2><span class="mark">${esc(mark)}</span></header>${body}</article>`;

/** @param {number} pct 0-100 */
function ring(pct) {
  const p = Math.max(0, Math.min(100, finite(pct)));
  const r = 46;
  const c = 2 * Math.PI * r;
  const dash = (p / 100) * c;
  return `<svg class="ring" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${r}" fill="none" stroke="#30363d" stroke-width="11"/><circle cx="60" cy="60" r="${r}" fill="none" stroke="#adf26b" stroke-width="11" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/></svg>`;
}

/** @param {number[]} points */
function spark(points) {
  const nums = points.map((v) => finite(v));
  if (nums.length < 2) return '';
  const max = Math.max(1, ...nums);
  const w = 240;
  const h = 40;
  const step = (w - 6) / (nums.length - 1);
  const line = nums
    .map((v, i) => {
      const x = 3 + i * step;
      const y = h - 6 - (v / max) * (h - 12);
      return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join('');
  const lastX = (3 + (nums.length - 1) * step).toFixed(1);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${line} L${lastX},${h} L3,${h} Z" fill="#adf26b" opacity="0.2"/><path d="${line}" fill="none" stroke="#adf26b" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

/** @param {{tokens:number, events:number}[]} strip */
function activeRun(strip) {
  let n = 0;
  for (let i = strip.length - 1; i >= 0; i--) {
    if (finite(strip[i]?.tokens) > 0 || finite(strip[i]?.events) > 0) n++;
    else break;
  }
  return n;
}

/** @param {NonNullable<ReturnType<typeof overviewModel>['strip']>} strip */
function heatmap(strip) {
  const max = Math.max(0, ...strip.map((d) => finite(d?.tokens)));
  const months = [];
  let last = '';
  for (let i = 0; i < strip.length; i += 7) {
    const week = strip.slice(i, i + 7);
    const boundary = week.find((d) => new Date(d.start).getDate() === 1);
    const anchor = boundary ?? (i === 0 ? week[0] : null);
    const name = anchor ? new Date(anchor.start).toLocaleString('en', { month: 'short' }) : '';
    const show = name && name !== last;
    months.push(`<span>${show ? esc(name) : ''}</span>`);
    if (show) last = name;
  }
  const cells = strip
    .map((d) => {
      const tokens = finite(d?.tokens);
      const ratio = max > 0 ? tokens / max : 0;
      const lv = tokens > 0 ? (ratio > 0.75 ? 4 : ratio > 0.5 ? 3 : ratio > 0.25 ? 2 : 1) : finite(d?.events) > 0 ? 1 : 0;
      const hot = tokens > 0 ? ' bar' : '';
      return `<i class="sq lv${lv}${hot}" title="${esc(`${labelDate(d?.label ?? '')}: ${fmtBig(tokens)}`)}"></i>`;
    })
    .join('');
  const active = strip.filter((d) => finite(d?.tokens) > 0 || finite(d?.events) > 0).length;
  return `<div class="heat"><div class="heat-top"><div><h2>Calendar</h2><p class="fine">Each square is one day. Brighter means more Claude context was not sent again.</p></div><p class="heat-count"><strong>${active}</strong> active days</p></div><div class="heat-scroll"><div class="heat-plot"><div class="heat-months">${months.join('')}</div><div class="heat-body"><div class="dows" aria-hidden="true"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div><div class="cells" role="img" aria-label="Claude context not sent again, one square per local day">${cells}</div></div></div></div></div>`;
}

/** @param {NonNullable<ReturnType<typeof overviewModel>['strip']>} strip */
function areaChart(strip) {
  if (!strip.length) return '';
  const peak = Math.max(0, ...strip.map((d) => finite(d.tokens)));
  const max = Math.max(1, peak);
  const w = 860;
  const h = 128;
  const pad = 14;
  const step = (w - pad * 2) / Math.max(1, strip.length - 1);
  const yOf = (/** @type {number} */ v) => h - pad - (v / max) * (h - pad * 2);
  const pts = strip.map((d, i) => [pad + i * step, yOf(finite(d.tokens))]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  const area = `${line} L${last[0].toFixed(1)},${(h - pad).toFixed(1)} L${pts[0][0].toFixed(1)},${(h - pad).toFixed(1)} Z`;
  const grid = [0, 0.5, 1]
    .map((f) => {
      const y = yOf(max * f).toFixed(1);
      return `<line x1="${pad}" y1="${y}" x2="${w - pad}" y2="${y}" stroke="#30363d" stroke-width="1"/>`;
    })
    .join('');
  const avg = strip.reduce((a, d) => a + d.tokens, 0) / Math.max(1, strip.length);
  const yAvg = yOf(avg).toFixed(1);
  const label = peak > 0 ? `<text x="${w - pad}" y="14" text-anchor="end" fill="#a8b2bc" font-size="11">${esc(fmtBig(peak))}</text>` : '';
  return `<svg class="area" viewBox="0 0 ${w} ${h}" role="img" aria-label="Claude context not sent again, one point per day">${grid}<line x1="${pad}" y1="${yAvg}" x2="${w - pad}" y2="${yAvg}" stroke="#adf26b" stroke-opacity="0.45" stroke-dasharray="3 4"/><path d="${area}" fill="#adf26b" opacity="0.22"/><path d="${line}" fill="none" stroke="#adf26b" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5" fill="#adf26b"/>${label}</svg>`;
}

/** @param {string} label @param {string} range @param {number|null} tokens */
function paceFigure(label, range, tokens) {
  const missing = tokens == null;
  const value = missing ? 'unavailable' : fmtBig(tokens);
  return `<div class="pace-cell"><p class="pace-k">${esc(label)}</p><p class="stat${missing ? ' is-missing' : ''}">${esc(value)}</p><p class="pace-range">${esc(range)}</p></div>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function contextCard(model) {
  const { totals, start } = model;
  const tokens = finite(totals?.tokens);
  if (!start && !(tokens > 0))
    return card('All sessions', 'Estimated', '<p>Run <code>limitcast trim</code> once to record your starting context.</p>', 'context');
  if (!(tokens > 0)) {
    return card(
      'All sessions',
      'Estimated',
      '<p>Starting context is no smaller than when limitcast first measured it. Run <code>limitcast trim</code> to see what to cut.</p>',
      'context',
    );
  }
  const calls = finite(totals?.turns);
  const sessions = finite(totals?.sessions);
  const sub = `Claude context not sent again · ${calls} call${calls === 1 ? '' : 's'} · ${sessions} session${sessions === 1 ? '' : 's'}`;
  return `<article class="card metric" id="context"><header class="card-h"><h2>All sessions</h2><span class="mark">Estimated</span></header><p class="stat">${esc(fmtBig(tokens))}</p><p class="sub">${esc(sub)}</p><p class="fine">Every watched session. Estimated from characters / 4. This is not a causal measurement.</p>${start ? '' : '<p class="fine">Run <code>limitcast trim</code> once to record the controllable starting context.</p>'}</article>`;
}

/** @param {{month?: {tokens:number, from:number}|null, prior?: {tokens:number, from:number, capped?:boolean}|null}|null|undefined} pace */
function paceSentence(pace) {
  if (!pace?.month || !pace.prior) return 'Month-over-month comparison: unavailable until two complete months have been observed.';
  const delta = pace.month.tokens - pace.prior.tokens;
  const monthLabel = monthName(pace.month.from);
  const priorLabel = monthName(pace.prior.from);
  const against = pace.prior.capped ? priorLabel : `the same days in ${priorLabel}`;
  if (delta === 0) return `${monthLabel} matches ${against}.`;
  return `${monthLabel} is ${fmtBig(Math.abs(delta))} ${delta > 0 ? 'more than' : 'fewer than'} ${against}.`;
}

/** Named month, the same days last month, and the calendar year. @param {ReturnType<typeof overviewModel>} model */
function paceCard(model) {
  const pace = model?.pace ?? { month: null, prior: null, ytd: null, asOf: null };
  const asOf = Number.isFinite(pace.asOf) ? pace.asOf : null;
  const monthLabel = pace.month ? monthName(pace.month.from) : asOf == null ? 'This month' : monthName(asOf);
  const priorAnchor = asOf == null ? null : new Date(new Date(asOf).getFullYear(), new Date(asOf).getMonth() - 1, 1).getTime();
  const priorLabel = pace.prior ? monthName(pace.prior.from) : priorAnchor == null ? 'Last month' : monthName(priorAnchor);
  const yearLabel = pace.ytd ? String(new Date(pace.ytd.from).getFullYear()) : asOf == null ? 'This year' : String(new Date(asOf).getFullYear());
  const monthRange = !pace.month
    ? 'Needs a full month of watching'
    : pace.month.partial
      ? `Since ${spokenDate(pace.month.from)}`
      : asOf == null
        ? ''
        : daySpan(pace.month.from, asOf);
  const priorRange = !pace.prior
    ? 'Needs a full month of watching'
    : pace.prior.capped
      ? `All of ${monthName(pace.prior.from)}`
      : daySpan(pace.prior.from, pace.prior.until);
  let yearRange = 'Needs watching this year';
  if (pace.ytd?.partial) yearRange = `Since ${spokenDate(pace.ytd.from)}`;
  else if (pace.ytd && asOf != null) yearRange = `January 1 – ${monthName(asOf)} ${new Date(asOf).getDate()}`;
  const change = paceSentence(pace);
  const all = model?.totals?.tokens;
  const allNote = pace.ytd && Number.isFinite(all) && all !== pace.ytd.tokens ? ` All sessions together: ${fmtBig(all)}.` : '';
  const method = `Estimate for Claude only, from characters / 4. This is not a causal measurement. Codex and Grok are not included.${allNote}`;
  return `<div class="pace-grid">${paceFigure(monthLabel, monthRange, pace.month ? pace.month.tokens : null)}${paceFigure(priorLabel, priorRange, pace.prior ? pace.prior.tokens : null)}${paceFigure(yearLabel, yearRange, pace.ytd ? pace.ytd.tokens : null)}</div><p class="pace-change">${esc(change)}</p><p class="fine">${esc(method)}</p>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function periodCard(model) {
  const { insight, days, strip } = model;
  const window = days === 1 ? 'Last day' : `Last ${days} days`;
  const previous = insight?.previousContext;
  const yesterday = strip.length > 1 ? fmtBig(finite(strip[strip.length - 2].tokens)) : '0';
  const before = days === 1 ? 'The day before' : `The ${days} days before`;
  const prev = previous == null || !Number.isFinite(previous) ? 'unavailable' : fmtBig(previous);
  const note =
    previous == null || !Number.isFinite(previous)
      ? '<p class="fine">Previous-period comparison: unavailable until two complete periods have been observed.</p>'
      : '';
  const calls = finite(insight?.context?.calls);
  return `<article class="card metric"><header class="card-h"><h2>Claude context not sent again</h2><span class="mark">Estimated</span></header><p class="stat">${esc(fmtBig(finite(insight?.context?.tokens)))}</p><p class="sub">${esc(`${window} · ${calls} call${calls === 1 ? '' : 's'}`)}</p>${spark(strip.slice(-days).map((d) => finite(d.tokens)))}<div class="cmp"><div><span>Yesterday</span><strong>${esc(yesterday)}</strong></div><div><span>${esc(before)}</span><strong>${esc(prev)}</strong></div></div>${note}</article>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function ringCard(model) {
  const { totals } = model;
  const windowPct = totals?.windowPct;
  const calib = totals?.calib;
  if (windowPct !== null && Number.isFinite(windowPct) && calib?.fresh > 0 && calib?.read > 0) {
    const pct = windowPct < 1 ? windowPct.toFixed(2) : windowPct.toFixed(1);
    const fresh = fmtBig(Math.round(1e6 / calib.fresh));
    const read = fmtBig(Math.round(1e6 / calib.read));
    return `<article class="card metric ring-card"><header class="card-h"><h2>Share of one 5-hour window</h2><span class="mark">Estimated</span></header><div class="ring-wrap">${ring(Number(pct))}<div class="ring-mid"><strong>${esc(pct)}%</strong></div></div><p class="fine">Estimated share of one 5-hour window. 1% is about ${esc(fresh)} new tokens, or ${esc(read)} when those tokens are cached.</p></article>`;
  }
  const sessions = finite(totals?.sessions);
  const contributed = finite(totals?.contributed);
  const pct = sessions ? Math.round((contributed / sessions) * 100) : 0;
  return `<article class="card metric ring-card"><header class="card-h"><h2>Sessions that started smaller</h2><span class="mark">Measured</span></header><div class="ring-wrap">${ring(pct)}<div class="ring-mid"><strong>${pct}%</strong></div></div><p class="fine">${esc(String(contributed))} of ${esc(String(sessions))} sessions started below the first snapshot.</p></article>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function startCard(model) {
  const { start } = model;
  if (!start || !Number.isFinite(start.first) || !Number.isFinite(start.last)) {
    return card('Starting size', 'Measured', '<p>Run <code>limitcast trim</code> once to record your starting context.</p>');
  }
  const from = Math.round(start.first / 4);
  const to = Math.round(start.last / 4);
  const delta = to - from;
  const change =
    delta === 0 ? 'No change since the first reading.' : `${delta > 0 ? 'Up' : 'Down'} ${fmtBig(Math.abs(delta))} since the first reading.`;
  return card(
    'Starting size',
    'Measured',
    `<p class="stat fit">${esc(`~${fmtBig(to)} now`)}</p><p class="sub">measured starting size of a Claude session</p><p class="fine">${esc(`First reading ~${fmtBig(from)}. ${change}`)}</p>`,
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function forecastCard(model) {
  const { totals } = model;
  if (!finite(totals?.hits)) return card('Warned before the limit', 'Measured', '<p>No limit has been reached.</p>', 'forecast');
  const leads = (Array.isArray(totals?.leads) ? totals.leads : []).filter((n) => Number.isFinite(n) && n >= 0);
  const avg = leads.length ? leads.reduce((a, b) => a + b, 0) / leads.length : null;
  const ahead = avg === null ? '' : ` On average ${fmtMin(avg)} ahead.`;
  return card(
    'Warned before the limit',
    'Measured',
    `<p class="stat">${esc(`${leads.length} of ${finite(totals?.watched)}`)}</p><p class="sub">Limits that had a warning before they were reached</p><p class="fine">${esc(`${finite(totals?.hits)} reached.${ahead} Replayed from saved readings.`)}</p>`,
    'forecast',
  );
}

/**
 * @param {ReturnType<typeof overviewModel>} model
 * @param {{hit?:number, under?:number, open?:number}} [guard]
 */
function guardCard(model, guard) {
  const fired = ACTION_ROWS.flatMap(([kind, label]) => {
    const n = finite(model.insight?.actions?.[kind]?.actual);
    return n > 0 ? [`${label} ${n}`] : [];
  });
  const applied = fired.length ? `${fired.join('. ')}.` : 'No guard action in this period.';
  let after = '';
  if (guard) {
    const parts = [];
    if (guard.hit) parts.push(`${guard.hit} reached 100%`);
    if (guard.under) parts.push(`${guard.under} reset below 100%`);
    if (guard.open) parts.push(`${guard.open} still open`);
    after = parts.length ? `Afterwards: ${parts.join(', ')}.` : 'No forecast hold was judged afterward.';
  }
  return card(
    'What the guard did',
    'Counted only',
    `<p class="sub">How many times the guard stepped in</p><p>${esc(applied)}</p>${after ? `<p class="fine">${esc(after)}</p>` : ''}<p class="fine">Holds and warnings are not measured saved tokens or proven prevented interruptions.</p>`,
    'guard',
  );
}

/** Last two path segments, so a project name fits the card. @param {string} name */
function shortProject(name) {
  const parts = name.split(/[/\\]/).filter(Boolean);
  if (parts.length <= 2 || name.length <= 34) return name;
  return parts.slice(-2).join('/');
}

/**
 * The Claude project with the most new tokens in the period. Cached reads are left out.
 * @param {{src?:string, project?:string, input?:number, cacheWrite?:number, output?:number}[]} usage
 * @returns {{name:string, tokens:number, share:number}|null}
 */
export function topClaudeProject(usage) {
  if (!Array.isArray(usage)) return null;
  /** @type {Map<string, number>} */
  const by = new Map();
  let all = 0;
  for (const u of usage) {
    if (u?.src !== 'claude') continue;
    const n = finite(u.input) + finite(u.cacheWrite) + finite(u.output);
    if (!(n > 0)) continue;
    const name = u.project || '(unknown)';
    by.set(name, (by.get(name) ?? 0) + n);
    all += n;
  }
  let best = /** @type {{name:string, tokens:number}|null} */ (null);
  for (const [name, tokens] of by) if (!best || tokens > best.tokens) best = { name, tokens };
  if (!best || !all) return null;
  return { name: best.name, tokens: best.tokens, share: Math.round((100 * best.tokens) / all) };
}

/**
 * @param {ReturnType<typeof overviewModel>} model
 * @param {{label:string, tokens:number, share:number}[]} [sources]
 * @param {{name:string, tokens:number, share:number}|null} [project]
 */
function useCard(model, sources = [], project = null) {
  const list = Array.isArray(sources) ? sources : [];
  if (!list.length) {
    const providers = Array.isArray(model.insight?.providers) ? model.insight.providers : [];
    const rows = providers
      .map(
        (p) =>
          `<tr><td>${esc(p?.src)}</td><td class="num">${esc(fmtBig(finite(p?.fresh)))}</td><td class="num">${esc(fmtBig(finite(p?.read)))}</td><td class="num">${esc(fmtBig(finite(p?.output)))}</td><td class="num">${esc(String(finite(p?.activeDays)))}</td></tr>`,
      )
      .join('');
    return card(
      'Tokens used',
      'Measured',
      `<p class="sub">What Claude, Codex, and Grok consumed</p><p>This is usage, separate from context that was not sent again. No recorded activity does not prove a tool was unused.</p><div class="table"><table><thead><tr><th>Tool</th><th class="num">New input and cache writes</th><th class="num">Cached reads</th><th class="num">Output</th><th class="num">Active days (UTC)</th></tr></thead><tbody>${rows}</tbody></table></div>`,
      'use',
    );
  }
  const max = Math.max(0, ...list.map((row) => finite(row?.tokens)));
  const rows = list
    .filter((s) => s && finite(s.tokens) > 0)
    .map((s) => {
      const tokens = finite(s.tokens);
      const width = max > 0 ? Math.max(2, Math.round((100 * tokens) / max)) : 0;
      const share = Number.isFinite(s.share) ? s.share : 0;
      return `<div class="src-row"><span class="src-name">${esc(s.label)}</span><span class="src-track" aria-hidden="true"><i style="width:${width}%"></i></span><span class="src-num">${esc(fmtBig(tokens))} · ${esc(String(share))}%</span></div>`;
    })
    .join('');
  const top =
    project && typeof project.name === 'string' && Number.isFinite(project.tokens)
      ? `<p class="fine">Largest Claude project: ${esc(shortProject(project.name))}, ${esc(fmtBig(project.tokens))} new tokens, ${esc(String(Number.isFinite(project.share) ? project.share : 0))}% of this period.</p>`
      : '';
  return card(
    'New tokens used by Claude',
    'Measured',
    `<p class="sub">What Claude consumed in this period</p><p class="fine">New input, cache writes, and output. Cached reads are left out.</p>${rows}${top}<p class="fine">Counted from local transcripts. Codex and Grok have no figure for context not re-sent.</p>`,
    'use',
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function hiddenDays(model) {
  const rows = model.strip
    .map(
      (d) =>
        `<tr><td>${esc(d.label)}</td><td class="num">${esc(String(finite(d.tokens)))}</td><td class="num">${esc(String(finite(d.events)))}</td></tr>`,
    )
    .join('');
  return `<table class="day-table"><thead><tr><th>Date</th><th>Context not sent again</th><th>Guard events</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Windows the Ghostty footer already shows from these same forecast rows. A fourth `true` shows the row only when it has a reading. */
const LIMIT_ROWS = [
  ['claude', '5h', 'Claude · 5h'],
  ['claude', '7d', 'Claude · week'],
  ['codex', '5h', 'Codex · 5h', true],
  ['codex', '7d', 'Codex · week'],
  ['grok', '5h', 'Grok · 5h', true],
  ['grok', '7d', 'Grok · week'],
];

/**
 * The quota windows to draw, each with its forecast row when there is one.
 * @template {{src?:string, win?:string, pct?:number}} R
 * @param {R[]} list
 * @param {boolean} grokCap whether the Grok week is spend against a local dollar cap; Grok 5h always is
 */
function limitRows(list, grokCap) {
  return LIMIT_ROWS.flatMap(([src, win, label, optional]) => {
    const row = list.find((r) => r?.src === src && r?.win === win);
    if (optional && !Number.isFinite(row?.pct)) return [];
    const cap = src === 'grok' && (win === '5h' || grokCap);
    return [{ src, win, label: String(label), row, cap }];
  });
}

/** @param {number} ms */
function clockShort(ms) {
  const d = new Date(ms);
  const day = d.toLocaleDateString('en', { weekday: 'short' });
  const hm = d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} ${hm}`;
}

/** A past moment with its date, such as "Jun 14, 11:00". @param {number} ms */
function dateClock(ms) {
  const d = new Date(ms);
  const day = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const hm = d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day}, ${hm}`;
}

/**
 * @param {{src?:string, win?:string, pct?:number, reset?:number, verdict?:string, wall?:number|null, today?:{budget:number, used:number}|null}|undefined} row
 * @param {string} label
 * @param {boolean} cap Grok percent is spend against a local dollar cap, not the weekly plan reading
 * @param {string} missing
 */
function quotaRow(row, label, cap, missing) {
  const name = `<span class="quota-name">${esc(label)}</span>`;
  if (!row || !Number.isFinite(row.pct)) {
    const why = missing || 'No current reading';
    return `<div class="quota-row is-empty">${name}<span class="quota-miss">${esc(why)}</span></div>`;
  }
  const used = Math.round(Math.max(0, Math.min(100, row.pct)));
  const left = Math.max(0, 100 - used);
  const reset = Number.isFinite(row.reset) ? `resets ${clockShort(row.reset)}` : 'reset unavailable';
  let note = `${reset} · on pace`;
  if (row.verdict === 'RESET') note = Number.isFinite(row.reset) ? `resets ${clockShort(row.reset)} · window reset` : 'window reset';
  else if (row.verdict === 'HIT') note = `limit reached · ${reset}`;
  else if (row.verdict === 'NEAR') note = `near limit · ${reset}`;
  else if (row.verdict === 'AT_RISK' && Number.isFinite(row.wall)) note = `AT RISK · out ${clockShort(/** @type {number} */ (row.wall))} · ${reset}`;
  else if (row.verdict === 'AT_RISK') note = `AT RISK · ${reset}`;
  if (cap && row.verdict !== 'RESET') note = `${note} · local spending budget`;
  if (row.today && Number.isFinite(row.today.budget) && row.today.budget > 0 && Number.isFinite(row.today.used) && row.today.used >= 0) {
    note += ` · today ${Math.round((100 * row.today.used) / row.today.budget)}% of daily pace`;
  }
  return `<div class="quota-row">${name}<span class="meter" aria-hidden="true"><i style="width:${used}%"></i></span><span class="pct">${used}% used</span><span class="quota-left">${left}% left</span><span class="quota-note">${esc(note)}</span></div>`;
}

/**
 * Claude extra spend against the local cap. A missing reading stays on the row so the place is visible.
 * @param {ReturnType<typeof parseExtraUsage>} extra
 */
function extraRow(extra) {
  const name = '<span class="quota-name">Claude · extra</span>';
  if (!extra || !(extra.limit > 0)) {
    return `<div class="quota-row is-empty">${name}<span class="quota-miss">Extra usage unavailable</span></div>`;
  }
  const shown = Math.round((100 * extra.used) / extra.limit);
  const meter = Math.max(0, Math.min(100, shown));
  const leftPct = Math.max(0, 100 - shown);
  const leftAmt = Math.max(0, extra.limit - extra.used);
  const when = Number.isFinite(extra.at) ? `checked ${clockShort(extra.at)}` : 'checked time unavailable';
  const note = `${money(extra.used, extra.currency)} used / ${money(leftAmt, extra.currency)} left · spending cap · ${when}${extra.stale ? ' · stale' : ''}`;
  return `<div class="quota-row quota-extra">${name}<span class="meter" aria-hidden="true"><i style="width:${meter}%"></i></span><span class="pct">${shown}% used</span><span class="quota-left">${leftPct}% left</span><span class="quota-note">${esc(note)}</span></div>`;
}

/**
 * Claude's 5-hour window, Claude extra spend, then the weekly window for Claude, Codex and Grok.
 * Codex and Grok 5-hour windows appear only when they have a reading.
 * A missing reading stays blank. Extra usage is spend against the cap, not a saved-token total.
 * @param {{src?:string, win?:string, pct?:number, reset?:number, verdict?:string, wall?:number|null, today?:{budget:number, used:number}|null}[]} rows
 * @param {{grokCap?:boolean, grokNote?:string, extra?: ReturnType<typeof parseExtraUsage>}} [opt]
 */
export function limitsHtml(rows, { grokCap = false, grokNote = '', extra = null } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const head =
    '<div class="quota-h"><span>Quota window</span><span class="quota-consumed">Consumed</span><span>Remaining</span><span>Reset / runway</span></div>';
  const lines = limitRows(list, grokCap).map(({ src, win, label, row, cap }) => {
    const missing = src === 'grok' && win === '7d' ? grokNote : '';
    return quotaRow(row, label, cap, missing);
  });
  lines.splice(2, 0, extraRow(extra));
  return `<section class="quota" id="windows">${head}${lines.join('')}</section>`;
}

const TOOL_NAME = { claude: 'Claude', codex: 'Codex', grok: 'Grok' };

/**
 * The window that runs out first, then the limits reached in this period and how early the forecast called them.
 * @param {string|null|undefined} binding
 * @param {{src?:string, win?:string, at?:number, warnedAt?:number|null, unseen?:boolean}[]} [hits]
 */
export function bindHtml(binding, hits = []) {
  const line = binding || 'No window is on pace to run out.';
  const list = Array.isArray(hits) ? hits : [];
  const at = (/** @type {{at?:number}|undefined} */ h) => (Number.isFinite(h?.at) ? /** @type {number} */ (h?.at) : -Infinity);
  const shown = [...list].sort((a, b) => (at(a) === at(b) ? 0 : at(b) > at(a) ? 1 : -1)).slice(0, 4);
  const items = shown
    .map((h) => {
      if (!h) return '';
      const who = `${TOOL_NAME[/** @type {'claude'} */ (h.src)] ?? h.src ?? 'window'} ${h.win === '7d' ? 'week' : (h.win ?? '')}`;
      const when = Number.isFinite(h.at) ? dateClock(/** @type {number} */ (h.at)) : 'an unknown time';
      const warned = Number.isFinite(h.warnedAt) ? h.warnedAt : null;
      const minutes = Number.isFinite(h.at) && warned != null ? Math.round(/** @type {number} */ (h.at - warned) / 60_000) : null;
      const lead = h.unseen
        ? 'already at 100% in the first reading'
        : minutes == null || minutes < 0
          ? 'no advance warning'
          : `warned ${minutes} min ahead`;
      return `<li>${esc(`${who} hit ${when}, ${lead}`)}</li>`;
    })
    .join('');
  const rest = list.length > shown.length ? `<li>${esc(String(list.length - shown.length))} more</li>` : '';
  const body = items || '<li>No window reached its limit in this period.</li>';
  return `<section class="bind" id="forecast-lead"><p class="bind-line">${esc(line)}</p><ul>${body}${rest}</ul></section>`;
}

/**
 * A titled group, so each part of the page says what it is before the numbers.
 * @param {string} title
 * @param {string} mark
 * @param {string} lead
 * @param {string} body
 * @param {string} [id]
 */
function block(title, mark, lead, body, id = '') {
  const badge = mark ? `<span class="mark">${esc(mark)}</span>` : '';
  const text = lead ? `<p class="block-lead">${esc(lead)}</p>` : '';
  return `<section class="block"${id ? ` id="${id}"` : ''}><header class="block-h"><h2>${esc(title)}</h2>${badge}</header>${text}${body}</section>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function legacyNote(model) {
  if (!model.legacy) return '';
  const n = model.legacy;
  return `<p class="legacy fine">${n} session record${n === 1 ? '' : 's'} ${n === 1 ? 'has' : 'have'} no per-call timestamps, so they are left out of the daily strip and included in the all-time total.</p>`;
}

/**
 * @param {ReturnType<typeof overviewModel>} model
 * @param {{rows?: {src?:string, win?:string, pct?:number, reset?:number, verdict?:string, wall?:number|null, today?:{budget:number, used:number}|null}[], grokCap?:boolean, grokNote?:string, extra?: ReturnType<typeof parseExtraUsage>, binding?:string|null, hits?:{src?:string, win?:string, at?:number, warnedAt?:number|null, unseen?:boolean}[], sources?:{label:string, tokens:number, share:number}[], project?:{name:string, tokens:number, share:number}|null, guard?:{hit?:number, under?:number, open?:number}}} [windows]
 */
/** Last `n` local days, for the menu-bar chart and its totals. @param {{tokens:number, start:number}[]} strip @param {number} n */
function recentDays(strip, n) {
  return strip.slice(-n);
}

/** @param {{tokens:number, start:number}[]} strip */
function miniChart(strip) {
  const days = recentDays(strip, 30);
  if (days.length < 2) return '';
  const nums = days.map((d) => finite(d.tokens));
  const max = Math.max(1, ...nums);
  const w = 360;
  const h = 84;
  const pad = 8;
  const step = (w - pad * 2) / Math.max(1, nums.length - 1);
  const yOf = (/** @type {number} */ v) => h - pad - (v / max) * (h - pad * 2);
  const line = nums.map((v, i) => `${i ? 'L' : 'M'}${(pad + i * step).toFixed(1)},${yOf(v).toFixed(1)}`).join('');
  const lastX = (pad + (nums.length - 1) * step).toFixed(1);
  return `<svg class="trend" viewBox="0 0 ${w} ${h}" role="img" aria-label="Last 30 days"><path d="${line} L${lastX},${h - pad} L${pad},${h - pad} Z" fill="#adf26b" opacity="0.2"/><path d="${line}" fill="none" stroke="#adf26b" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

/** @param {{tokens:number, start:number}[]} strip @param {number} n */
function spanOf(strip, n) {
  const days = recentDays(strip, n);
  if (!days.length) return '';
  return daySpan(days[0].start, days[days.length - 1].start);
}

/**
 * @param {{src?:string, win?:string, pct?:number, verdict?:string}|undefined} row
 * @param {string} label
 * @param {boolean} cap
 * @param {string} missing
 */
function menuQuota(row, label, cap, missing) {
  if (!row || !Number.isFinite(row.pct))
    return `<div class="q"><span class="qn">${esc(label)}</span><span class="qm">${esc(missing || 'No reading')}</span></div>`;
  const used = Math.round(Math.max(0, Math.min(100, row.pct)));
  let note = `${used}%`;
  if (row.verdict === 'AT_RISK') note = 'At risk';
  else if (row.verdict === 'HIT') note = 'Limit reached';
  else if (row.verdict === 'NEAR') note = 'Near limit';
  else if (row.verdict === 'RESET') note = 'Reset';
  if (cap && row.verdict !== 'RESET') note = `${note} · budget`;
  return `<div class="q"><span class="qn">${esc(label)}</span><span class="meter" aria-hidden="true"><i style="width:${used}%"></i></span><span class="qp">${esc(note)}</span></div>`;
}

/**
 * The menu-bar dropdown. The full page is a separate file this links to.
 * @param {ReturnType<typeof overviewModel>|null|undefined} model
 * @param {{rows?: {src?:string, win?:string, pct?:number, verdict?:string}[], grokCap?:boolean, grokNote?:string, extra?: ReturnType<typeof parseExtraUsage>, binding?:string|null, sources?: {label:string, tokens:number, share:number}[]}} [windows]
 * @param {{dashboardHref?:string}} [opt]
 */
export const MENU_SPANS = ['today', 'week', 'month', 'year'];

/** The four period radios of the menu summary, with one checked. An unknown name opens on Today. @param {string} [span] */
function spanInputs(span) {
  const pick = MENU_SPANS.includes(String(span)) ? span : 'today';
  return MENU_SPANS.map((s) => `<input class="pick" type="radio" name="span" id="span-${s}"${s === pick ? ' checked' : ''}>`).join('');
}

export function menuDocument(model, windows = {}, { dashboardHref = 'dashboard.html', span = 'today' } = {}) {
  const href = esc(dashboardHref);
  const open = `<a class="open" href="${href}">Open dashboard</a>`;
  if (!model?.hasReadings)
    return menuPage(
      `<div class="menu-scroll"><p class="brand"><span class="logo" aria-hidden="true">L</span>limitcast</p><p class="lead">No readings yet.</p></div>${open}`,
    );
  const strip = Array.isArray(model.strip) ? model.strip : [];
  const pace = model.pace ?? { month: null, prior: null, ytd: null, asOf: null };
  const asOf = Number.isFinite(pace.asOf) ? pace.asOf : null;
  const today = strip.at(-1);
  const todayValue = today ? fmtBig(finite(today.tokens)) : 'unavailable';
  const todayWhen = today ? labelDate(today.label) : '';
  const weekSum = recentDays(strip, 7).reduce((a, d) => a + finite(d.tokens), 0);
  const monthValue = pace.month ? fmtBig(pace.month.tokens) : 'unavailable';
  const monthWhen = !pace.month
    ? 'Needs a full month of watching'
    : pace.month.partial
      ? `Since ${spokenDate(pace.month.from)}`
      : asOf == null
        ? ''
        : daySpan(pace.month.from, asOf);
  const yearValue = pace.ytd ? fmtBig(pace.ytd.tokens) : 'unavailable';
  const yearWhen = !pace.ytd
    ? 'Needs watching this year'
    : pace.ytd.partial
      ? `Since ${spokenDate(pace.ytd.from)}`
      : asOf == null
        ? ''
        : `January 1 – ${monthName(asOf)} ${new Date(asOf).getDate()}`;
  const hero = (kicker, value, when, note = '') =>
    `<p class="kicker">${esc(kicker)}</p><p class="hero">${esc(value)}</p>${when ? `<p class="when">${esc(when)}</p>` : ''}${note ? `<p class="delta">${esc(note)}</p>` : ''}`;
  const rows = Array.isArray(windows.rows) ? windows.rows : [];
  const hot = rows.some((r) => r && (r.verdict === 'AT_RISK' || r.verdict === 'HIT' || r.verdict === 'NEAR'));
  const quotas = limitRows(rows, Boolean(windows.grokCap))
    .map(({ src, win, label, row, cap }) => {
      const missing = src === 'grok' && win === '7d' ? windows.grokNote || '' : '';
      return menuQuota(row, label.replace(' · ', ' '), cap, missing);
    })
    .join('');
  const extra = windows.extra;
  const extraLine =
    extra && extra.limit > 0
      ? `<div class="q"><span class="qn">Claude extra</span><span class="meter" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, Math.round((100 * extra.used) / extra.limit)))}%"></i></span><span class="qp">${esc(`${Math.round((100 * extra.used) / extra.limit)}%`)}</span></div>`
      : '<div class="q"><span class="qn">Claude extra</span><span class="qm">No reading</span></div>';
  const sources = (Array.isArray(windows.sources) ? windows.sources : []).filter((s) => s && finite(s.tokens) > 0).slice(0, 4);
  const max = Math.max(0, ...sources.map((s) => finite(s.tokens)));
  const bars = sources
    .map((s) => {
      const width = max > 0 ? Math.max(2, Math.round((100 * finite(s.tokens)) / max)) : 0;
      return `<div class="src"><span>${esc(s.label)}</span><span class="meter" aria-hidden="true"><i style="width:${width}%"></i></span><span>${esc(fmtBig(finite(s.tokens)))}</span></div>`;
    })
    .join('');
  const days = finite(model.days, 7) || 7;
  const period = days === 1 ? 'last day' : `last ${days} days`;
  const activity = bars
    ? `<h2>${esc(`Claude new tokens · ${period}`)}</h2>${bars}<p class="fine">Counted from local Claude transcripts. Cached reads are left out.</p>`
    : '';
  return menuPage(
    `<div class="menu-scroll"><p class="brand"><span class="logo" aria-hidden="true">L</span>limitcast</p><p class="lead">Claude context that later calls did not send again.</p><p class="banner${hot ? ' hot' : ''}">${esc(windows.binding || 'No window is on pace to run out.')}</p>${spanInputs(span)}<div class="picks"><label for="span-today">Today</label><label for="span-week">7 days</label><label for="span-month">Month</label><label for="span-year">Year</label></div><section class="span today">${hero('Today', todayValue, todayWhen)}</section><section class="span week">${hero('Last 7 days', fmtBig(weekSum), spanOf(strip, 7))}</section><section class="span month">${hero(pace.month ? monthName(pace.month.from) : 'This month', monthValue, monthWhen, paceSentence(pace))}</section><section class="span year">${hero(pace.ytd ? String(new Date(pace.ytd.from).getFullYear()) : asOf == null ? 'This year' : String(new Date(asOf).getFullYear()), yearValue, yearWhen)}</section>${miniChart(strip)}<p class="fine">Estimate for Claude only, from characters / 4. This is not a causal measurement.</p><h2>Limits</h2>${quotas}${extraLine}${activity}</div>${open}`,
  );
}

export function overviewHtml(model, windows = {}) {
  const empty = '<p class="empty">No readings yet. Install the status line and run <code>limitcast doctor</code>.</p>';
  if (!model?.hasReadings) {
    return ['overview', 'windows', 'context', 'forecast', 'guard', 'use']
      .map((name) => `<section class="pane pane-${name}"${name === 'overview' ? ' id="overview"' : ''}>${empty}</section>`)
      .join('');
  }
  const view = { ...model, strip: Array.isArray(model.strip) ? model.strip : [] };
  const { strip } = view;
  const windowLabel = view.days === 1 ? '1 day' : `${finite(view.days, 7) || 7} days`;
  const from = Number.isFinite(view.insight?.since) ? localISO(view.insight.since) : '';
  const today = labelDate(strip.at(-1)?.label ?? '');
  const run = activeRun(strip);
  const runLabel = run > 0 ? `<span class="run">${run} active day${run === 1 ? '' : 's'} in a row</span>` : '';
  const opt = windows && typeof windows === 'object' ? windows : {};
  const limits = limitsHtml(opt.rows ?? [], {
    grokCap: opt.grokCap,
    grokNote: opt.grokNote,
    extra: opt.extra ?? null,
  });
  const bound = bindHtml(opt.binding, opt.hits);
  const range = from ? `<span class="range-from">Since ${esc(labelDate(from))}</span>` : '';
  const context = contextCard(view);
  const period = periodCard(view);
  const ring = ringCard(view);
  const start = startCard(view);
  const forecast = forecastCard(view);
  const pace = paceCard(view);
  const heat = `<article class="card heat-card">${heatmap(strip)}${legacyNote(view)}</article>`;
  const chart = `<article class="card chart-card"><header class="card-h"><h2>Last 26 weeks</h2></header>${areaChart(strip)}</article>`;
  const guard = guardCard(view, opt.guard);
  const use = useCard(view, opt.sources, opt.project);
  const claudeBars = Array.isArray(opt.sources) && opt.sources.length > 0;
  const useLead = claudeBars
    ? 'Guard actions are counts. The bars are tokens Claude used.'
    : 'Guard actions are counts. The bars are tokens the tools used.';
  const copy = (/** @type {string} */ html) => html.replace(/ id="[^"]+"/g, '');
  const head = (/** @type {string} */ title, /** @type {string} */ extra = '') =>
    `<header class="top"><div class="top-title"><h1>${esc(title)}</h1><p class="when">${esc(today)}</p></div><div class="top-side"><a class="to-menu" href="menu.html">Menu</a><span class="rangebar"><span class="pill">${esc(windowLabel)}</span>${range}</span>${extra}</div></header>`;
  const weekTitle = view.days === 1 ? 'Last day' : `Last ${windowLabel}`;
  const monthLead = 'Claude starting context that later calls in the same session did not send again.';
  const weekLead = 'Separate from the month and the year above.';
  const otherLead = 'Starting size, window share, and warnings. None of these is the month total.';
  const dayLead = 'Each square and each point is one local day.';
  const days = `<div class="split">${heat}${chart}</div>`;
  return [
    `<section class="pane pane-overview" id="overview">${head('Overview', runLabel)}${block('Usage limits', '', '', `${limits}${bound}`)}${block('Context not sent again', 'Estimated', monthLead, pace, 'pace')}${block(weekTitle, '', weekLead, period)}${block('Other readings', '', otherLead, `<div class="metric-row rest">${start}${ring}${forecast}</div>`)}${block('Day by day', '', dayLead, days)}${block('Guard and tokens used', '', useLead, `<div class="grid two">${guard}${use}</div>`)}${hiddenDays(view)}</section>`,
    `<section class="pane pane-windows">${head('Limits')}<p class="legend"><span class="tag">Used</span> plan windows and extra spend.</p>${copy(limits)}</section>`,
    `<section class="pane pane-context">${head('Context')}<p class="legend"><span class="tag tag-est">Estimated</span> Claude context that later calls did not send again. This is not a causal measurement.</p>${block('Context not sent again', 'Estimated', monthLead, copy(pace))}${block('All sessions', '', 'Every watched session, not only this year.', `<div class="metric-row metric-pair">${context}${copy(period)}</div>`)}${block('Day by day', '', dayLead, copy(days))}</section>`,
    `<section class="pane pane-forecast">${head('Forecast')}${block('Warnings before a limit', '', 'How often a warning came before the limit, from saved readings.', `${copy(bound)}${copy(forecast)}`)}</section>`,
    `<section class="pane pane-guard">${head('Guard')}${block('Guard actions', '', 'Counts only. These are not tokens.', copy(guard))}</section>`,
    `<section class="pane pane-use">${head('New tokens')}${block(claudeBars ? 'Tokens Claude used' : 'Tokens the tools used', '', 'Separate from context that was not sent again.', copy(use))}</section>`,
  ].join('');
}

/** Panes with the install sentence, when the overview cannot be drawn and there is no previous page. @param {number} [days] */
export function emptyOverview(days = 7) {
  return overviewHtml({ hasReadings: false, days, strip: [], legacy: 0, totals: {}, start: null, insight: {} });
}
