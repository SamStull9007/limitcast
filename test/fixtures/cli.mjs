import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../../bin/limitcast.mjs', import.meta.url));

/**
 * A throwaway home for CLI tests: every tool directory points inside it, so a test never reads or writes the real ~/.claude.
 * @param {import('node:test').TestContext} t
 */
export function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'lc-cli-'));
  // `statusline` starts a detached daily rollup that may still be writing here; retry until it lets go.
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    LIMITCAST_STATE: join(root, 'state'),
    XDG_CONFIG_HOME: join(root, 'config'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    CODEX_HOME: join(root, 'codex'),
    GROK_HOME: join(root, 'grok'),
  };
  mkdirSync(env.LIMITCAST_STATE, { recursive: true });
  /** @param {string[]} args @param {{input?:string, env?:Record<string,string>}} [opt] */
  const run = (args, opt = {}) => {
    const r = spawnSync(process.execPath, [bin, ...args], { env: { ...env, ...opt.env }, input: opt.input, encoding: 'utf8' });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  /** One Claude Code transcript with assistant messages: [{t, model, input, output, cacheRead?, cacheWrite?, cwd?}]. */
  const transcript = (/** @type {string} */ project, /** @type {any[]} */ calls, session = 'sess-1') => {
    const dir = join(env.CLAUDE_CONFIG_DIR, 'projects', project);
    mkdirSync(dir, { recursive: true });
    const lines = calls.map((c, i) =>
      JSON.stringify({
        type: 'assistant',
        timestamp: new Date(c.t).toISOString(),
        cwd: c.cwd ?? `/work/${project}`,
        requestId: `r${i}`,
        message: {
          id: `m${i}`,
          model: c.model,
          usage: {
            input_tokens: c.input,
            output_tokens: c.output,
            cache_read_input_tokens: c.cacheRead ?? 0,
            cache_creation_input_tokens: c.cacheWrite ?? 0,
          },
        },
      }),
    );
    const file = join(dir, `${session}.jsonl`);
    writeFileSync(file, `${lines.join('\n')}\n`);
    return file;
  };
  return { root, env, run, transcript };
}
