import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installApp } from '../src/app.mjs';
import { bindHtml, limitsHtml, menuDocument, overviewHtml, overviewModel } from '../src/dashboard.mjs';
import { bindingLine } from '../src/hints.mjs';
import { htmlPage } from '../src/html.mjs';
import { insightsReport, periodInsights } from '../src/insights.mjs';
import { valueTotals } from '../src/value.mjs';

const isolated = mkdtempSync(join(tmpdir(), 'lc-dash-fix-'));
process.env.LIMITCAST_STATE = isolated;
process.env.XDG_CONFIG_HOME = join(isolated, 'xdg');

const DAY = 86400_000;
const now = new Date(2026, 5, 15, 15, 0).getTime();
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const value = {
  since: now - 30 * DAY,
  contextSince: now - 30 * DAY,
  scanned: now,
  sessions: {
    a: { at: now - 20 * DAY, turns: 3, savedPerTurn: 100, calls: [now - 20 * DAY, now - 19 * DAY, now - 3600_000] },
    b: { at: now - 10 * DAY, turns: 2, savedPerTurn: 50 },
  },
  hits: {},
  blocks: {},
};

function model({ days = 7, blocks = [] } = {}) {
  const insight = periodInsights({ value, usage: [], blocks, since: now - days * DAY, until: now });
  return overviewModel({ now, days, value, totals: valueTotals(value), start: null, insight, stripBlocks: blocks, hasReadings: true });
}

test('Codex and Grok 5h rows appear only when they have a reading', () => {
  const reset = now + 3600_000;
  const rows = [
    { src: 'codex', win: '5h', pct: 30, reset, verdict: 'OK' },
    { src: 'grok', win: '5h', pct: 40, reset, verdict: 'OK' },
  ];
  const page = limitsHtml(rows);
  const menu = menuDocument(model(), { rows });
  for (const label of ['Claude · 5h', 'Claude · week', 'Codex · 5h', 'Codex · week', 'Grok · 5h', 'Grok · week']) {
    assert.ok(page.includes(label), label);
    assert.ok(menu.includes(label.replace(' · ', ' ')), label);
  }
  assert.ok(page.indexOf('Claude · extra') < page.indexOf('Codex · 5h'));
  assert.ok(page.indexOf('Codex · 5h') < page.indexOf('Codex · week'));
  assert.ok(page.indexOf('Grok · 5h') < page.indexOf('Grok · week'));
  assert.match(page.slice(page.indexOf('Grok · 5h'), page.indexOf('Grok · week')), /local spending budget/);
  assert.match(menu.slice(menu.indexOf('Grok 5h'), menu.indexOf('Grok week')), /budget/);

  const none = [{ src: 'codex', win: '5h', pct: Number.NaN }];
  assert.doesNotMatch(limitsHtml(none), /Codex · 5h|Grok · 5h/);
  assert.doesNotMatch(menuDocument(model(), { rows: none }), /Codex 5h|Grok 5h/);
  assert.match(limitsHtml([]), /Codex · week[\s\S]*Grok · week/);
});

test('run, spend, type and duplicate guard events are counted', () => {
  const kinds = ['run', 'spend', 'type', 'duplicate'];
  const blocks = kinds.map((kind, i) => ({ t: now - 1000 * (i + 1), src: 'claude', win: '5h', pct: 0, wall: now, reset: now, kind }));
  const m = model({ blocks });
  for (const kind of kinds) assert.equal(m.insight.actions[kind].actual, 1, kind);
  assert.equal(m.strip.at(-1).events, 4);
  const html = overviewHtml(m);
  for (const label of [
    'Stopped a subagent past its per-run token cap 1',
    'Held a call at the session dollar cap 1',
    'Held a subagent over its per-session type cap 1',
    'Held a duplicate subagent 1',
  ])
    assert.ok(html.includes(label), label);
  const report = insightsReport(m.insight);
  for (const label of ['Per-run token-cap stops', 'Session dollar-cap holds', 'Per-session type-cap holds', 'Duplicate subagent holds'])
    assert.ok(report.includes(`| ${label} | 1 | 0 |`), label);
});

test('a Grok 7d plan percentage is not turned into dollars', () => {
  const clock = (ms) => `t${ms}`;
  const risk = { src: 'claude', win: '5h', pct: 80, reset: 9, wall: 500, verdict: 'AT_RISK' };
  const week = { src: 'grok', win: '7d', pct: 20, reset: 9, wall: null, verdict: 'OK' };
  const caps = { '5h': 50, '7d': 100 };
  assert.match(bindingLine([risk, week], caps, clock), /Grok 7d still has \$80\./);
  assert.match(bindingLine([risk, week], caps, clock, true), /Grok 7d has 80% left\./);
  assert.match(bindingLine([risk, { ...week, win: '5h' }], caps, clock, true), /Grok 5h still has \$40\./);
});

test('the All sessions card pairs all-time calls with all-time sessions', () => {
  const m = model();
  assert.equal(m.insight.context.calls, 1);
  assert.match(overviewHtml(m), /Claude context not sent again · 5 calls · 2 sessions/);
});

