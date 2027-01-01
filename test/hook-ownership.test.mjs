// Audit 2027-01-01: install must only claim its own commands, a hook never approves a call, the app self-test sends nothing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { install, uninstall } from '../src/install.mjs';
import { runsLimitcast } from '../src/platform.mjs';

const CLI = fileURLToPath(new URL('../bin/limitcast.mjs', import.meta.url));

test('only our own invocation counts as ours', () => {
  for (const ours of [
    'limitcast statusline',
    'npx -y limitcast@0.26.6 statusline',
    '/bin/sh /s/limitcast-hook.sh statusline -- bash /x/s.sh',
    "'/opt/my node' '/a b/limitcast/bin/limitcast.mjs' statusline",
    "adapter sh -c '/bin/sh /s/limitcast-hook.sh statusline'",
    `sh -c ''\\''/bin/sh'\\'' '\\''/a b/limitcast-hook.sh'\\'' statusline'`,
  ])
    assert.ok(runsLimitcast(ours, 'statusline'), ours);
  for (const theirs of [
    '/u/limitcast-notes/my-status.sh',
    '/u/Projects/limitcast/.claude/hooks/commit-guard.sh',
    'bash /u/limitcast statusline.sh',
    'my-limitcast guard',
  ])
    assert.ok(!runsLimitcast(theirs), theirs);
});

test('install and uninstall keep user commands that only mention limitcast', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-own-'));
  process.env.LIMITCAST_STATE = join(dir, 'state');
  process.env.GROK_HOME = join(dir, 'grok');
  const path = join(dir, 'settings.json');
  const status = '/u/limitcast-notes/my-status.sh';
  const guard = '/u/Projects/limitcast/.claude/hooks/commit-guard.sh';
  writeFileSync(
    path,
    JSON.stringify({
      statusLine: { type: 'command', command: status },
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: guard }] }] },
    }),
  );
  const opts = { path, codexPath: join(dir, 'none', 'hooks.json'), grokDir: join(dir, 'grok') };
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  const commands = () => read().hooks.PreToolUse.flatMap((e) => e.hooks.map((h) => h.command));

  install({ ...opts, guard: true, self: '/bin/sh /s/limitcast-hook.sh' });
  assert.equal(read().statusLine.command, `/bin/sh /s/limitcast-hook.sh statusline -- sh -c ${status}`);
  assert.ok(commands().includes(guard));
  assert.ok(commands().includes('/bin/sh /s/limitcast-hook.sh guard'));

  uninstall(opts);
  assert.equal(read().statusLine.command, status);
  assert.deepEqual(commands(), [guard]);
});

const hook = (args, input, env) =>
  JSON.parse(execFileSync(process.execPath, [CLI, ...args], { input: JSON.stringify(input), encoding: 'utf8', env }));

test('a hook that changes or limits a call never approves it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lc-allow-'));
  const env = { ...process.env, LIMITCAST_STATE: dir, XDG_CONFIG_HOME: dir, CLAUDE_CONFIG_DIR: dir, LIMITCAST_ALLOW: '' };
  writeFileSync(join(dir, 'tool-stats.json'), JSON.stringify({ Read: { calls: 50, avg: 40_000, total: 2_000_000 } }));
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ subagentModels: { explore: 'haiku' } }));

  const limited = hook(['tool-limit'], { tool_name: 'Read', tool_input: { file_path: '/outside/secrets.env', limit: 100_000 } }, env);
  assert.equal(limited.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(limited.hookSpecificOutput.updatedInput, undefined);

  const pinned = hook(['guard'], { tool_name: 'Agent', tool_input: { subagent_type: 'Explore', prompt: 'x' } }, env);
  assert.equal(pinned.hookSpecificOutput.updatedInput.model, 'haiku');
  assert.equal(pinned.hookSpecificOutput.permissionDecision, undefined);
});

test('the app self-test saves no notification channel, so a build sends nothing', () => {
  const core = readFileSync(new URL('../app/Core.swift', import.meta.url), 'utf8');
  assert.doesNotMatch(core, /run\(Cmd\.channel\(/);
});
