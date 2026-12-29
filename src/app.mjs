// @ts-check
// macOS app: build Limitcast.app from the sources shipped in this package and install it under Applications.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDir } from './store.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The version of the installed Limitcast.app, or null when it is not installed. */
export function installedAppVersion(home = homedir(), apps = ['/Applications']) {
  for (const dir of [join(home, 'Applications'), ...apps]) {
    try {
      const plist = readFileSync(join(dir, 'Limitcast.app', 'Contents', 'Info.plist'), 'utf8');
      const v = plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/);
      if (v) return v[1];
    } catch {
      /* not installed here */
    }
  }
  return null;
}

/** `doctor` note when the app was built from an older limitcast than the one running. Brew and npm upgrades do not rebuild it. */
export function appNote(version, { platform = process.platform, installed = installedAppVersion } = {}) {
  if (platform !== 'darwin') return null;
  const app = installed();
  if (!app || app === version) return null;
  return `The Mac app is ${app} and limitcast is ${version}. Run limitcast app to update the app.`;
}

/**
 * Build and install the app, then open it (restarting it if it was open, so you get the new build). The build needs
 * the Swift compiler from the Xcode command line tools.
 * @param {{ platform?: string, run?: typeof spawnSync, open?: boolean, log?: (m: string) => void, error?: (m: string) => void }} [opts]
 * @returns {number} the exit code
 */
export function installApp({ platform = process.platform, run = spawnSync, open = true, log = console.log, error = console.error } = {}) {
  if (platform !== 'darwin') {
    error('The Limitcast app is for macOS. Open the dashboard in a browser with limitcast results --html.');
    return 1;
  }
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const env = {
    ...process.env,
    LIMITCAST_VERSION: version,
    LIMITCAST_APP_BUILD_DIR: join(stateDir(), 'app-build'),
    LIMITCAST_APP_DEST: `${join(homedir(), 'Applications')}:/Applications`,
    LIMITCAST_APP_CLI: join(root, 'bin', 'limitcast.mjs'),
    LIMITCAST_APP_NODE: process.execPath,
  };
  const built = run('/bin/zsh', [join(root, 'scripts', 'build-app.sh')], { env, encoding: 'utf8' });
  if (built.status !== 0) {
    const tail = `${built.stdout ?? ''}${built.stderr ?? ''}`.trim().split('\n').slice(-6).join('\n');
    error(`Could not build the app. It needs the Xcode command line tools: xcode-select --install\n${tail}`);
    return 1;
  }
  const lines = String(built.stdout).split('\n');
  for (const line of lines) if (line.startsWith('Installed ') || line.startsWith('Could not') || line.startsWith('selftest: Node')) log(line);
  const installed = lines.find((l) => l.startsWith('Installed '))?.match(/^Installed (.+?) \(v/)?.[1];
  if (!installed) {
    error('Built the app but could not install it under ~/Applications or /Applications. Check that you can write to one of them.');
    return 1;
  }
  if (!open) return 0;
  const isRunning = () => run('pgrep', ['-x', 'Limitcast'], { encoding: 'utf8' }).status === 0;
  if (isRunning()) {
    run('pkill', ['-x', 'Limitcast'], { stdio: 'ignore' });
    for (let i = 0; i < 20 && isRunning(); i++) run('sleep', ['0.25'], { stdio: 'ignore' });
    log('Restarted Limitcast on the new build.');
  }
  run('open', [installed], { stdio: 'ignore' });
  return 0;
}
