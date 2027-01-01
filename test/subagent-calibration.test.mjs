import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CALIB_VERSION, dropStaleCalibration } from '../src/calibrate.mjs';
import { readUsage } from '../src/usage.mjs';

const line = (id, side) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: new Date().toISOString(),
    sessionId: 'parent',
    isSidechain: side,
    requestId: id,
    message: { id, model: 'claude-opus-5-6', usage: { input_tokens: 10, output_tokens: 5 } },
  });

test('a Claude subagent transcript counts under the session that spawned it', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'lc-sub-'));
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(base, 'config'); // readUsage saves its cache there
  t.after(() => {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
    rmSync(base, { recursive: true, force: true });
  });
  const claude = join(base, 'claude');
  const sub = join(claude, 'proj', 'parent', 'subagents', 'workflows', 'wf_1');
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(claude, 'proj', 'parent.jsonl'), line('main', false));
  writeFileSync(join(sub, 'agent-a1.jsonl'), line('child', true));

  const usage = await readUsage(0, { claude, codex: join(base, 'none'), grok: join(base, 'none') });
  assert.deepEqual(
    usage.map((u) => [u.session, u.sidechain]).sort(),
    [
      ['parent', false],
      ['parent', true],
    ],
  );
});

test('calibrations made without subagent tokens are dropped once', () => {
  const calib = { fresh: 9, read: 0.1, n: 40, at: 1 };
  const v = { sessions: {}, calib, calibHistory: [calib], limitChange: { from: 1, to: 2, at: 1 } };
  dropStaleCalibration(v);
  assert.deepEqual(v, { sessions: {}, calibVersion: CALIB_VERSION });
  v.calib = calib;
  dropStaleCalibration(v);
  assert.equal(v.calib, calib);
});
