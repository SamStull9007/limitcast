import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  changelogSections,
  checkForUpdate,
  isNewer,
  notesSince,
  setUpdateCheck,
  updateCheckEnabled,
  updateNote,
  upgradeNote,
  whatsNew,
} from '../src/updates.mjs';
import { sandbox } from './fixtures/cli.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const LOG = `# Changelog

## 0.21.0 — 2026-12-05

- Added the thing.
- Fixed the other thing.

## 0.20.12 — 2026-12-04

- A fix.

## 0.20.11 — 2026-11-27

- Older.
`;

/** Point the in-process state at a sandbox directory for one test. */
function inState(t) {
  const sb = sandbox(t);
  const before = process.env.LIMITCAST_STATE;
  process.env.LIMITCAST_STATE = sb.env.LIMITCAST_STATE;
  const cfgBefore = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = sb.env.XDG_CONFIG_HOME;
  t.after(() => {
    if (before === undefined) delete process.env.LIMITCAST_STATE;
    else process.env.LIMITCAST_STATE = before;
    if (cfgBefore === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = cfgBefore;
  });
  return sb;
}

test('isNewer compares versions numerically, not as text', () => {
  assert.equal(isNewer('0.21.0', '0.20.11'), true);
  assert.equal(isNewer('0.20.11', '0.20.9'), true);
  assert.equal(isNewer('0.20.9', '0.20.11'), false);
  assert.equal(isNewer('1.0.0', '0.99.99'), true);
  assert.equal(isNewer('0.20.11', '0.20.11'), false);
  assert.equal(isNewer('not-a-version', '0.20.11'), false);
});

test('changelogSections splits the file by version, newest first', () => {
  const s = changelogSections(LOG);
  assert.deepEqual(
    s.map((x) => x.version),
    ['0.21.0', '0.20.12', '0.20.11'],
  );
  assert.equal(s[0].date, '2026-12-05');
  assert.match(s[0].body, /Added the thing\.\n- Fixed the other thing\./);
});

test('notesSince returns what is newer than the last version seen, up to the running one', () => {
  const v = (list) => list.map((x) => x.version);
  assert.deepEqual(v(notesSince(LOG, '0.20.11', '0.21.0')), ['0.21.0', '0.20.12']);
  assert.deepEqual(v(notesSince(LOG, '0.20.12', '0.21.0')), ['0.21.0']);
  assert.deepEqual(v(notesSince(LOG, '0.21.0', '0.21.0')), []);
  assert.deepEqual(v(notesSince(LOG, null, '0.21.0')), ['0.21.0'], 'with nothing seen yet, just the latest');
  assert.deepEqual(v(notesSince(LOG, '0.20.11', '0.20.12')), ['0.20.12'], 'never ahead of the running version');
});

test('upgradeNote: silent on first run, silent when unchanged, once after an upgrade', (t) => {
  inState(t);
  const dir = process.env.LIMITCAST_STATE;
  assert.equal(upgradeNote('0.20.11'), null, 'a fresh install has nothing to announce');
  assert.equal(readFileSync(join(dir, 'seen-version'), 'utf8').trim(), '0.20.11');
  assert.equal(upgradeNote('0.20.11'), null);
  const note = upgradeNote('0.21.0');
  assert.match(note, /0\.21\.0/);
  assert.match(note, /0\.20\.11/);
  assert.match(note, /limitcast whatsnew/);
  assert.equal(upgradeNote('0.21.0'), null, 'shown once');
});

test('whatsNew prints the notes since the last version seen, then marks it seen', (t) => {
  inState(t);
  const dir = process.env.LIMITCAST_STATE;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'seen-version'), '0.20.11\n');
  const text = whatsNew('0.21.0', LOG);
  assert.match(text, /0\.21\.0 — 2026-12-05/);
  assert.match(text, /Added the thing/);
  assert.match(text, /0\.20\.12/);
  assert.doesNotMatch(text, /Older\./);
  assert.equal(readFileSync(join(dir, 'seen-version'), 'utf8').trim(), '0.21.0');
  assert.match(whatsNew('0.21.0', LOG), /0\.21\.0 — 2026-12-05/, 'asking again still shows the latest release');
});

test('an unwritable state folder never breaks the upgrade note or whatsnew', (t) => {
  const sb = inState(t);
  // A file where the state folder should be: mkdir and every write under it fail on every platform.
  const blocked = join(sb.root, 'blocked');
  writeFileSync(blocked, 'x');
  process.env.LIMITCAST_STATE = blocked;
  assert.equal(upgradeNote('0.21.0'), null);
  assert.match(whatsNew('0.21.0', LOG), /Added the thing/);
  const cli = sb.run(['status'], { env: { LIMITCAST_STATE: blocked } });
  assert.equal(cli.code, 0, cli.err);
  assert.doesNotMatch(cli.err, /EACCES|ENOTDIR|EEXIST/);
  // doctor may report failed checks (exit 1) but must print them rather than crash on a state write.
  const doc = sb.run(['doctor'], { env: { LIMITCAST_STATE: blocked } });
  assert.doesNotMatch(doc.err, /EACCES|ENOTDIR|EEXIST|at saveHealth/);
  assert.match(doc.out, /[✓✗]/);
});

test('after an upgrade, a read-only state folder keeps the note quiet instead of repeating it on every run', (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('needs a POSIX user that folder permissions bind');
  inState(t);
  const dir = process.env.LIMITCAST_STATE;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'seen-version'), '0.20.11\n');
  chmodSync(dir, 0o500);
  try {
    assert.equal(upgradeNote('0.21.0'), null);
  } finally {
    chmodSync(dir, 0o700); // before the sandbox cleanup, which cannot delete a read-only folder's files
  }
});

test('whatsNew without a changelog points at the release page', (t) => {
  inState(t);
  assert.match(whatsNew('0.21.0', null), /github\.com\/SamStull9007\/limitcast\/releases/);
});

test('the update check is off by default, never fetches until turned on, and fetches at most daily', async (t) => {
  inState(t);
  let calls = 0;
  const asked = [];
  const ok = async (url, opts) => {
    calls++;
    asked.push([url, opts]);
    return { ok: true, json: async () => ({ version: '0.22.0' }) };
  };
  const day = 86400_000;
  assert.equal(updateCheckEnabled(), false);
  assert.equal(await checkForUpdate({ fetchFn: ok, now: 1000 }), null);
  assert.equal(calls, 0, 'off: no request');
  assert.equal(updateNote('0.21.0'), null);

  setUpdateCheck(true);
  assert.equal(updateCheckEnabled(), true);
  assert.equal(await checkForUpdate({ fetchFn: ok, now: 1000 }), '0.22.0');
  assert.equal(calls, 1);
  assert.equal(asked[0][0], 'https://registry.npmjs.org/limitcast/latest');
  assert.deepEqual(Object.keys(asked[0][1]).sort(), ['headers', 'signal'], 'a bare GET: no body, no cookies, no credentials');
  assert.deepEqual(asked[0][1].headers, { accept: 'application/json' });
  assert.equal(await checkForUpdate({ fetchFn: ok, now: 1000 + day / 2 }), null, 'not again within a day');
  assert.equal(calls, 1);
  assert.equal(await checkForUpdate({ fetchFn: ok, now: 1000 + day + 1 }), '0.22.0');
  assert.equal(calls, 2);

  assert.match(updateNote('0.21.0'), /0\.22\.0 is out \(you have 0\.21\.0\)/);
  assert.equal(updateNote('0.22.0'), null);
  assert.equal(updateNote('0.23.0'), null);

  setUpdateCheck(false);
  assert.equal(updateNote('0.21.0'), null, 'off hides the note too');
});

test('a failed or malformed registry answer is ignored and not retried within the hour', async (t) => {
  inState(t);
  setUpdateCheck(true);
  let calls = 0;
  const boom = async () => {
    calls++;
    throw new Error('offline');
  };
  assert.equal(await checkForUpdate({ fetchFn: boom, now: 5000 }), null);
  assert.equal(await checkForUpdate({ fetchFn: boom, now: 5000 + 60_000 }), null);
  assert.equal(calls, 1);
  const junk = async () => ({ ok: true, json: async () => ({ version: '<script>alert(1)</script>' }) });
  assert.equal(await checkForUpdate({ fetchFn: junk, now: 5000 + 3 * 3600_000 }), null);
  assert.equal(updateNote('0.1.0'), null, 'a malformed version is never shown');
});

test('CLI: update-check is off by default and `rollup` makes no request until it is on', (t) => {
  const sb = sandbox(t);
  const net = join(sb.root, 'network-called');
  const preload = join(sb.root, 'no-network.mjs');
  writeFileSync(
    preload,
    `import {writeFileSync} from 'node:fs'; globalThis.fetch = () => { writeFileSync(${JSON.stringify(net)}, 'called'); throw new Error('No network'); };`,
  );
  const env = { NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` };
  assert.match(sb.run(['update-check']).out, /off/i);
  sb.run(['rollup'], { env });
  assert.equal(existsSync(net), false, 'off: rollup must not touch the network');
  assert.match(sb.run(['update-check', 'on']).out, /once a day/);
  assert.match(sb.run(['update-check']).out, /on/);
  sb.run(['rollup'], { env });
  assert.equal(existsSync(net), true, 'on: the daily rollup asks the registry');
  assert.match(sb.run(['update-check', 'off']).out, /off/i);
  assert.equal(sb.run(['update-check', 'maybe']).code, 1);
});

test('CLI: whatsnew prints release notes and exits 0', (t) => {
  const r = sandbox(t).run(['whatsnew']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\d+\.\d+\.\d+ — \d{4}-\d{2}-\d{2}/);
});

test('the changelog ships in the package and the network use is disclosed', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('CHANGELOG.md'), 'whatsnew reads CHANGELOG.md, so it must be published');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(readme, /registry\.npmjs\.org/, 'the README must name the one host the update check contacts');
  assert.match(readme, /update-check/);
});
