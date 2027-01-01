import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { install } from '../src/install.mjs';
import { notifyChanges } from '../src/notify.mjs';
import { promptSpend, sessionCost } from '../src/spend.mjs';
import { withStateLock } from '../src/store.mjs';
import { grokUsage, readUsage } from '../src/usage.mjs';
import { valuePeriod, valueTotals } from '../src/value.mjs';
import { whySessions } from '../src/where.mjs';

const base = mkdtempSync(join(tmpdir(), 'lc-audit-'));
process.env.LIMITCAST_STATE = join(base, 'state');
process.env.XDG_CONFIG_HOME = join(base, 'config');
mkdirSync(process.env.LIMITCAST_STATE, { recursive: true });
const CLI = fileURLToPath(new URL('../bin/limitcast.mjs', import.meta.url));
const dir = () => mkdtempSync(join(base, 'd-'));

const line = (id, extra = {}) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: new Date().toISOString(),
    requestId: id,
    message: { id, model: 'claude-opus-5-6', usage: { input_tokens: 1_000_000, output_tokens: 0 } },
    ...extra,
  });

test('a resumed or forked chat does not count its copied calls twice', async () => {
  const claude = dir();
  mkdirSync(join(claude, 'proj'));
  writeFileSync(join(claude, 'proj', 'first.jsonl'), `${line('a')}\n`);
  writeFileSync(join(claude, 'proj', 'forked.jsonl'), `${line('a')}\n${line('b')}\n`);
  const usage = await readUsage(0, { claude, codex: dir(), grok: dir() });
  assert.equal(usage.length, 2);
  const calls = (await whySessions(claude, 0)).flat();
  assert.equal(calls.length, 2);
  const session = { at: 1000, turns: 2, savedPerTurn: 10, calls: [1000, 2000] };
  const v = { since: 0, sessions: { first: session, forked: { ...session, turns: 3, calls: [1000, 2000, 3000] } }, hits: {}, blocks: {} };
  assert.equal(valueTotals(v).turns, 3);
  assert.equal(valuePeriod(v, 0, 5000).calls, 3);
});

test('raising the session cap brings back its notice', () => {
  const transcript = join(dir(), 's1.jsonl');
  writeFileSync(transcript, `${line('a')}\n`); // $4 at list price
  const hook = { session_id: 's1', transcript_path: transcript };
  assert.equal(promptSpend(hook, 3).hold, true);
  assert.equal(promptSpend(hook, 3), null);
  assert.equal(promptSpend(hook, 4.5).hold, false);
  assert.equal(promptSpend(hook, 3.9).hold, true);
});

test('the spend cap reads a transcript in pieces, across lines longer than one piece', () => {
  const transcript = join(dir(), 's2.jsonl');
  const long = JSON.stringify({ type: 'user', text: 'é'.repeat(300_000) });
  writeFileSync(transcript, `${line('a')}\r\n${long}\n${line('b')}`);
  assert.equal(sessionCost(transcript).usd, 8);
});

test('reinstall keeps a wrapped status line and refreshes a plain one', () => {
  const root = dir();
  const path = join(root, 'settings.json');
  const opts = { path, codexPath: join(root, 'none', 'hooks.json'), grokDir: join(root, 'grok') };
  const run = (command) => {
    writeFileSync(path, JSON.stringify({ statusLine: { type: 'command', command } }));
    install({ ...opts, self: '/bin/sh /s/limitcast-hook.sh' });
    return JSON.parse(readFileSync(path, 'utf8')).statusLine.command;
  };
  const wrapped = "adapter sh -c '/old/node /old/limitcast.mjs statusline'";
  assert.equal(run(wrapped), wrapped);
  assert.equal(run("'/old dir/node' /old/limitcast.mjs statusline -- sh -c x"), '/bin/sh /s/limitcast-hook.sh statusline -- sh -c x');
});

test('reinstall leaves your Codex hook in its place', () => {
  const root = dir();
  const codexPath = join(root, 'codex', 'hooks.json');
  mkdirSync(join(root, 'codex'));
  const ours = { matcher: 'view_image', hooks: [{ type: 'command', command: '/bin/sh /s/limitcast-hook.sh tool-limit --src codex' }] };
  const yours = { matcher: 'x', hooks: [{ type: 'command', command: 'mine' }] };
  writeFileSync(codexPath, JSON.stringify({ hooks: { PreToolUse: [ours, yours] } }));
  install({ path: join(root, 'settings.json'), codexPath, grokDir: join(root, 'grok'), alerts: true, self: '/bin/sh /s/limitcast-hook.sh' });
  assert.deepEqual(JSON.parse(readFileSync(codexPath, 'utf8')).hooks.PreToolUse[1], yours);
});

test('install writes through a linked settings file and keeps the link', (t) => {
  const root = dir();
  const target = join(root, 'dotfiles.json');
  const path = join(root, 'settings.json');
  writeFileSync(target, '{"model":"opus"}');
  try {
    symlinkSync(target, path);
  } catch {
    return t.skip('cannot create symlinks here');
  }
  install({ path, codexPath: join(root, 'none', 'hooks.json'), grokDir: join(root, 'grok'), self: '/bin/sh /s/limitcast-hook.sh' });
  assert.ok(lstatSync(path).isSymbolicLink());
  assert.match(readFileSync(target, 'utf8'), /statusline/);
});

test('sessions checking at once send one notification', () => {
  const rows = [{ src: 'claude', win: '5h', verdict: 'NEAR', pct: 96, reset: Date.now() + 3600_000 }];
  const sent = [];
  const deliver = (m) => {
    sent.push(m);
    // A second session checking while the first one is sending must already see it as sent.
    if (sent.length === 1) notifyChanges(rows, String, deliver);
  };
  notifyChanges(rows, String, deliver);
  assert.equal(sent.length, 1);
});

test('a lock whose process id was reused is dropped once it is old', () => {
  const lock = join(process.env.LIMITCAST_STATE, 'config.json.lock');
  const owner = join(lock, `${process.pid}-deadbeef`);
  mkdirSync(lock);
  writeFileSync(owner, '');
  const old = new Date(Date.now() - 10 * 60_000);
  utimesSync(owner, old, old);
  assert.equal(
    withStateLock(() => 'ran'),
    'ran',
  );
});

test('a Grok turn with several models and no recorded cost is priced model by model', () => {
  const part = { inputTokens: 100, outputTokens: 10, modelCalls: 1 };
  const turn = { endedAt: new Date().toISOString(), inputTokens: 200, outputTokens: 20, modelUsage: { 'grok-4.7': part, 'grok-build-0.1': part } };
  assert.deepEqual(
    grokUsage({ turns: [turn] }, 's', 'p').map((u) => u.model),
    ['grok-4.7', 'grok-build-0.1'],
  );
  assert.equal(grokUsage({ turns: [{ ...turn, costUsdTicks: 5 }] }, 's', 'p').length, 1);
});

test('plan --days rejects a value that is not a number', () => {
  assert.throws(() =>
    execFileSync(process.execPath, [CLI, 'plan', '--days', 'abc'], { stdio: 'pipe', env: { ...process.env, CLAUDE_CONFIG_DIR: dir() } }),
  );
});
