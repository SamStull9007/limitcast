import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { largePrompt, warningStep } from '../src/cold.mjs';
import { grokPromptHold, setGrokBudget } from '../src/grok.mjs';
import { install, readSettings } from '../src/install.mjs';
import { getRunCap, runCapReason, setRunCap } from '../src/subagents.mjs';
import { readFits, TOOL_LIMIT_MATCHER, toolLimitDecision } from '../src/toollimit.mjs';
import { attribute, jobsReport, leanBaseline, leanReport } from '../src/where.mjs';

const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const bin = fileURLToPath(new URL('../bin/limitcast.mjs', import.meta.url));
const TICKS = 10_000_000_000;
const fat = { avg: 7700, calls: 12 };
const readStats = { Read: fat };

process.env.LIMITCAST_STATE = tmp('lc-cut-root-');
process.env.XDG_CONFIG_HOME = tmp('lc-cut-xdg0-');
process.env.CLAUDE_CONFIG_DIR = tmp('lc-cut-cc0-');
process.env.CODEX_HOME = tmp('lc-cut-cx0-');
process.env.GROK_HOME = tmp('lc-cut-gk0-');
delete process.env.LIMITCAST_ALLOW;

const isolated = () => {
  const state = tmp('lc-cut-state-');
  const env = {
    ...process.env,
    LIMITCAST_STATE: state,
    XDG_CONFIG_HOME: tmp('lc-cut-xdg-'),
    XDG_STATE_HOME: tmp('lc-cut-xds-'),
    CLAUDE_CONFIG_DIR: tmp('lc-cut-claude-'),
    CODEX_HOME: tmp('lc-cut-codex-'),
    GROK_HOME: tmp('lc-cut-grok-'),
    HOME: tmp('lc-cut-home-'),
  };
  delete env.LIMITCAST_ALLOW;
  return { state, env };
};
const run = (args, env, input) => spawnSync(process.execPath, [bin, ...args], { env, input, encoding: 'utf8' });
const lines = (n, line = 'hello') => `${Array.from({ length: n }, () => line).join('\n')}\n`;

