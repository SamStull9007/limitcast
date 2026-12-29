import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  bindHtml,
  emptyOverview,
  extraUsagePath,
  limitsHtml,
  menuDocument,
  overviewHtml,
  overviewModel,
  parseExtraUsage,
  savingsPace,
  stripStart,
  topClaudeProject,
} from '../src/dashboard.mjs';
import { dashboardPageComplete, htmlPage } from '../src/html.mjs';
import { whySlices } from '../src/where.mjs';

const isolated = mkdtempSync(join(tmpdir(), 'lc-dash-'));
process.env.LIMITCAST_STATE = isolated;
process.env.XDG_CONFIG_HOME = join(isolated, 'xdg');

const now = new Date(2026, 5, 15, 15, 0).getTime();

const totals = {
  since: now - 10 * 86400_000,
  sessions: 2,
  contributed: 1,
  turns: 4,
  tokens: 3000,
  hits: 2,
  watched: 2,
  leads: [30, 90],
  blocked: 1,
  confirmed: 0,
  switched: 0,
  calib: { fresh: 1000, read: 100, n: 4, at: now },
  limitChange: null,
  windowPct: 1.2,
};

const insight = {
  since: now - 7 * 86400_000,
  until: now,
  days: 7,
  providers: [
    { src: 'claude', calls: 3, activeDays: 1, fresh: 1000, read: 50, output: 20 },
    { src: 'codex', calls: 0, activeDays: 0, fresh: 0, read: 0, output: 0 },
    { src: 'grok', calls: 0, activeDays: 0, fresh: 0, read: 0, output: 0 },
  ],
  actions: {
    hold: { actual: 1, preview: 2 },
    budget: { actual: 0, preview: 0 },
    today: { actual: 0, preview: 0 },
    switch: { actual: 0, preview: 0 },
    default: { actual: 0, preview: 0 },
    cold: { actual: 0, preview: 0 },
    run: { actual: 0, preview: 0 },
    spend: { actual: 0, preview: 0 },
    type: { actual: 0, preview: 0 },
    duplicate: { actual: 0, preview: 0 },
  },
  attempts: 0,
  context: { calls: 1, tokens: 1000, sessions: 1, legacy: 1 },
  contextAvailable: true,
  previousContext: 400,
};

const value = {
  since: totals.since,
  scanned: now,
  sessions: {
    live: { at: now - 86400_000, turns: 3, savedPerTurn: 1000, calls: [now - 3600_000] },
    old: { at: now - 2 * 86400_000, turns: 1, savedPerTurn: 0 },
  },
  hits: {},
  blocks: {},
};

/** @param {Record<string, unknown>} [extra] */
function render(extra = {}) {
  return overviewHtml(
    overviewModel({
      now,
      days: 7,
      value,
      totals,
      start: { first: 40_000, last: 36_000 },
      insight,
      stripBlocks: [{ t: now - 1000, src: 'claude', win: '5h', shadow: false }],
      hasReadings: true,
      ...extra,
    }),
  );
}

/** One sidebar pane, so duplicated cards are counted where they are shown. */
function pane(html, name) {
  const start = html.indexOf(`class="pane pane-${name}"`);
  assert.notEqual(start, -1);
  const next = html.indexOf('<section class="pane ', start + 10);
  return next === -1 ? html.slice(start) : html.slice(start, next);
}

test('strip starts on the Monday 25 weeks before this week', () => {
  const start = stripStart(now);
  assert.equal(new Date(start).getDay(), 1);
  assert.equal(start, new Date(2025, 11, 22).getTime());
});

test('overview labels the five figures and keeps the legacy sessions out of the strip', () => {
  const html = render();
  const marks = ['Estimated', 'Estimated', 'Measured', 'Estimated', 'Measured', 'Counted only', 'Measured'];
  const later = ['Estimated', 'Estimated', 'Estimated', 'Measured', 'Counted only', 'Measured'];
  assert.deepEqual(
    [...pane(html, 'overview').matchAll(/class="mark">([^<]+)</g)].map((m) => m[1]),
    marks,
  );
  assert.deepEqual(
    [...html.matchAll(/class="mark">([^<]+)</g)].map((m) => m[1]),
    [...marks, ...later],
  );
  assert.match(html, /This is not a causal measurement/);
  assert.match(html, /Holds and warnings are not measured saved tokens or proven prevented interruptions/);
  assert.match(html, /1 session record has no per-call timestamps/);
  assert.match(html, /left out of the daily strip and included in the all-time total/);
});

