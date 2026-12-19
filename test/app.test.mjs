import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appNote, installApp, installedAppVersion } from '../src/app.mjs';

const quiet = () => {};
const built = 'selftest ok\nInstalled ~/Applications/Limitcast.app (v1 build 2)\nInstalled /Applications/Limitcast.app (v1 build 2)\n';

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
    return { status: 0, stdout: built, stderr: '' };
  };
  assert.equal(installApp({ platform: 'darwin', run, log: (m) => logs.push(m), error: quiet }), 0);
  const build = calls[0];
  assert.equal(build.cmd, '/bin/zsh');
  assert.match(build.args[0], /scripts[\\/]build-app\.sh$/);
  assert.match(build.env.LIMITCAST_VERSION, /^\d+\.\d+\.\d+/);
  assert.match(build.env.LIMITCAST_APP_BUILD_DIR, /app-build$/);
  assert.match(build.env.LIMITCAST_APP_DEST, /[\\/]Applications$/);
  assert.deepEqual(logs, ['Installed ~/Applications/Limitcast.app (v1 build 2)', 'Installed /Applications/Limitcast.app (v1 build 2)']);
  assert.deepEqual(calls.at(-1), { cmd: 'open', args: ['~/Applications/Limitcast.app'], env: undefined });
  assert.equal(
    calls.some((c) => c.cmd === 'pkill'),
    false,
  );
});

test('app: a running app is quit and reopened on the new build', () => {
  const calls = [];
  const logs = [];
  let alive = 3; // pgrep says running three times, then gone
  const run = (cmd) => {
    calls.push(cmd);
    if (cmd === 'pgrep') return { status: alive-- > 0 ? 0 : 1 };
    return { status: 0, stdout: built, stderr: '' };
  };
  assert.equal(installApp({ platform: 'darwin', run, log: (m) => logs.push(m), error: quiet }), 0);
  assert.ok(calls.indexOf('pkill') < calls.lastIndexOf('open'), 'quit before open');
  assert.match(logs.at(-1), /Restarted/);
});

test('app: --no-open installs and leaves a running app alone', () => {
  const calls = [];
  const record = (cmd) => {
    calls.push(cmd);
    return { status: 0, stdout: built };
  };
  assert.equal(installApp({ platform: 'darwin', run: record, open: false, log: quiet, error: quiet }), 0);
  assert.deepEqual(calls, ['/bin/zsh']);
});

test('app: a failed build says what is needed and returns 1', () => {
  const errors = [];
  const run = () => ({ status: 1, stdout: '', stderr: 'xcrun: error: invalid active developer path' });
  assert.equal(installApp({ platform: 'darwin', run, log: quiet, error: (m) => errors.push(m) }), 1);
  assert.match(errors[0], /xcode-select --install/);
  assert.match(errors[0], /invalid active developer path/);
});

test('app: a build that could not be installed anywhere fails instead of opening nothing', () => {
  const errors = [];
  const calls = [];
  const run = (cmd) => {
    calls.push(cmd);
    return { status: 0, stdout: 'selftest ok\nCould not update ~/Applications/Limitcast.app\nCould not update /Applications/Limitcast.app\n' };
  };
  assert.equal(installApp({ platform: 'darwin', run, log: quiet, error: (m) => errors.push(m) }), 1);
  assert.match(errors[0], /could not install/);
  assert.deepEqual(calls, ['/bin/zsh']);
});

test('app: the installed version is read from the bundle, and doctor says when it is behind', () => {
  const home = mkdtempSync(join(tmpdir(), 'lc-app-'));
  assert.equal(installedAppVersion(home, []), null);
  assert.equal(appNote('1.0.0', { platform: 'darwin', installed: () => null }), null);
  const dir = join(home, 'Applications', 'Limitcast.app', 'Contents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Info.plist'), '<dict><key>CFBundleShortVersionString</key><string>0.26.0</string></dict>');
  assert.equal(installedAppVersion(home, []), '0.26.0');
  assert.equal(appNote('0.26.0', { platform: 'darwin', installed: () => '0.26.0' }), null);
  assert.match(appNote('0.27.0', { platform: 'darwin', installed: () => '0.26.0' }), /app is 0\.26\.0 and limitcast is 0\.27\.0.*limitcast app/);
  assert.equal(appNote('0.27.0', { platform: 'linux', installed: () => '0.26.0' }), null);
});
