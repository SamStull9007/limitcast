import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

export function shellPath() {
  if (process.platform !== 'win32') return '/bin/sh';
  const candidates = [process.env.CLAUDE_CODE_GIT_BASH_PATH];
  try {
    const git = execFileSync('where.exe', ['git'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0];
    candidates.push(join(dirname(git), '..', 'bin', 'bash.exe'));
  } catch {
    // Git may be installed without its cmd directory on PATH.
  }
  for (const root of [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
  ])
    if (root) candidates.push(join(root, 'Git', 'bin', 'bash.exe'));
  const bash = candidates.find((path) => path && existsSync(path));
  if (!bash) throw new Error('Windows hooks require Git for Windows. Install it, or set CLAUDE_CODE_GIT_BASH_PATH to bash.exe, then retry.');
  return bash;
}

export const shellPathname = (path) => (process.platform === 'win32' ? path.replace(/\\/g, '/') : path);
export const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

// Our launcher, script or binary directly followed by a subcommand. A user's path that only contains the name is not ours.
const OURS =
  /(?:^|[\s'"/\\])limitcast(?:-hook\.sh|\.mjs|\.cmd|\.exe|@[\w.-]+)?['"\\]*\s+(statusline|guard|run-budget|prompt-check|subagent-receipt|drift --hook|tool-check|tool-limit|codex-notify|_optimize-hook)(?![\w.-])/g;

/** True when the command invokes limitcast (with `sub`, that subcommand). */
export const runsLimitcast = (command, sub) => typeof command === 'string' && [...command.matchAll(OURS)].some((m) => !sub || m[1] === sub);

/** Bash runs npm shims on Windows without interpolating their arguments into shell code. */
export function hostCommand(command, args) {
  if (process.platform !== 'win32') return [command, args];
  // Git Bash prepends its own Git to PATH; resolve the caller's executable before entering that shell.
  if (!isAbsolute(command)) {
    const extensions = ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').toLowerCase().split(';')];
    command =
      (process.env.PATH ?? '')
        .split(delimiter)
        .flatMap((dir) => extensions.map((ext) => join(dir, command + ext)))
        .find(existsSync) ?? command;
  }
  if (/\.(?:exe|com)$/i.test(command)) return [command, args];
  return [shellPath(), ['-c', 'exec "$@"', '--', shellPathname(command), ...args]];
}
