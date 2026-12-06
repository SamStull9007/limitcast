// @ts-check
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

/** First local midnight of the 84-day strip that ends today. @param {number} now */
export function stripStart(now) {
  return addLocalDays(localDayStart(now), -83);
}

const esc = (/** @type {string} */ s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const KINDS = new Set(['hold', 'budget', 'today', 'switch', 'default', 'cold']);
const ACTION_ROWS = [
  ['hold', 'Forecast holds'],
  ['budget', 'Subagent-budget holds'],
  ['today', 'Daily-share holds'],
  ['switch', 'Tight-window model changes'],
  ['default', 'Per-type model choices'],
  ['cold', 'Cold-cache holds'],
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
  for (const b of blocks) {
    if (b.shadow || b.t < start || b.t >= end || !KINDS.has(b.kind ?? 'hold')) continue;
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
function oneDay(value, blocks, start, end) {
  return {
    start,
    label: localISO(start),
    tokens: valuePeriod(value, start, end).tokens,
    events: appliedEvents(blocks, start, end),
  };
}

/**
 * @param {{now:number, days:number, value:import('./value.mjs').Value, totals:ReturnType<import('./value.mjs').valueTotals>, start:{first:number, last:number}|null, insight:ReturnType<import('./insights.mjs').periodInsights>, stripBlocks:import('./results.mjs').Block[], hasReadings:boolean}} r
 */
export function overviewModel({ now, days, value, totals, start, insight, stripBlocks, hasReadings }) {
  if (!hasReadings) return { hasReadings: false, days, strip: [], legacy: 0, totals, start, insight };
  const today = localDayStart(now);
  const first = stripStart(now);
  /** @type {{start:number, label:string, tokens:number, events:number}[]} */
  const strip = [];
  for (let i = 0; i < 83; i++) strip.push(oneDay(value, stripBlocks, addLocalDays(first, i), addLocalDays(first, i + 1)));
  strip.push(oneDay(value, stripBlocks, today, now));
  const legacy = Object.values(value.sessions).filter((s) => !Array.isArray(s.calls)).length;
  return { hasReadings: true, days, strip, legacy, totals, start, insight };
}

/** @param {string} title @param {string} mark @param {string} body */
const card = (title, mark, body) => `<article class="card"><h2>${esc(title)} <span class="mark">${esc(mark)}</span></h2>${body}</article>`;

/** @param {NonNullable<ReturnType<typeof overviewModel>['strip']>} strip */
function stripSvg(strip) {
  const maxTok = Math.max(0, ...strip.map((d) => d.tokens));
  const maxEvt = Math.max(0, ...strip.map((d) => d.events));
  const w = strip.length * 8;
  const h = 72;
  const parts = [
    `<svg class="strip" viewBox="0 0 ${w} ${h}" role="img" aria-label="Estimated context tokens not re-sent, and applied protection events, for 84 local days">`,
    `<line x1="0" y1="${h - 8}" x2="${w}" y2="${h - 8}" stroke="currentColor" stroke-opacity="0.25"/>`,
  ];
  strip.forEach((d, i) => {
    const x = i * 8 + 1;
    if (d.tokens > 0 && maxTok > 0) {
      const bh = Math.max(2, Math.round((d.tokens / maxTok) * 48));
      parts.push(`<rect class="bar" x="${x}" y="${h - 8 - bh}" width="5" height="${bh}"><title>${esc(d.label)} estimated ${d.tokens}</title></rect>`);
    }
    if (d.events > 0 && maxEvt > 0) {
      const eh = Math.max(2, Math.round((d.events / maxEvt) * 12));
      parts.push(`<rect class="evt" x="${x}" y="${h - 8 - eh}" width="5" height="${eh}"><title>${esc(d.label)} ${d.events} applied</title></rect>`);
    }
  });
  parts.push('</svg>');
  return parts.join('');
}

/** @param {ReturnType<typeof overviewModel>} model */
function contextCard(model) {
  const { totals, start, insight, days } = model;
  if (!start && !(totals.tokens > 0))
    return card('Context not re-sent', 'Estimated', '<p>Run <code>limitcast trim</code> once to record your starting context.</p>');
  const bits = [];
  if (totals.tokens > 0) {
    const rest = totals.sessions - totals.contributed;
    const who = `${totals.contributed} of ${totals.sessions} sessions started below that first snapshot${rest > 0 ? `; the other ${rest} were the same size or larger` : ''}.`;
    bits.push(`<p class="stat">${esc(fmtBig(totals.tokens))}</p>`);
    bits.push(
      `<p>${esc(who)} Estimated from characters / 4. Most would have been cached input. Project or manual configuration changes can also change this baseline. This is not a causal measurement.</p>`,
    );
    if (totals.windowPct !== null && totals.calib?.fresh && totals.calib.read) {
      const pct = totals.windowPct < 1 ? totals.windowPct.toFixed(2) : totals.windowPct.toFixed(1);
      bits.push(
        `<p>Against your limit: about ${esc(pct)}% of a 5-hour window. From your own readings, 1% of it is about ${esc(fmtBig(Math.round(1e6 / totals.calib.fresh)))} new tokens or ${esc(fmtBig(Math.round(1e6 / totals.calib.read)))} cached ones, so cached context is cheap.</p>`,
      );
    }
  } else {
    bits.push('<p>Starting context is no smaller than when limitcast first measured it. Run <code>limitcast trim</code> to see what to cut.</p>');
  }
  if (!start) bits.push('<p>Run <code>limitcast trim</code> once to record the controllable starting context.</p>');
  const period = `This period (${days === 1 ? '1 day' : `${days} days`}): estimated ${fmtBig(insight.context.tokens)} context tokens not re-sent across ${insight.context.calls} calls.`;
  bits.push(`<p>${esc(period)}</p>`);
  bits.push(
    insight.previousContext === null
      ? '<p>Previous-period comparison: unavailable until two complete periods have been observed.</p>'
      : `<p>Previous equal period: estimated ${esc(fmtBig(insight.previousContext))} context tokens not re-sent.</p>`,
  );
  return card('Context not re-sent', 'Estimated', bits.join(''));
}

/** @param {ReturnType<typeof overviewModel>} model */
function startCard(model) {
  const { start } = model;
  if (!start) return card('Starting context you control', 'Measured', '<p>Run <code>limitcast trim</code> once to record your starting context.</p>');
  const from = Math.round(start.first / 4);
  const to = Math.round(start.last / 4);
  const delta = to - from;
  const change = delta === 0 ? 'no change' : `${delta > 0 ? '+' : '-'}${fmtBig(Math.abs(delta))}`;
  return card(
    'Starting context you control',
    'Measured',
    `<p class="stat">${esc(`~${fmtBig(from)} to ~${fmtBig(to)}`)}</p><p>The part of your starting context you control went from ~${esc(fmtBig(from))} to ~${esc(fmtBig(to))} tokens (${esc(change)}). This series can rise while the estimate stays positive.</p>`,
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function forecastCard(model) {
  const { totals } = model;
  if (!totals.hits) return card('Forecast before the limit', 'Measured', '<p>No limit has been reached.</p>');
  const leads = totals.leads ?? [];
  const avg = leads.length ? leads.reduce((a, b) => a + b, 0) / leads.length : null;
  const ahead = avg === null ? '' : `, on average ${fmtMin(avg)} ahead`;
  return card(
    'Forecast before the limit',
    'Measured',
    `<p class="stat">${esc(`${leads.length} of ${totals.watched}`)}</p><p>Forecast risk before ${esc(String(leads.length))} of the ${esc(String(totals.watched))} limits it watched you approach${esc(ahead)}. ${esc(String(totals.hits))} limits reached in all. Replayed from recorded readings, not proof a notification was delivered.</p>`,
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function guardCard(model) {
  const { insight, days } = model;
  const rows = ACTION_ROWS.map(([kind, label]) => {
    const cell = insight.actions[kind] ?? { actual: 0, preview: 0 };
    return `<tr><td>${esc(label)}</td><td class="num">${esc(String(cell.actual))}</td><td class="num">${esc(String(cell.preview))}</td></tr>`;
  }).join('');
  const window = days === 1 ? 'the last 1 day' : `the last ${days} days`;
  return card(
    'What the guard did',
    'Counted only',
    `<p>Applied and historical preview during ${esc(window)}.</p><div class="table"><table><thead><tr><th>Protection event</th><th class="num">Applied</th><th class="num">Historical preview</th></tr></thead><tbody>${rows}</tbody></table></div><p>Holds and warnings are not measured saved tokens or proven prevented interruptions.</p>`,
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function useCard(model) {
  const rows = model.insight.providers
    .map(
      (p) =>
        `<tr><td>${esc(p.src)}</td><td class="num">${esc(fmtBig(p.fresh))}</td><td class="num">${esc(fmtBig(p.read))}</td><td class="num">${esc(fmtBig(p.output))}</td><td class="num">${esc(String(p.activeDays))}</td></tr>`,
    )
    .join('');
  return card(
    'Recorded use',
    'Measured',
    `<p>Recorded consumption, not an effect of limitcast. No recorded activity does not prove a tool was unused.</p><div class="table"><table><thead><tr><th>Tool</th><th class="num">New input + cache writes</th><th class="num">Cached reads</th><th class="num">Output</th><th class="num">Active days</th></tr></thead><tbody>${rows}</tbody></table></div><p>Run <code>limitcast report --why</code> to find where new Claude tokens went.</p>`,
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function stripSection(model) {
  const rows = model.strip
    .map((d) => `<tr><td>${esc(d.label)}</td><td class="num">${esc(String(d.tokens))}</td><td class="num">${esc(String(d.events))}</td></tr>`)
    .join('');
  const legacy =
    model.legacy > 0
      ? `<p class="legacy">${model.legacy} session record${model.legacy === 1 ? '' : 's'} ${model.legacy === 1 ? 'has' : 'have'} no per-call timestamps, so they are left out of the daily strip and included in the all-time total.</p>`
      : '';
  return `<section class="strip-wrap"><h2>Last 12 weeks</h2>${stripSvg(model.strip)}<p>Bar height is estimated context tokens not re-sent that local day. The thin mark is the count of applied protection events. A day with neither is left empty.</p>${legacy}<table class="day-table"><thead><tr><th>Date</th><th>Estimated tokens</th><th>Applied events</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
export function overviewHtml(model) {
  if (!model.hasReadings) return '<p class="empty">No readings yet. Install the status line and run <code>limitcast doctor</code>.</p>';
  return `<section class="overview"><h1>What Limitcast measured</h1><div class="cards">${contextCard(model)}${startCard(model)}${forecastCard(model)}${guardCard(model)}${useCard(model)}</div>${stripSection(model)}</section>`;
}
