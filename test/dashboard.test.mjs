import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindHtml, limitsHtml, overviewHtml, overviewModel, stripStart, topClaudeProject } from '../src/dashboard.mjs';
import { htmlPage } from '../src/html.mjs';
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

test('strip starts on the Monday 25 weeks before this week', () => {
  const start = stripStart(now);
  assert.equal(new Date(start).getDay(), 1);
  assert.equal(start, new Date(2025, 11, 22).getTime());
});

test('overview labels the five figures and keeps the legacy sessions out of the strip', () => {
  const html = render();
  assert.deepEqual(
    [...html.matchAll(/class="mark">([^<]+)</g)].map((m) => m[1]),
    ['Estimated', 'Measured', 'Measured', 'Counted only', 'Measured'],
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
  assert.equal((html.match(/ bar"/g) || []).length, 1);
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
  assert.match(html, /Where new tokens went/);
  assert.match(html, /Subagents/);
  assert.match(html, /Projects\/demo51-mcp/);
  assert.doesNotMatch(html, /\/work\/clients/);
  assert.match(html, /Afterwards: 1 reached 100%, 1 reset below 100%/);
  assert.match(html, /Forecast holds 1/);
  assert.match(html, /Holds and warnings are not measured saved tokens/);
  assert.match(html, /from 2026-/);
  assert.doesNotMatch(html, /tokens saved/);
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
  assert.match(page, /<a href="#report">Full report<\/a>/);
  assert.match(page, /\.report:not\(:target\) \{ display: none; \}/);
  assert.match(
    page,
    /<section class="report" id="report" aria-labelledby="report-title"><h2[^>]* id="report-title">Full report<\/h2><div class="report-grid">/,
  );
  assert.doesNotMatch(page, /<details\b/);
  assert.match(page, /body\.app \{[^}]*overflow: hidden/);
  assert.match(page, /body\.app \.stage \{[^}]*overflow: auto/);
  assert.doesNotMatch(page, /position: sticky/);
  assert.ok(page.indexOf('<p class="ov">top</p>') < page.indexOf('<h1>Hi</h1>'));
  assert.match(page, /https:\/\/limitcast\.dev/);
  const plain = htmlPage('# Hi', { title: 't', generated: 't' });
  assert.doesNotMatch(plain, /class="app"/);
});
