import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installApp } from '../src/app.mjs';

const quiet = () => {};

test('app: not macOS is refused without running anything', () => {
  const errors = [];
  const calls = [];
  const code = installApp({ platform: 'linux', run: (...a) => calls.push(a), error: (m) => errors.push(m), log: quiet });
  assert.equal(code, 1);
  assert.equal(calls.length, 0);
  assert.match(errors[0], /macOS/);
});

test('app: builds with the package version and a private build dir, then opens it', () => {
  const calls = [];
  const logs = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts?.env });
    if (cmd === 'pgrep') return { status: 1 };
    return { status: 0, stdout: 'selftest ok\nInstalled /Users/x/Applications/Limitcast.app (v1 build 2)\n', stderr: '' };
  };
  assert.equal(installApp({ platform: 'darwin', run, log: (m) => logs.push(m), error: quiet }), 0);
  const build = calls[0];
  assert.equal(build.cmd, '/bin/zsh');
  assert.match(build.args[0], /scripts\/build-app\.sh$/);
  assert.match(build.env.LIMITCAST_VERSION, /^\d+\.\d+\.\d+/);
  assert.match(build.env.LIMITCAST_APP_BUILD_DIR, /app-build$/);
  assert.match(build.env.LIMITCAST_APP_DEST, /\/Applications$/);
  assert.deepEqual(logs, ['Installed /Users/x/Applications/Limitcast.app (v1 build 2)']);
  assert.equal(calls.at(-1).cmd, 'open');
});

test('app: a running app is not reopened, and --no-open skips opening', () => {
  const logs = [];
  const run = (cmd) => (cmd === 'pgrep' ? { status: 0 } : { status: 0, stdout: '', stderr: '' });
  assert.equal(installApp({ platform: 'darwin', run, log: (m) => logs.push(m), error: quiet }), 0);
  assert.match(logs[0], /already open/);
  const calls = [];
  const record = (cmd) => {
    calls.push(cmd);
    return { status: 0, stdout: '' };
  };
  installApp({ platform: 'darwin', run: record, open: false, log: quiet, error: quiet });
  assert.deepEqual(calls, ['/bin/zsh']);
});

test('app: a failed build says what is needed and returns 1', () => {
  const errors = [];
  const run = () => ({ status: 1, stdout: '', stderr: 'xcrun: error: invalid active developer path' });
  assert.equal(installApp({ platform: 'darwin', run, log: quiet, error: (m) => errors.push(m) }), 1);
  assert.match(errors[0], /xcode-select --install/);
  assert.match(errors[0], /invalid active developer path/);
});