test('overview fragment makes no request and does not name tokens saved', () => {
  const html = render();
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /http/);
  assert.doesNotMatch(html, /tokens saved/);
  assert.doesNotMatch(html, /you saved/);
});

test('a legacy-only record keeps the all-time total and draws no bars', () => {
  const html = render({
    value: {
      since: now,
      scanned: now,
      sessions: { old: { at: now - 86400_000, turns: 4, savedPerTurn: 10 } },
      hits: {},
      blocks: {},
    },
    totals: { ...totals, tokens: 40, sessions: 1, contributed: 1, turns: 4, windowPct: null },
    stripBlocks: [],
  });
  assert.match(html, /class="stat">40</);
  assert.equal((html.match(/ bar"/g) || []).length, 0);
  assert.match(html, /1 session record has no per-call timestamps/);
});

test('a missing previous period is not shown as zero', () => {
  const html = render({ insight: { ...insight, previousContext: null } });
  assert.match(html, /Previous-period comparison: unavailable/);
  assert.doesNotMatch(html, /Previous equal period: estimated 0/);
});

test('no readings is the doctor paragraph only', () => {
  const html = overviewHtml(
    overviewModel({
      now,
      days: 7,
      value,
      totals,
      start: null,
      insight,
      stripBlocks: [],
      hasReadings: false,
    }),
  );
  assert.match(html, /Install the status line and run <code>limitcast doctor<\/code>/);
  assert.doesNotMatch(html, /class="card"/);
  assert.doesNotMatch(html, /class="strip"/);
});

test('one day with a call draws one bar and an empty neighbor draws none', () => {
  const html = render({
    value: {
      since: now,
      scanned: now,
      sessions: { a: { at: now, turns: 1, savedPerTurn: 50, calls: [now - 1000] } },
      hits: {},
      blocks: {},
    },
    stripBlocks: [],
  });
  assert.equal((pane(html, 'overview').match(/ bar"/g) || []).length, 1);
  assert.equal((pane(html, 'context').match(/ bar"/g) || []).length, 1);
  const d = new Date(2026, 5, 14);
  const yesterday = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  assert.match(html, new RegExp(`<td>${yesterday}</td><td class="num">0</td>`));
});

test('the app report is cards and charts in the site green', () => {
  const md = [
    '## By day',
    '',
    '| | tokens |',
    '|---|---:|',
    '| 2026-12-01 | 1.2M |',
    '| 2026-12-02 | 3.0k |',
    '',
    '## By model',
    '',
    '| | new tokens |',
    '|---|---:|',
    '| opus | 1.5B |',
    '| sonnet | 10% |',
    '| ~/Documents/Claude/Projects/demo51-mcp | 2.0M |',
    `| ${'n'.repeat(40)} | 4 |`,
    '',
    '## Many days',
    '',
    '| | tokens |',
    '|---|---:|',
    ...Array.from({ length: 21 }, (_, i) => `| 2026-11-${String(i + 1).padStart(2, '0')} | ${i + 1}k |`),
    '',
    '## Window',
    '',
    '## Gaps',
    '',
    '| | n |',
    '|---|---:|',
    '| a | - |',
    '| b | 2 |',
  ].join('\n');
  const page = htmlPage(md, { title: 't', generated: 't', overview: '<p class="ov">top</p>' });
  assert.match(page, /#adf26b/);
  assert.doesNotMatch(page, /#ff6a1a|#f97316|#c2410c/);
  assert.equal((page.match(/class="bars"/g) || []).length, 3);
  assert.match(page, /class="card report-card"/);
  assert.match(page, /<p class="report-kicker">Window<\/p>/);
  assert.doesNotMatch(page, /report-card"><h2>Window<\/h2><\/article>/);
  const daily = page.match(/aria-label="Values by day"[\s\S]*?<\/svg>/g) ?? [];
  assert.equal(daily.length, 2);
  assert.match(daily[0], />12-01</);
  assert.match(daily[0], />12-02</);
  assert.match(daily[1], />11-01</);
  assert.doesNotMatch(daily[1], />11-02</);
  assert.match(daily[1], />11-21</);
  const compared = page.match(/aria-label="Compared values"[\s\S]*?<\/svg>/)?.[0] ?? '';
  assert.match(compared, />opus</);
  assert.match(compared, />1\.5B</);
  assert.match(compared, />Projects\/demo51-mcp</);
  assert.doesNotMatch(compared, /Documents/);
  assert.match(compared, /…n{5,}/);
});

test('windows use forecast rows and leave a missing provider blank', () => {
  const reset = new Date(2026, 5, 21, 16, 10).getTime();
  const wall = new Date(2026, 5, 18, 9, 5).getTime();
  const html = limitsHtml(
    [
      { src: 'claude', win: '5h', pct: 0.2, reset, verdict: 'OK' },
      { src: 'claude', win: '7d', pct: 12.4, reset, verdict: 'OK' },
      { src: 'grok', win: '7d', pct: 40, reset, verdict: 'AT_RISK', wall },
    ],
    { grokCap: true, grokNote: 'should not replace a real row' },
  );
  assert.match(html, /Claude · 5h/);
  assert.match(html, /0% used/);
  assert.match(html, /100% left/);
  assert.match(html, /Claude · week/);
  assert.match(html, /12% used/);
  assert.match(html, /88% left/);
  assert.match(html, /on pace/);
  assert.match(html, /Codex · week/);
  assert.match(html, /No current reading/);
  assert.match(html, /Grok · week/);
  assert.match(html, /AT RISK/);
  assert.match(html, /local spending budget/);
  assert.doesNotMatch(html, /should not replace a real row/);
  assert.doesNotMatch(html, /tokens saved/);
  assert.doesNotMatch(html, /http/);
  const codex = html.slice(html.indexOf('Codex · week'), html.indexOf('Grok · week'));
  assert.match(codex, /No current reading/);
  assert.doesNotMatch(codex, /% used/);
});

test('a Grok plan that is not weekly is named instead of a made-up percent', () => {
  const html = overviewHtml(
    overviewModel({
      now,
      days: 7,
      value,
      totals,
      start: { first: 40_000, last: 36_000 },
      insight,
      stripBlocks: [],
      hasReadings: true,
    }),
    { rows: [], grokNote: 'plan reports monthly usage, 10% used. Not a weekly window.' },
  );
  assert.match(html, /Not a weekly window/);
  assert.match(html, /id="windows"/);
  const grok = html.slice(html.indexOf('Grok · week'), html.indexOf('</section>', html.indexOf('id="windows"')));
  assert.match(grok, /Not a weekly window/);
  assert.doesNotMatch(grok, /class="pct"/);
});

test('the first screen names the binding window, the forecast lead, and where new tokens went', () => {
  const at = new Date(2026, 5, 14, 11, 0).getTime();
  const html = overviewHtml(
    overviewModel({ now, days: 7, value, totals, start: { first: 40_000, last: 36_000 }, insight, stripBlocks: [], hasReadings: true }),
    {
      binding: "You'll hit Claude 7d first (Thu 14:00). Codex 7d has 99% left.",
      hits: [{ src: 'claude', win: '5h', at, warnedAt: at - 60 * 60_000, unseen: false }],
      sources: [
        { label: 'Subagents', tokens: 4_000_000, share: 60 },
        { label: 'Tool results', tokens: 1_000_000, share: 15 },
      ],
      project: { name: '/work/clients/acme/Projects/demo51-mcp', tokens: 2_100_000, share: 40 },
      guard: { hit: 1, under: 1, open: 0 },
    },
  );
  assert.match(html, /You'll hit Claude 7d first/);
  assert.match(html, /Claude 5h hit/);
  assert.match(html, /warned 60 min ahead/);
  assert.match(html, /New tokens used/);
  assert.match(pane(html, 'use'), /Counted from local transcripts/);
  assert.doesNotMatch(pane(html, 'use'), /Estimated/);
  assert.match(html, /Subagents/);
  assert.match(html, /Projects\/demo51-mcp/);
  assert.doesNotMatch(html, /\/work\/clients/);
  assert.match(html, /Afterwards: 1 reached 100%, 1 reset below 100%/);
  assert.match(html, /Held because a limit was close 1/);
  assert.match(html, /Holds and warnings are not measured saved tokens/);
  assert.match(html, /Since June 8, 2026/);
  assert.doesNotMatch(html, /tokens saved/);
});

test('extra usage is spend against the local cap, and a bad cache stays unavailable', () => {
  assert.equal(parseExtraUsage('nope', now), null);
  const zeroCap = parseExtraUsage('TIMESTAMP=1\nCOST_USED=1\nCOST_LIMIT=0\nCOST_CURRENCY=EUR', now);
  assert.ok(zeroCap);
  assert.match(limitsHtml([], { extra: zeroCap }), /Extra usage unavailable/);
  const at = Math.floor((now - 60_000) / 1000);
  const fresh = parseExtraUsage(`TIMESTAMP=${at}\nCOST_USED=189.71\nCOST_LIMIT=1500.00\nCOST_CURRENCY=EUR\n`, now);
  assert.ok(fresh);
  assert.equal(fresh.stale, false);
  assert.equal(fresh.used, 189.71);
  const html = limitsHtml([], { extra: fresh });
  assert.match(html, /Claude · extra/);
  assert.match(html, /€189\.71 used \/ €1310\.29 left/);
  assert.match(html, /13% used/);
  assert.match(html, /87% left/);
  assert.match(html, /spending cap/);
  assert.doesNotMatch(html, /stale/);
  const old = parseExtraUsage('TIMESTAMP=1\nCOST_USED=0.00\nCOST_LIMIT=500\nCOST_CURRENCY=USD', now);
  assert.ok(old);
  assert.equal(old.stale, true);
  assert.match(limitsHtml([], { extra: old }), /\$0\.00 used \/ \$500\.00 left · spending cap · checked .+ · stale/);
  assert.match(limitsHtml([], {}), /Extra usage unavailable/);
  assert.equal(extraUsagePath({ LIMITCAST_EXTRA_USAGE: '/tmp/x' }), '/tmp/x');
  assert.equal(extraUsagePath({ XDG_CACHE_HOME: '/tmp/cache', HOME: '/tmp/home' }), join('/tmp/cache', 'tokscale', 'claude-extra-usage'));
  assert.equal(extraUsagePath({ HOME: '/tmp/home' }), join('/tmp/home', '.cache', 'tokscale', 'claude-extra-usage'));
  const page = render();
  assert.match(page, /class="tag">Used</);
  assert.match(page, /class="tag tag-est">Estimated</);
  assert.match(page, /Last 7 days/);
  assert.match(page, /Estimated share of one 5-hour window/);
  assert.match(page, /measured starting size/);
  assert.match(page, /Claude context not sent again/);
  assert.equal((page.match(/id="windows"/g) || []).length, 1);
  assert.equal((page.match(/Claude · extra/g) || []).length, 2);
  for (const pane of ['overview', 'windows', 'context', 'forecast', 'guard', 'use']) assert.match(page, new RegExp(`pane-${pane}`));
});

test('a weekly row shows daily pace only when the forecast has one', () => {
  const reset = new Date(2026, 5, 21, 16, 10).getTime();
  const html = limitsHtml([{ src: 'claude', win: '7d', pct: 10, reset, verdict: 'OK', today: { budget: 8, used: 2 } }], {});
  assert.match(html, /today 25% of daily pace/);
  const bare = limitsHtml([{ src: 'claude', win: '5h', pct: 10, reset, verdict: 'OK', today: null }], {});
  assert.doesNotMatch(bare, /daily pace/);
});

test('why slices rank new tokens and drop a non-positive slice', () => {
  assert.deepEqual(whySlices(null), []);
  const slices = whySlices({
    total: 100,
    subagents: 60,
    startInteractive: 0,
    startHeadless: 10,
    rebuilds: 0,
    output: 30,
    other: -5,
    tools: new Map([['Read', { tokens: 20, calls: 2 }]]),
  });
  assert.equal(slices[0].label, 'Subagents');
  assert.equal(slices[0].share, 60);
  assert.deepEqual(
    slices.find((s) => s.label === 'Tool results'),
    { label: 'Tool results', tokens: 20, share: 20 },
  );
  assert.equal(
    slices.find((s) => s.label === 'Other'),
    undefined,
  );
});

test('the largest Claude project ignores cached reads and other tools', () => {
  const top = topClaudeProject([
    { src: 'claude', project: '/a/b/one', input: 10, cacheWrite: 0, output: 0 },
    { src: 'claude', project: '/a/b/two', input: 3, cacheWrite: 1, output: 1 },
    { src: 'codex', project: '/a/b/two', input: 100, cacheWrite: 0, output: 0 },
  ]);
  assert.deepEqual(top, { name: '/a/b/one', tokens: 10, share: 67 });
  assert.equal(topClaudeProject([]), null);
  assert.match(bindHtml(null, []), /No window is on pace to run out/);
  assert.match(bindHtml(null, []), /No window reached its limit/);
});

test('the page puts the overview above the report inside the app shell', () => {
  const page = htmlPage('# Hi', { title: 'What Limitcast measured', generated: 't', overview: '<p class="ov">top</p>' });
  assert.match(page, /<body class="app">/);
  assert.match(page, /<label for="pane-report">Full report<input class="pane-pick" type="radio" name="pane" id="pane-report">/);
  assert.match(page, /id="pane-overview" checked/);
  assert.match(page, /#pane-windows:checked/);
  assert.match(page, /#pane-report:checked/);
  assert.doesNotMatch(page, /href="#/);
  assert.doesNotMatch(page, /:target/);
  assert.match(
    page,
    /<section class="pane pane-report report" id="report" aria-labelledby="report-title"><h2[^>]* id="report-title">Full report<\/h2><div class="report-grid">/,
  );
  assert.doesNotMatch(page, /<details\b/);
  assert.doesNotMatch(page, /<script/i);
  assert.match(page, /body\.app \{[^}]*overflow: hidden/);
  assert.match(page, /body\.app \.pane-overview \{[^}]*overflow: auto/);
  assert.doesNotMatch(page, /position: sticky/);
  assert.ok(page.indexOf('<p class="ov">top</p>') < page.indexOf('<h1>Hi</h1>'));
  assert.match(page, /https:\/\/limitcast\.dev/);
  const plain = htmlPage('# Hi', { title: 't', generated: 't' });
  assert.doesNotMatch(plain, /class="app"/);
  assert.equal(dashboardPageComplete(page), true);
  assert.equal(dashboardPageComplete('half'), false);
});

test('a broken reading still draws every pane and does not print NaN', () => {
  const broken = overviewModel({
    now,
    days: 7,
    value: { sessions: null },
    totals: { tokens: 0, sessions: 0, hits: 1, watched: 1, leads: [NaN], windowPct: NaN, calib: { fresh: 0, read: 0 } },
    start: { first: NaN, last: NaN },
    insight: {},
    stripBlocks: [null, { t: 'nope' }],
    hasReadings: true,
  });
  assert.equal(broken.legacy, 0);
  assert.ok(broken.strip.length > 0);
  const html = overviewHtml(broken, {
    rows: [{ src: 'claude', win: '5h', pct: NaN }],
    sources: [{ label: 'Tool results', tokens: 0, share: NaN }],
    hits: [{ src: 'claude', win: '5h', at: now, warnedAt: now + 120_000 }],
    project: { name: 12, tokens: NaN },
  });
  assert.doesNotMatch(html, /NaN|Infinity/);
  for (const pane of ['overview', 'windows', 'context', 'forecast', 'guard', 'use']) assert.match(html, new RegExp(`pane-${pane}`));
  assert.match(html, /no advance warning/);
  assert.doesNotMatch(html, /warned -/);
  assert.match(emptyOverview(7), /limitcast doctor/);
  assert.equal(topClaudeProject(null), null);
  assert.match(bindHtml('still fine', null), /still fine/);
  const unreadable = overviewHtml(
    overviewModel({
      now,
      days: 7,
      value: { sessions: { bad: 1 } },
      totals: { tokens: 0, sessions: 1, hits: 0 },
      start: { first: 4000, last: 4000 },
      insight: {},
      stripBlocks: [],
      hasReadings: true,
    }),
  );
  assert.match(unreadable, /no smaller than when limitcast first measured it/);
  assert.match(unreadable, /1 session record has no per-call timestamps/);
  assert.doesNotMatch(unreadable, /NaN/);
});

test('month over month and year to date use estimated context not re-sent', () => {
  const at = (month, day, hour = 12) => new Date(2026, month, day, hour).getTime();
  const watched = {
    contextSince: at(0, 1, 0),
    sessions: {
      a: { at: at(4, 10), turns: 4, savedPerTurn: 100, calls: [at(4, 10), at(4, 20), at(5, 2), at(5, 10)] },
      old: { at: at(3, 1), turns: 9, savedPerTurn: 500 },
    },
  };
  const pace = savingsPace(watched, now);
  assert.equal(pace.month.tokens, 200);
  assert.equal(pace.prior.tokens, 100);
  assert.equal(pace.ytd.tokens, 400);
  assert.equal(pace.prior.capped, false);
  const html = overviewHtml(
    overviewModel({ now, days: 7, value: watched, totals, start: { first: 40_000, last: 36_000 }, insight, stripBlocks: [], hasReadings: true }),
  );
  assert.match(pane(html, 'overview'), /June is 100 more than the same days in May/);
  const menu = menuDocument(
    overviewModel({ now, days: 7, value: watched, totals, start: { first: 40_000, last: 36_000 }, insight, stripBlocks: [], hasReadings: true }),
    { binding: 'No window is on pace to run out.' },
  );
  assert.match(menu, /Open dashboard/);
  assert.match(menu, /href="dashboard.html"/);
  assert.match(menu, /id="span-today" checked/);
  assert.doesNotMatch(menu, /id="span-month" checked/);
  const model = overviewModel({
    now,
    days: 7,
    value: watched,
    totals,
    start: { first: 40_000, last: 36_000 },
    insight,
    stripBlocks: [],
    hasReadings: true,
  });
  assert.match(menuDocument(model, {}, { span: 'month' }), /id="span-month" checked/);
  assert.doesNotMatch(menuDocument(model, {}, { span: 'month' }), /id="span-today" checked/);
  assert.match(menuDocument(model, {}, { span: 'nonsense' }), /id="span-today" checked/);
  assert.equal((menuDocument(model, {}, { span: 'week' }).match(/ checked>/g) ?? []).length, 1);
  assert.match(menu, /June is 100 more than the same days in May/);
  assert.match(menu, /<body class="menu">/);
  assert.doesNotMatch(menu, /<script/i);
  assert.doesNotMatch(menu, /tokens saved/);
  assert.doesNotMatch(menu, /http/);
  assert.match(pane(html, 'overview'), /June 1–15/);
  assert.match(pane(html, 'overview'), /May 1–15/);
  assert.match(pane(html, 'overview'), /January 1 – June 15/);
  assert.doesNotMatch(pane(html, 'overview'), /since 2026-/);
  assert.equal((html.match(/id="pace"/g) || []).length, 1);
  assert.doesNotMatch(html, /tokens saved/);
  assert.doesNotMatch(html, /you saved/);
  const late = savingsPace({ ...watched, contextSince: at(5, 10, 0) }, now);
  assert.equal(late.month.tokens, 100);
  assert.equal(late.month.partial, true);
  assert.equal(late.prior, null);
  assert.equal(late.ytd.tokens, 100);
  const lateHtml = overviewHtml(
    overviewModel({
      now,
      days: 7,
      value: { ...watched, contextSince: at(5, 10, 0) },
      totals,
      start: { first: 40_000, last: 36_000 },
      insight,
      stripBlocks: [],
      hasReadings: true,
    }),
  );
  assert.match(pane(lateHtml, 'overview'), /Since June 10, 2026/);
  assert.doesNotMatch(pane(lateHtml, 'overview'), /since 2026-06-10/);
  assert.equal(savingsPace({ sessions: {} }, now).month, null);
  assert.equal(savingsPace({ contextSince: now + 1000, sessions: {} }, now).ytd, null);
  const march = new Date(2026, 2, 31, 15).getTime();
  const overflow = savingsPace(
    { contextSince: at(0, 1, 0), sessions: { a: { at: at(1, 28), turns: 1, savedPerTurn: 50, calls: [at(1, 28, 12)] } } },
    march,
  );
  assert.equal(overflow.prior.capped, true);
  assert.equal(overflow.prior.tokens, 50);
  assert.match(
    overviewHtml(overviewModel({ now, days: 7, value, totals, start: null, insight, stripBlocks: [], hasReadings: true })),
    /unavailable until two complete months/,
  );
});

test('extra usage rejects a future clock and a non-finite amount', () => {
  assert.equal(parseExtraUsage(`TIMESTAMP=${Math.floor((now + 10 * 60_000) / 1000)}\nCOST_USED=1\nCOST_LIMIT=2\nCOST_CURRENCY=EUR`, now), null);
  assert.equal(parseExtraUsage(`TIMESTAMP=1\nCOST_USED=${'9'.repeat(400)}\nCOST_LIMIT=2\nCOST_CURRENCY=EUR`, now), null);
  const skewed = parseExtraUsage(`TIMESTAMP=${now + 60_000}\nCOST_USED=1.00\nCOST_LIMIT=2\nCOST_CURRENCY=USD`, now);
  assert.ok(skewed);
  assert.equal(skewed.stale, false);
  assert.equal(skewed.at, now);
  const reset = new Date(2026, 5, 21, 16, 10).getTime();
  const pace = limitsHtml([{ src: 'claude', win: '7d', pct: 10, reset, verdict: 'OK', today: { budget: 8, used: -1 } }], {});
  assert.doesNotMatch(pace, /daily pace/);
});
