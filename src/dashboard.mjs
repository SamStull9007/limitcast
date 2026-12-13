// @ts-check
import { homedir } from 'node:os';
import { join } from 'node:path';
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

const HEAT_WEEKS = 26;

/** Monday of the week 25 weeks before the week that contains `now`. @param {number} now */
export function stripStart(now) {
  const today = localDayStart(now);
  const sinceMonday = (new Date(today).getDay() + 6) % 7;
  return addLocalDays(addLocalDays(today, -sinceMonday), -(HEAT_WEEKS - 1) * 7);
}

const esc = (/** @type {string} */ s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const EXTRA_STALE_MS = 30 * 60 * 1000;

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
  if (used < 0 || limit < 0) return null;
  return { used, limit, currency, at, stale: now - at >= EXTRA_STALE_MS };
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
  for (let t = first; t < today; t = addLocalDays(t, 1)) strip.push(oneDay(value, stripBlocks, t, addLocalDays(t, 1)));
  strip.push(oneDay(value, stripBlocks, today, now));
  const legacy = Object.values(value.sessions).filter((s) => !Array.isArray(s.calls)).length;
  return { hasReadings: true, days, strip, legacy, totals, start, insight };
}

/** @param {string} title @param {string} mark @param {string} body @param {string} [id] */
const card = (title, mark, body, id = '') =>
  `<article class="card"${id ? ` id="${id}"` : ''}><header class="card-h"><h2>${esc(title)}</h2><span class="mark">${esc(mark)}</span></header>${body}</article>`;

/** @param {number} pct 0-100 */
function ring(pct) {
  const p = Math.max(0, Math.min(100, pct));
  const r = 46;
  const c = 2 * Math.PI * r;
  const dash = (p / 100) * c;
  return `<svg class="ring" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${r}" fill="none" stroke="#30363d" stroke-width="11"/><circle cx="60" cy="60" r="${r}" fill="none" stroke="#adf26b" stroke-width="11" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/></svg>`;
}

