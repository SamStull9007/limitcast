import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { geminiRoot, geminiUsage } from '../src/gemini.mjs';
import { readUsage } from '../src/usage.mjs';
import { sandbox } from './fixtures/cli.mjs';

const T = '2026-12-01T10:00:00.000Z';
const header = (kind = 'main') => ({ sessionId: 'sess-abc', projectHash: 'h', startTime: T, lastUpdated: T, kind });
const msg = (id, tokens, extra = {}) => ({
  id,
  timestamp: T,
  type: 'gemini',
  content: 'x',
  model: 'gemini-3.8-flash',
  tokens: { input: 1000, output: 50, cached: 400, thoughts: 30, tool: 20, total: 1100, ...tokens },
  ...extra,
});
const file = (...records) => `${records.map((r) => JSON.stringify(r)).join('\n')}\n`;

test('geminiUsage maps tokens: cached split out of input, thoughts and tool use billed in', () => {
  const [u] = geminiUsage(file(header(), msg('m1', {})), 'proj');
  assert.equal(u.src, 'gemini');
  assert.equal(u.session, 'sess-abc');
  assert.equal(u.model, 'gemini-3.8-flash');
  assert.equal(u.project, 'proj');
  assert.equal(u.sidechain, false);
  assert.equal(u.t, Date.parse(T));
  assert.equal(u.cacheRead, 400);
  assert.equal(u.input, 1000 - 400 + 20); // new prompt tokens plus tool-use prompt tokens
  assert.equal(u.output, 50 + 30); // answer plus thinking
  assert.equal(u.cacheWrite, 0);
});

test('geminiUsage counts a message once however often the log rewrites it', () => {
  const m = msg('m1', {});
  const rewrite = { $set: { messages: [{ id: 'u1', timestamp: T, type: 'user', content: 'q' }, m], lastUpdated: T } };
  assert.equal(geminiUsage(file(header(), m, m, rewrite), 'p').length, 1);
  assert.equal(geminiUsage(file(header(), m, msg('m2', {})), 'p').length, 2);
});

test('geminiUsage ignores user, info and error records, records without tokens, and torn lines', () => {
  const text = `${file(
    header(),
    { id: 'u', timestamp: T, type: 'user', content: 'hi' },
    { id: 'i', timestamp: T, type: 'info', content: 'x' },
    { id: 'g', timestamp: T, type: 'gemini', content: 'no tokens yet' },
    msg('ok', {}),
  )}{"id":"torn","type":"gem`;
  assert.deepEqual(
    geminiUsage(text, 'p').map((u) => u.t),
    [Date.parse(T)],
  );
});

test('a subagent chat is a sidechain', () => {
  assert.equal(geminiUsage(file(header('subagent'), msg('m1', {})), 'p')[0].sidechain, true);
});

test('geminiRoot follows GEMINI_CLI_HOME, as the Gemini CLI does', () => {
  const before = process.env.GEMINI_CLI_HOME;
  process.env.GEMINI_CLI_HOME = '/x/home';
  try {
    assert.equal(geminiRoot(), join('/x/home', '.gemini'));
  } finally {
    if (before === undefined) delete process.env.GEMINI_CLI_HOME;
    else process.env.GEMINI_CLI_HOME = before;
  }
});

test('readUsage reads Gemini CLI chats, labels the project from projects.json, and leaves cost unpriced', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'lc-gem-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  // readUsage saves its cache under the state folder: keep that out of the real one.
  const state = process.env.LIMITCAST_STATE;
  process.env.LIMITCAST_STATE = join(home, 'state');
  t.after(() => {
    if (state === undefined) delete process.env.LIMITCAST_STATE;
    else process.env.LIMITCAST_STATE = state;
  });
  const gem = join(home, '.gemini');
  mkdirSync(join(gem, 'tmp', 'myapp', 'chats'), { recursive: true });
  writeFileSync(join(gem, 'projects.json'), JSON.stringify({ projects: { '/work/myapp': 'myapp' } }));
  const t1 = new Date().toISOString();
  writeFileSync(
    join(gem, 'tmp', 'myapp', 'chats', 'session-2026-12-01T10-00-abc.jsonl'),
    file({ ...header(), startTime: t1 }, msg('m1', {}, { timestamp: t1 })),
  );
  const usage = await readUsage(Date.now() - 86400_000, {
    gemini: gem,
    claude: join(home, 'none'),
    codex: join(home, 'none'),
    grok: join(home, 'none'),
  });
  assert.equal(usage.length, 1);
  assert.equal(usage[0].src, 'gemini');
  assert.equal(usage[0].project, '/work/myapp');
});

test('report --json includes Gemini CLI use, with null dollars because no list price is known', (t) => {
  const sb = sandbox(t);
  const gem = join(sb.root, '.gemini');
  mkdirSync(join(gem, 'tmp', 'myapp', 'chats'), { recursive: true });
  const t1 = new Date().toISOString();
  writeFileSync(join(gem, 'tmp', 'myapp', 'chats', 'session-x.jsonl'), file({ ...header(), startTime: t1 }, msg('m1', {}, { timestamp: t1 })));
  const json = JSON.parse(sb.run(['report', '--json'], { env: { GEMINI_CLI_HOME: sb.root } }).out);
  assert.equal(json.rows.length, 1);
  assert.equal(json.rows[0].tool, 'gemini');
  assert.equal(json.rows[0].apiEquivalentUsd, null);
  assert.equal(json.totals.tokens, 400 + 620 + 80);
});
