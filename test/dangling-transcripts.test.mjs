import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { newest } from '../src/formats.mjs';
import { jsonlFiles } from '../src/usage.mjs';

// Claude Code can leave a symlink to a transcript that no longer exists; a scan must skip it.
function withDanglingLink(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lc-dangling-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'proj', 'subagents'), { recursive: true });
  const good = join(dir, 'proj', 'a.jsonl');
  writeFileSync(good, '{}\n');
  try {
    symlinkSync(join(dir, 'gone.jsonl'), join(dir, 'proj', 'subagents', 'agent-x.jsonl'));
  } catch {
    return null; // symlinks need privileges on some Windows setups
  }
  return { dir, good };
}

test('jsonlFiles skips a dangling transcript symlink instead of crashing', (t) => {
  const f = withDanglingLink(t);
  if (!f) return t.skip('cannot create symlinks here');
  assert.deepEqual(
    jsonlFiles(f.dir, 0, () => true),
    [f.good],
  );
});

test('newest ignores a dangling symlink and still finds the latest real file', (t) => {
  const f = withDanglingLink(t);
  if (!f) return t.skip('cannot create symlinks here');
  assert.equal(
    newest(f.dir, (n) => n.endsWith('.jsonl')),
    f.good,
  );
});