test.describe('token cuts', { concurrency: 1 }, () => {
  test('a short Read is allowed; a long or missing file is still held', () => {
    const dir = tmp('lc-cut-read-');
    const small = join(dir, 'small.js');
    const long = join(dir, 'long.js');
    const wide = join(dir, 'wide.js');
    writeFileSync(small, lines(20));
    writeFileSync(long, lines(5000));
    writeFileSync(wide, 'x'.repeat(40_000));
    assert.equal(readFits(small), true);
    assert.equal(readFits(long), false);
    assert.equal(readFits(wide), false);
    assert.equal(readFits(join(dir, 'missing.js')), false);
    assert.equal(toolLimitDecision('Read', { file_path: small, limit: 900 }, readStats), null);
    assert.match(toolLimitDecision('Read', { file_path: long }, readStats).deny, /offset and limit/);
    assert.match(toolLimitDecision('Read', { file_path: wide }, readStats).deny, /offset and limit/);
    assert.match(toolLimitDecision('Read', { file_path: join(dir, 'missing.js') }, readStats).deny, /offset and limit/);
    assert.equal(toolLimitDecision('Read', { file_path: join(dir, 'missing.js'), limit: 900 }, readStats).updatedInput.limit, 400);
  });

  test('the live tool-limit matcher fires for HubSpot search/query and not for other MCP', () => {
    const re = new RegExp(`^(?:${TOOL_LIMIT_MATCHER})$`);
    assert.equal(re.test('Read'), true);
    assert.equal(re.test('Grep'), true);
    assert.equal(re.test('mcp__claude_ai_HubSpot__search_crm_objects'), true);
    assert.equal(re.test('mcp__claude_ai_HubSpot__query_crm_data'), true);
    assert.equal(re.test('hubspot__search_crm_objects'), true);
    assert.equal(re.test('mcp__user-HubSpot-xai__search_crm_objects'), true);
    assert.equal(re.test('mcp__claude_ai_HubSpot__manage_crm_objects'), false);
    assert.equal(re.test('mcp__billing__search'), false);
    assert.equal(re.test('Bash'), false);
  });

  test('install --alerts upgrades a Read|Grep tool-limit matcher to include HubSpot', () => {
    const dir = tmp('lc-cut-match-');
    const path = join(dir, 'settings.json');
    writeFileSync(
      path,
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher: 'Read|Grep', hooks: [{ type: 'command', command: '/x/limitcast tool-limit', timeout: 10 }] }],
        },
      }),
    );
    install({ guard: false, alerts: true, path, codexPath: join(dir, 'codex', 'hooks.json'), self: '/x/limitcast' });
    assert.match(readSettings(path).hooks.PreToolUse.find((h) => h.hooks[0].command.includes('tool-limit')).matcher, /query_crm_data/);
  });

  test('HubSpot search and query pages are capped; other MCP tools are left alone', () => {
    const stats = { 'mcp:claude_ai_HubSpot': fat, 'mcp:hubspot': fat, 'mcp:billing': fat };
    const search = 'mcp__claude_ai_HubSpot__search_crm_objects';
    assert.match(toolLimitDecision(search, {}, stats).deny, /no limit/);
    assert.equal(toolLimitDecision(search, { limit: 20 }, stats), null);
    assert.equal(toolLimitDecision(search, { limit: 100 }, stats), null);
    assert.equal(toolLimitDecision(search, { limit: 500 }, stats).updatedInput.limit, 100);
    const held = toolLimitDecision(search, { limit: 500 }, stats, { rewrite: false });
    assert.match(held.deny, /asked for 500/);
    assert.equal(held.updatedInput, undefined);
    assert.equal(toolLimitDecision('mcp__claude_ai_HubSpot__query_crm_data', { sql: 'SELECT id FROM deals LIMIT 10' }, stats), null);
    assert.equal(toolLimitDecision('mcp__claude_ai_HubSpot__search_properties', { objectType: 'DEAL' }, stats), null);
    assert.equal(toolLimitDecision('mcp__claude_ai_HubSpot__search_other', { limit: 500 }, stats).updatedInput.limit, 100);
    assert.equal(toolLimitDecision('mcp__claude_ai_HubSpot__manage_crm_objects', { limit: 900 }, stats), null);
    assert.equal(toolLimitDecision('mcp__claude_ai_HubSpot__get_crm_objects', {}, stats), null);
    assert.equal(toolLimitDecision('mcp__claude_ai_HubSpot__search', { limit: 900 }, stats), null);
    assert.equal(toolLimitDecision('mcp__billing__search', { query: { first: 900 } }, stats), null);
    assert.match(toolLimitDecision('hubspot__search_crm_objects', {}, stats, { host: 'grok' }).deny, /no limit/);
    assert.equal(toolLimitDecision('hubspot__manage_crm_objects', { limit: 500 }, stats, { host: 'grok' }), null);
  });

  test('view_image is denied when its results are fat, and is not rewritten', () => {
    assert.equal(toolLimitDecision('view_image', { path: 'a.png' }, { view_image: { avg: 80_000, calls: 2 } }), null);
    const dir = tmp('lc-cut-image-');
    writeFileSync(join(dir, 'big.png'), Buffer.alloc(300_000));
    writeFileSync(join(dir, 'small.png'), Buffer.alloc(1_000));
    const imageStats = { view_image: { avg: 67_000, calls: 12 } };
    assert.equal(toolLimitDecision('view_image', { path: 'small.png' }, imageStats, { host: 'codex', cwd: dir }), null);
    assert.equal(toolLimitDecision('view_image', { path: 'missing.png' }, imageStats, { host: 'codex', cwd: dir }), null);
    const denied = toolLimitDecision(
      'view_image',
      { path: join(dir, 'big.png'), limit: 1 },
      { view_image: { avg: 67_000, calls: 12 } },
      { host: 'codex', rewrite: false },
    );
    assert.match(denied.deny, /smaller image/);
    assert.equal(denied.updatedInput, undefined);
  });

  test('a large paste is held once; a short prompt, a task note, and /compact are not', () => {
    assert.equal(largePrompt('continue'), null);
    assert.equal(largePrompt('<task-notification>done</task-notification>'), null);
    assert.equal(largePrompt('/compact now'), null);
    assert.equal(largePrompt('/clear'), null);
    const big = largePrompt('x'.repeat(120_000));
    assert.equal(big.tokens, 30_000);
    const { env } = isolated();
    const prompt = JSON.stringify({ session_id: 'p1', prompt: 'y'.repeat(120_000) });
    const first = JSON.parse(run(['prompt-check'], env, prompt).stdout);
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /30k tokens/);
    assert.equal(run(['prompt-check'], env, prompt).stdout, '');
  });

  test('the same cold context is held twice, then the third send goes through', () => {
    process.env.LIMITCAST_STATE = tmp('lc-cut-cold-');
    assert.equal(warningStep('s', 5), 1);
    assert.equal(warningStep('s', 5), 2);
    assert.equal(warningStep('s', 5), 0);
    assert.equal(warningStep('s', 6), 1);
    const { env } = isolated();
    const tr = join(tmp('lc-cut-tr-'), 's.jsonl');
    const old = new Date(Date.now() - 90 * 60_000).toISOString();
    writeFileSync(tr, `${JSON.stringify({ timestamp: old, message: { usage: { input_tokens: 10, cache_read_input_tokens: 250_000 } } })}\n`);
    const prompt = JSON.stringify({ session_id: 'cold', transcript_path: tr, prompt: 'continue' });
    const first = JSON.parse(run(['prompt-check'], env, prompt).stdout);
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /idle for 90 minutes/);
    const second = JSON.parse(run(['prompt-check'], env, prompt).stdout);
    assert.equal(second.decision, 'block');
    assert.match(second.reason, /still re-sends 250k tokens/);
    assert.match(second.reason, /\/compact/);
    assert.equal(run(['prompt-check'], env, prompt).stdout, '');
  });

  test('a subagent past the run cap is stopped; the parent session is not', () => {
    const { state, env } = isolated();
    process.env.LIMITCAST_STATE = state;
    const dir = tmp('lc-cut-sub-');
    const child = join(dir, 'subagents', 'agent.jsonl');
    const parent = join(dir, 'parent.jsonl');
    mkdirSync(join(dir, 'subagents'));
    const usage = (n) => JSON.stringify({ message: { id: 'm', usage: { input_tokens: n } } });
    writeFileSync(child, `${usage(1000)}\n`);
    writeFileSync(parent, `${usage(9_000_000)}\n`);
    assert.equal(runCapReason(parent, 200_000), null);
    assert.equal(runCapReason(child, 200_000), null);
    writeFileSync(child, `${usage(250_000)}\n`);
    assert.match(runCapReason(child, 200_000), /past your 200k cap/);
    assert.match(run(['budget', 'run'], env).stdout, /No per-run token cap/);
    assert.equal(run(['budget', 'run', '999'], env).status, 1);
    assert.equal(getRunCap(), null);
    assert.match(run(['budget', 'run', '200000'], env).stdout, /Per-run cap: 200000/);
    assert.equal(JSON.parse(readFileSync(join(state, 'config.json'), 'utf8')).subagentRunTokens, 200000);
    const hook = (path) => JSON.stringify({ session_id: 's', transcript_path: path, tool_name: 'Bash', tool_input: { command: 'ls' } });
    const denied = JSON.parse(run(['run-budget'], env, hook(child)).stdout);
    assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(denied.hookSpecificOutput.permissionDecisionReason, /parent needs user approval to change or bypass the cap/);
    assert.equal(run(['run-budget'], env, hook(parent)).stdout, '');
    const viaTool = JSON.parse(run(['tool-limit'], env, hook(child)).stdout);
    assert.equal(viaTool.hookSpecificOutput.permissionDecisionReason, denied.hookSpecificOutput.permissionDecisionReason);
    assert.equal(run(['run-budget'], { ...env, LIMITCAST_ALLOW: '1' }, hook(child)).stdout, '');
    assert.match(run(['budget', 'run', 'off'], env).stdout, /No per-run token cap/);
    assert.equal(getRunCap(), null);
    setRunCap(200_000);
    assert.equal(getRunCap(), 200_000);
  });

  test('Grok holds once when the session is past the 5-hour dollar cap', () => {
    const home = tmp('lc-cut-grok-');
    const root = join(home, 'sessions');
    const sid = '01over';
    const dir = join(root, 'proj', sid);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'usage.json'),
      JSON.stringify({
        sessionId: sid,
        turns: [{ endedAt: new Date().toISOString(), costUsdTicks: 50 * TICKS }],
      }),
    );
    const hook = { sessionId: sid, prompt: 'continue', transcriptPath: join(dir, 'session.jsonl') };
    process.env.LIMITCAST_STATE = tmp('lc-cut-grok-state-');
    assert.equal(grokPromptHold(hook, Date.now(), root), null);
    setGrokBudget(40);
    const held = grokPromptHold(hook, Date.now(), root);
    assert.equal(held.hold, true);
    assert.match(held.message, /\$50\.00/);
    assert.match(held.message, /\$40/);
    assert.equal(grokPromptHold(hook, Date.now(), root), null);
    const quiet = tmp('lc-cut-grok-quiet-');
    const quietDir = join(quiet, 'sessions', 'proj', '01under');
    mkdirSync(quietDir, { recursive: true });
    writeFileSync(join(quietDir, 'usage.json'), JSON.stringify({ turns: [{ endedAt: new Date().toISOString(), costUsdTicks: 10 * TICKS }] }));
    process.env.LIMITCAST_STATE = tmp('lc-cut-grok-under-');
    setGrokBudget(40);
    assert.equal(
      grokPromptHold({ sessionId: '01under', transcriptPath: join(quietDir, 'session.jsonl') }, Date.now(), join(quiet, 'sessions')),
      null,
    );

    const { env } = isolated();
    env.GROK_HOME = home;
    assert.match(run(['budget', 'grok', '40'], env).stdout, /\$40/);
    const payload = JSON.stringify({ sessionId: sid, prompt: 'continue', transcriptPath: join(dir, 'session.jsonl') });
    const first = JSON.parse(run(['prompt-check', '--src', 'grok'], env, payload).stdout);
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /fresh session/);
    assert.equal(run(['prompt-check', '--src', 'grok'], env, payload).stdout, '');
  });

  test('jobs lean prints the launch line and compares a later start with the saved size', () => {
    const start = {
      t: 1,
      tokens: 30_000,
      size: 40_000,
      calls: 2,
      prompt: 'Update the canvas',
      project: '/p',
      entry: 'sdk-cli',
      tools: ['mcp:claude_ai_HubSpot', 'Read'],
      startup: [
        { group: 'MCP server instructions', name: 'attention', chars: 4000 },
        { group: 'Tool names', name: 'claude_ai_HubSpot', chars: 4000 },
        { group: 'Tool names', name: 'demo51-mcp', chars: 4000 },
      ],
    };
    const r = attribute([]);
    r.starts = [start];
    r.total = 1;
    r.startHeadless = 30_000;
    const md = leanReport(r, { 'Update the canvas': { tokens: 50_000, at: 0 } });
    assert.match(md, /disableAllHooks/);
    assert.match(md, /Called on the main thread: claude_ai_hubspot/);
    assert.match(md, /attention, demo51-mcp/);
    assert.match(md, /30\.0k, 20\.0k under the saved 50\.0k/);
    assert.deepEqual(leanBaseline(r), { 'Update the canvas': { tokens: 30_000, at: 1 } });
    const jobs = jobsReport(r, { since: 0, now: 1 });
    assert.match(jobs, /limitcast jobs lean/);
    assert.equal(jobs.match(/disableAllHooks/g)?.length, 1);

    const { state, env } = isolated();
    mkdirSync(join(env.CLAUDE_CONFIG_DIR, 'projects'), { recursive: true });
    const file = join(state, 'job-baselines.json');
    writeFileSync(file, '{"keep":true}');
    const check = run(['jobs', 'lean', '--check'], env);
    assert.equal(check.status, 0);
    assert.match(check.stdout, /No headless runs/);
    assert.doesNotMatch(check.stdout, /Saved start sizes/);
    assert.equal(readFileSync(file, 'utf8'), '{"keep":true}');
    const save = run(['jobs', 'lean'], env);
    assert.match(save.stdout, /Saved start sizes/);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {});
    assert.equal(run(['jobs', 'lean', '--nope'], env).status, 1);
    assert.equal(run(['jobs'], env).status, 1);
  });
});

test('CLI tool-limit allows a short file that the historical average would have held', () => {
  const { state, env } = isolated();
  const file = join(tmp('lc-cut-live-'), 'short.md');
  writeFileSync(file, lines(20));
  writeFileSync(join(state, 'tool-stats.json'), JSON.stringify(readStats));
  assert.equal(
    execFileSync(process.execPath, [bin, 'tool-limit'], {
      env,
      input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: file } }),
    }).toString(),
    '',
  );
});
