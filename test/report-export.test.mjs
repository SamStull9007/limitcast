import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { csvCell, usageCsv, usageRows } from '../src/report.mjs';
import { sandbox } from './fixtures/cli.mjs';

const DAY = 86400_000;
const at = (/** @type {number} */ daysAgo) => Date.now() - daysAgo * DAY;
const call = (/** @type {Partial<import('../src/usage.mjs').Usage>} */ o) => ({
  t: at(1),
  src: /** @type {const} */ ('claude'),
  session: 'aaaaaaaa-1111',
  project: '/work/app',
  model: 'claude-sonnet-5-5',
  sidechain: false,
  input: 100,
  cacheWrite: 0,
  cacheRead: 0,
  output: 50,
  ...o,
});

test('usageRows groups by day, tool, project and model and counts calls and sessions', () => {
  const rows = usageRows([call({}), call({ output: 25 }), call({ session: 'bbbbbbbb-2222' }), call({ src: 'codex', model: 'gpt-5' })]);
  assert.equal(rows.length, 2);
  const claude = rows.find((r) => r.tool === 'claude');
  assert.equal(claude?.calls, 3);
  assert.equal(claude?.sessions, 2);
  assert.equal(claude?.input, 300);
  assert.equal(claude?.output, 125);
  assert.equal(claude?.tokens, 425);
  assert.equal(typeof claude?.apiEquivalentUsd, 'number');
  assert.equal(rows.find((r) => r.tool === 'codex')?.apiEquivalentUsd, null, 'an unpriced model is null, never 0');
});

test('csvCell quotes separators and defuses spreadsheet formulas', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(12), '12');
});

test('usageCsv has a header and one line per row', () => {
  const text = usageCsv(usageRows([call({})]));
  const [head, row, ...rest] = text.trimEnd().split('\n');
  assert.equal(head, 'day,tool,project,model,sessions,calls,input,cache_write,cache_read,output,tokens,api_equivalent_usd');
  assert.equal(rest.length, 0);
  assert.match(row, /^\d{4}-\d{2}-\d{2},claude,/);
});

test('report --json and --csv read only this sandbox and honour --out', (t) => {
  const sb = sandbox(t);
  sb.transcript('app', [{ t: at(1), model: 'claude-sonnet-5-5', input: 1000, output: 200 }]);
  const json = JSON.parse(sb.run(['report', '--json']).out);
  assert.equal(json.totals.tokens, 1200);
  assert.equal(json.rows.length, 1);
  assert.equal(json.rows[0].tool, 'claude');
  assert.ok(json.period.from && json.period.to);

  const csv = sb.run(['report', '--csv']).out;
  assert.match(csv, /^day,tool,project,model,/);
  assert.equal(csv.trimEnd().split('\n').length, 2);

  const out = join(sb.root, 'r.csv');
  const r = sb.run(['report', '--csv', '--out', out]);
  assert.match(r.out, /Wrote /);
  assert.equal(readFileSync(out, 'utf8'), csv);
});

test('report --json with no usage is valid, empty JSON', (t) => {
  const json = JSON.parse(sandbox(t).run(['report', '--json']).out);
  assert.deepEqual(json.rows, []);
  assert.equal(json.totals.tokens, 0);
});

test('report --json cannot be combined with --why, --jobs or --csv', (t) => {
  const sb = sandbox(t);
  for (const args of [
    ['report', '--json', '--why'],
    ['report', '--json', '--jobs'],
    ['report', '--json', '--csv'],
  ]) {
    const r = sb.run(args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /--json|--csv/);
  }
});