test('Claude-only bars are labeled Claude, and the summary names their period', () => {
  const sources = [{ label: 'Subagents', tokens: 4000, share: 100 }];
  const html = overviewHtml(model(), { sources });
  assert.match(html, /New tokens used by Claude/);
  assert.match(html, /What Claude consumed in this period/);
  assert.match(html, /The bars are tokens Claude used/);
  assert.match(html, /Tokens Claude used/);
  assert.doesNotMatch(html, /What the tools consumed|Tokens the tools used/);
  assert.match(menuDocument(model({ days: 14 }), { sources }), /<h2>Claude new tokens · last 14 days<\/h2>/);
  assert.match(menuDocument(model({ days: 1 }), { sources }), /<h2>Claude new tokens · last day<\/h2>/);
  assert.match(menuDocument({ ...model(), days: 0 }, { sources }), /last 7 days<\/h2>/);
});

test('chart labels are escaped once and inserted literally', () => {
  const md = ['## By project', '', '| name | n |', '|---|---:|', '| a&b <c> "d" | 2 |', "| $' $` $& $$ | 3 |", '| &lt; | 4 |'].join('\n');
  const page = htmlPage(md, { title: 't', generated: 't', overview: '<p>top</p>' });
  const chart = page.match(/<svg class="bars"[\s\S]*?<\/svg>/)?.[0] ?? '';
  assert.ok(chart.includes('>a&amp;b &lt;c&gt; &quot;d&quot;<'), chart);
  assert.ok(chart.includes(">$' $` $&amp; $$<"), chart);
  assert.ok(chart.includes('>&amp;lt;<'), chart);
  assert.equal((page.match(/<div class="table">/g) ?? []).length, 1);
});

test('limit hits show the newest four, newest first, with their dates', () => {
  const hits = [10, 11, 12, 13, 14].map((day) => ({ src: 'claude', win: '5h', at: new Date(2026, 5, day, 9, 5).getTime(), warnedAt: null }));
  const html = bindHtml(null, [{ src: 'codex', win: '7d' }, null, ...hits]);
  const shown = [...html.matchAll(/hit ([^,]+, [^,]+),/g)].map((m) => m[1]);
  assert.deepEqual(shown, ['Jun 14, 09:05', 'Jun 13, 09:05', 'Jun 12, 09:05', 'Jun 11, 09:05']);
  assert.match(html, /3 more/);
  assert.equal(hits[0].at, new Date(2026, 5, 10, 9, 5).getTime());
  const unknown = bindHtml(null, [
    { src: 'codex', win: '7d' },
    { src: 'grok', win: '7d' },
  ]);
  assert.ok(unknown.indexOf('Codex week') < unknown.indexOf('Grok week'));
});

test('the app build records the CLI and Node that built it', () => {
  const calls = [];
  const logs = [];
  const stdout =
    'selftest: Node could not be found, so the real-command round trip was skipped\nselftest ok\nInstalled /x/Limitcast.app (v1 build 2)\n';
  const run = (_cmd, _args, opts) => {
    calls.push(opts?.env);
    return { status: 0, stdout, stderr: '' };
  };
  assert.equal(installApp({ platform: 'darwin', run, open: false, log: (m) => logs.push(m), error: () => {} }), 0);
  assert.match(calls[0].LIMITCAST_APP_CLI, /bin[\\/]limitcast\.mjs$/);
  assert.equal(calls[0].LIMITCAST_APP_NODE, process.execPath);
  assert.match(logs[0], /Node could not be found/);

  const plist = source('app/Info.plist');
  const build = source('scripts/build-app.sh');
  for (const key of ['LimitcastCLI', 'LimitcastNode']) {
    assert.ok(plist.includes(`<key>${key}</key>`), key);
    assert.ok(build.includes(`-replace ${key} `), key);
    assert.ok(source('app/App.swift').includes(`"${key}"`), key);
  }
  const core = source('app/Core.swift');
  const order = ['make(override)', 'make(repo + "/bin/limitcast.mjs")', 'make(built)', 'searchDirs(env: env, home: home) {'].map((s) =>
    core.indexOf(s),
  );
  assert.ok(
    order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])),
    String(order),
  );
  for (const key of ['PATH', 'FNM_DIR', 'VOLTA_HOME', 'MISE_DATA_DIR', 'PNPM_HOME', 'BUN_INSTALL', 'ASDF_DATA_DIR'])
    assert.ok(core.includes(`"${key}"`), key);
  assert.match(core, /Node could not be found/);
});

test('every app refresh reloads the main window, and page settings refresh', () => {
  const app = source('app/App.swift');
  assert.doesNotMatch(app, /reloadMain/);
  assert.match(app, /self\.loadMenu\(keepPlace: keepMenuPlace\)\s+self\.loadDashboard\(keepPlace: true\)/);
  assert.match(app, /model\.onPagesChanged = /);
  const settings = source('app/Settings.swift');
  assert.match(settings, /onChange\(of: menuSpan\) \{ _, _ in model\.onPagesChanged\(\) \}/);
  assert.match(settings, /onChange\(of: days\) \{ _, _ in model\.onPagesChanged\(\) \}/);
});