/** @param {number[]} points */
function spark(points) {
  if (points.length < 2) return '';
  const max = Math.max(1, ...points);
  const w = 240;
  const h = 40;
  const step = (w - 6) / (points.length - 1);
  const line = points
    .map((v, i) => {
      const x = 3 + i * step;
      const y = h - 6 - (v / max) * (h - 12);
      return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join('');
  const lastX = (3 + (points.length - 1) * step).toFixed(1);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${line} L${lastX},${h} L3,${h} Z" fill="#adf26b" opacity="0.2"/><path d="${line}" fill="none" stroke="#adf26b" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

/** @param {{tokens:number, events:number}[]} strip */
function activeRun(strip) {
  let n = 0;
  for (let i = strip.length - 1; i >= 0; i--) {
    if (strip[i].tokens > 0 || strip[i].events > 0) n++;
    else break;
  }
  return n;
}

/** @param {NonNullable<ReturnType<typeof overviewModel>['strip']>} strip */
function heatmap(strip) {
  const max = Math.max(0, ...strip.map((d) => d.tokens));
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
      const ratio = max > 0 ? d.tokens / max : 0;
      const lv = d.tokens > 0 ? (ratio > 0.75 ? 4 : ratio > 0.5 ? 3 : ratio > 0.25 ? 2 : 1) : d.events > 0 ? 1 : 0;
      const hot = d.tokens > 0 ? ' bar' : '';
      return `<i class="sq lv${lv}${hot}" title="${esc(`${d.label}: estimated ${fmtBig(d.tokens)}`)}"></i>`;
    })
    .join('');
  const active = strip.filter((d) => d.tokens > 0 || d.events > 0).length;
  return `<div class="heat"><div class="heat-top"><h2>Daily activity</h2><p class="heat-count"><strong>${active}</strong> active days</p></div><div class="heat-scroll"><div class="heat-plot"><div class="heat-months">${months.join('')}</div><div class="heat-body"><div class="dows" aria-hidden="true"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div><div class="cells" role="img" aria-label="Estimated context tokens not re-sent, one square per local day">${cells}</div></div></div></div></div>`;
}

/** @param {NonNullable<ReturnType<typeof overviewModel>['strip']>} strip */
function areaChart(strip) {
  const peak = Math.max(0, ...strip.map((d) => d.tokens));
  const max = Math.max(1, peak);
  const w = 860;
  const h = 128;
  const pad = 14;
  const step = (w - pad * 2) / Math.max(1, strip.length - 1);
  const yOf = (/** @type {number} */ v) => h - pad - (v / max) * (h - pad * 2);
  const pts = strip.map((d, i) => [pad + i * step, yOf(d.tokens)]);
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
  return `<svg class="area" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily estimated context tokens not re-sent">${grid}<line x1="${pad}" y1="${yAvg}" x2="${w - pad}" y2="${yAvg}" stroke="#adf26b" stroke-opacity="0.45" stroke-dasharray="3 4"/><path d="${area}" fill="#adf26b" opacity="0.22"/><path d="${line}" fill="none" stroke="#adf26b" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5" fill="#adf26b"/>${label}</svg>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function contextCard(model) {
  const { totals, start, insight, strip } = model;
  if (!start && !(totals.tokens > 0))
    return card('Context not re-sent', 'Estimated', '<p>Run <code>limitcast trim</code> once to record your starting context.</p>', 'context');
  if (!(totals.tokens > 0)) {
    return card(
      'Context not re-sent',
      'Estimated',
      '<p>Starting context is no smaller than when limitcast first measured it. Run <code>limitcast trim</code> to see what to cut.</p>',
      'context',
    );
  }
  const calls = insight.context.calls;
  const sub = `estimated tokens not re-sent · ${calls} call${calls === 1 ? '' : 's'} · ${totals.sessions} session${totals.sessions === 1 ? '' : 's'}`;
  const yesterday = strip.length > 1 ? fmtBig(strip[strip.length - 2].tokens) : '0';
  const prev = insight.previousContext === null ? 'unavailable' : fmtBig(insight.previousContext);
  return `<article class="card metric" id="context"><header class="card-h"><h2>Context not re-sent</h2><span class="mark">Estimated</span></header><p class="stat">${esc(fmtBig(totals.tokens))}</p><p class="sub">${esc(sub)}</p><div class="cmp"><div><span>Yesterday</span><strong>${esc(yesterday)}</strong></div><div><span>Period</span><strong>${esc(fmtBig(insight.context.tokens))}</strong></div><div><span>Prior</span><strong>${esc(prev)}</strong></div></div><p class="fine">Estimated from characters / 4. This is not a causal measurement.</p>${start ? '' : '<p class="fine">Run <code>limitcast trim</code> once to record the controllable starting context.</p>'}</article>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function periodCard(model) {
  const { insight, days, strip } = model;
  const label = days === 1 ? '1 day' : `${days} days`;
  const prev =
    insight.previousContext === null
      ? '<p class="fine">Previous-period comparison: unavailable until two complete periods have been observed.</p>'
      : `<p class="fine">Previous equal period: estimated ${esc(fmtBig(insight.previousContext))} context tokens not re-sent.</p>`;
  return `<article class="card metric"><header class="card-h"><h2>Not re-sent this period</h2></header><p class="stat">${esc(fmtBig(insight.context.tokens))}</p><p class="sub">estimated tokens not re-sent · ${esc(label)} · ${esc(String(insight.context.calls))} calls</p>${spark(strip.slice(-days).map((d) => d.tokens))}${prev}</article>`;
}

/** @param {ReturnType<typeof overviewModel>} model */
function ringCard(model) {
  const { totals } = model;
  if (totals.windowPct !== null && totals.calib?.fresh && totals.calib.read) {
    const pct = totals.windowPct < 1 ? totals.windowPct.toFixed(2) : totals.windowPct.toFixed(1);
    const fresh = fmtBig(Math.round(1e6 / totals.calib.fresh));
    const read = fmtBig(Math.round(1e6 / totals.calib.read));
    return `<article class="card metric ring-card"><header class="card-h"><h2>Window share</h2></header><div class="ring-wrap">${ring(Number(pct))}<div class="ring-mid"><strong>${esc(pct)}%</strong></div></div><p class="sub">estimated share of one 5-hour window</p><p class="fine">1% is about ${esc(fresh)} new tokens or ${esc(read)} cached ones.</p></article>`;
  }
  const pct = totals.sessions ? Math.round((totals.contributed / totals.sessions) * 100) : 0;
  return `<article class="card metric ring-card"><header class="card-h"><h2>Sessions smaller</h2></header><div class="ring-wrap">${ring(pct)}<div class="ring-mid"><strong>${pct}%</strong></div></div><p class="fine">${esc(String(totals.contributed))} of ${esc(String(totals.sessions))} sessions started below the first snapshot.</p></article>`;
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
    `<p class="stat fit">${esc(`~${fmtBig(from)} to ~${fmtBig(to)}`)}</p><p class="sub">measured starting size</p><p class="fine">Controllable start, ${esc(change)}. This series can rise while the estimate stays positive.</p>`,
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function forecastCard(model) {
  const { totals } = model;
  if (!totals.hits) return card('Forecast before the limit', 'Measured', '<p>No limit has been reached.</p>', 'forecast');
  const leads = totals.leads ?? [];
  const avg = leads.length ? leads.reduce((a, b) => a + b, 0) / leads.length : null;
  const ahead = avg === null ? '' : `, on average ${fmtMin(avg)} ahead`;
  return card(
    'Forecast before the limit',
    'Measured',
    `<p class="stat">${esc(`${leads.length} of ${totals.watched}`)}</p><p class="fine">Forecast risk before ${esc(String(leads.length))} of ${esc(String(totals.watched))} limits${esc(ahead)}. ${esc(String(totals.hits))} reached. Replayed from recorded readings.</p>`,
    'forecast',
  );
}

/**
 * @param {ReturnType<typeof overviewModel>} model
 * @param {{hit?:number, under?:number, open?:number}} [guard]
 */
function guardCard(model, guard) {
  const fired = ACTION_ROWS.flatMap(([kind, label]) => {
    const n = model.insight.actions[kind]?.actual ?? 0;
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
    `<p>${esc(applied)}</p>${after ? `<p class="fine">${esc(after)}</p>` : ''}<p class="fine">Holds and warnings are not measured saved tokens or proven prevented interruptions.</p>`,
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
  /** @type {Map<string, number>} */
  const by = new Map();
  let all = 0;
  for (const u of usage) {
    if (u.src !== 'claude') continue;
    const n = (u.input || 0) + (u.cacheWrite || 0) + (u.output || 0);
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
  if (!sources.length) {
    const rows = model.insight.providers
      .map(
        (p) =>
          `<tr><td>${esc(p.src)}</td><td class="num">${esc(fmtBig(p.fresh))}</td><td class="num">${esc(fmtBig(p.read))}</td><td class="num">${esc(fmtBig(p.output))}</td><td class="num">${esc(String(p.activeDays))}</td></tr>`,
      )
      .join('');
    return card(
      'Recorded use',
      'Measured',
      `<p class="sub">tokens used</p><p>Recorded consumption, not an effect of limitcast. No recorded activity does not prove a tool was unused.</p><div class="table"><table><thead><tr><th>Tool</th><th class="num">New input + cache writes</th><th class="num">Cached reads</th><th class="num">Output</th><th class="num">Active days</th></tr></thead><tbody>${rows}</tbody></table></div>`,
      'use',
    );
  }
  const max = Math.max(...sources.map((s) => s.tokens));
  const rows = sources
    .map((s) => {
      const width = Math.max(2, Math.round((100 * s.tokens) / max));
      return `<div class="src-row"><span class="src-name">${esc(s.label)}</span><span class="src-track" aria-hidden="true"><i style="width:${width}%"></i></span><span class="src-num">${esc(fmtBig(s.tokens))} · ${esc(String(s.share))}%</span></div>`;
    })
    .join('');
  const top = project
    ? `<p class="fine">Largest Claude project: ${esc(shortProject(project.name))}, ${esc(fmtBig(project.tokens))} new tokens, ${esc(String(project.share))}% of this period.</p>`
    : '';
  return card(
    'New tokens used',
    'Measured',
    `<p class="sub">tokens used</p><p class="fine">New input, cache writes, and output. Cached reads are left out.</p>${rows}${top}<p class="fine">Counted from local transcripts. Codex and Grok have no figure for context not re-sent.</p>`,
    'use',
  );
}

/** @param {ReturnType<typeof overviewModel>} model */
function hiddenDays(model) {
  const rows = model.strip
    .map((d) => `<tr><td>${esc(d.label)}</td><td class="num">${esc(String(d.tokens))}</td><td class="num">${esc(String(d.events))}</td></tr>`)
    .join('');
  return `<table class="day-table"><thead><tr><th>Date</th><th>Estimated tokens</th><th>Applied events</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Windows the Ghostty footer already shows from these same forecast rows. */
const LIMIT_ROWS = [
  ['claude', '5h', 'Claude · 5h'],
  ['claude', '7d', 'Claude · week'],
  ['codex', '7d', 'Codex · week'],
  ['grok', '7d', 'Grok · week'],
];

/** @param {number} ms */
function clockShort(ms) {
  const d = new Date(ms);
  const day = d.toLocaleDateString('en', { weekday: 'short' });
  const hm = d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} ${hm}`;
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
  if (row.today && row.today.budget > 0 && Number.isFinite(row.today.used)) {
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
 * A missing reading stays blank. Extra usage is spend against the cap, not a saved-token total.
 * @param {{src?:string, win?:string, pct?:number, reset?:number, verdict?:string, wall?:number|null, today?:{budget:number, used:number}|null}[]} rows
 * @param {{grokCap?:boolean, grokNote?:string, extra?: ReturnType<typeof parseExtraUsage>}} [opt]
 */
export function limitsHtml(rows, { grokCap = false, grokNote = '', extra = null } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const head =
    '<div class="quota-h"><span>Quota window</span><span class="quota-consumed">Consumed</span><span>Remaining</span><span>Reset / runway</span></div>';
  const lines = LIMIT_ROWS.map(([src, win, label]) => {
    const row = list.find((r) => r?.src === src && r?.win === win);
    const missing = src === 'grok' && win === '7d' ? grokNote : '';
    return quotaRow(row, label, src === 'grok' && grokCap, missing);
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
  const shown = hits.slice(0, 4);
  const items = shown
    .map((h) => {
      const who = `${TOOL_NAME[/** @type {'claude'} */ (h.src)] ?? h.src} ${h.win === '7d' ? 'week' : h.win}`;
      const when = Number.isFinite(h.at) ? clockShort(/** @type {number} */ (h.at)) : 'an unknown time';
      const lead = h.unseen
        ? 'already at 100% in the first reading'
        : h.warnedAt == null
          ? 'no advance warning'
          : `warned ${Math.round(/** @type {number} */ ((h.at ?? 0) - h.warnedAt) / 60_000)} min ahead`;
      return `<li>${esc(`${who} hit ${when}, ${lead}`)}</li>`;
    })
    .join('');
  const rest = hits.length > shown.length ? `<li>${esc(String(hits.length - shown.length))} more</li>` : '';
  const body = items || '<li>No window reached its limit in this period.</li>';
  return `<section class="bind" id="forecast-lead"><p class="bind-line">${esc(line)}</p><ul>${body}${rest}</ul></section>`;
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
export function overviewHtml(model, windows = {}) {
  const empty = '<p class="empty">No readings yet. Install the status line and run <code>limitcast doctor</code>.</p>';
  if (!model.hasReadings) {
    return ['overview', 'windows', 'context', 'forecast', 'guard', 'use']
      .map((name) => `<section class="pane pane-${name}"${name === 'overview' ? ' id="overview"' : ''}>${empty}</section>`)
      .join('');
  }
  const windowLabel = model.days === 1 ? '1 day' : `${model.days} days`;
  const from = Number.isFinite(model.insight?.since) ? localISO(model.insight.since) : '';
  const today = model.strip.at(-1)?.label ?? '';
  const run = activeRun(model.strip);
  const runLabel = run > 0 ? `<span class="run">${run} active day${run === 1 ? '' : 's'} in a row</span>` : '';
  const limits = limitsHtml(windows.rows ?? [], {
    grokCap: windows.grokCap,
    grokNote: windows.grokNote,
    extra: windows.extra ?? null,
  });
  const bound = bindHtml(windows.binding, windows.hits);
  const range = from ? `<span class="range-from">from ${esc(from)}</span>` : '';
  const context = contextCard(model);
  const period = periodCard(model);
  const ring = ringCard(model);
  const start = startCard(model);
  const forecast = forecastCard(model);
  const heat = `<article class="card heat-card">${heatmap(model.strip)}${legacyNote(model)}</article>`;
  const chart = `<article class="card chart-card"><header class="card-h"><h2>Daily context not re-sent</h2><span class="fine">26 weeks</span></header>${areaChart(model.strip)}</article>`;
  const guard = guardCard(model, windows.guard);
  const use = useCard(model, windows.sources, windows.project);
  const copy = (/** @type {string} */ html) => html.replace(/ id="[^"]+"/g, '');
  const head = (/** @type {string} */ title, /** @type {string} */ extra = '') =>
    `<header class="top"><div class="top-title"><h1>${esc(title)}</h1><p class="when">${esc(today)}</p></div><div class="top-side"><span class="rangebar"><span class="pill">${esc(windowLabel)}</span>${range}</span>${extra}</div></header>`;
  const usedLegend =
    '<p class="legend"><span class="tag">Used</span> plan windows, extra spend, and new tokens. <span class="tag tag-est">Estimated</span> context not re-sent, from characters / 4. This is not a causal measurement.</p>';
  return [
    `<section class="pane pane-overview" id="overview">${head('Overview', runLabel)}${usedLegend}${limits}${bound}<div class="metric-row">${context}${period}${ring}${start}${forecast}</div><div class="split">${heat}${chart}</div><div class="grid two">${guard}${use}</div>${hiddenDays(model)}</section>`,
    `<section class="pane pane-windows">${head('Limits')}<p class="legend"><span class="tag">Used</span> plan windows and extra spend.</p>${copy(limits)}</section>`,
    `<section class="pane pane-context">${head('Context')}<p class="legend"><span class="tag tag-est">Estimated</span> context not re-sent, from characters / 4. This is not a causal measurement.</p><div class="metric-row metric-pair">${copy(context)}${copy(period)}${copy(ring)}${copy(start)}</div><div class="split">${copy(heat)}${copy(chart)}</div></section>`,
    `<section class="pane pane-forecast">${head('Forecast')}${copy(bound)}${copy(forecast)}</section>`,
    `<section class="pane pane-guard">${head('Guard')}${copy(guard)}</section>`,
    `<section class="pane pane-use">${head('New tokens')}${copy(use)}</section>`,
  ].join('');
}
