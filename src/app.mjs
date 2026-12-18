// @ts-check
// macOS app: build Limitcast.app from the sources shipped in this package and install it under Applications.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateDir } from './store.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Build and install the app, then open it. The build needs the Swift compiler from the Xcode command line tools.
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
  };
  const built = run('/bin/zsh', [join(root, 'scripts', 'build-app.sh')], { env, encoding: 'utf8' });
  if (built.status !== 0) {
    const tail = `${built.stdout ?? ''}${built.stderr ?? ''}`.trim().split('\n').slice(-6).join('\n');
    error(`Could not build the app. It needs the Xcode command line tools: xcode-select --install\n${tail}`);
    return 1;
  }
  for (const line of String(built.stdout).split('\n')) if (line.startsWith('Installed ') || line.startsWith('Could not')) log(line);
  if (!open) return 0;
  const running = run('pgrep', ['-x', 'Limitcast'], { encoding: 'utf8' }).status === 0;
  if (running) log('Limitcast is already open. Quit it and open it again to use this build.');
  else run('open', ['-a', join(homedir(), 'Applications', 'Limitcast.app')], { stdio: 'ignore' });
  return 0;
}
