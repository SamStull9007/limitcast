import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { codexStartup } from '../src/codex.mjs';
import { formatChecks } from '../src/formats.mjs';
import { grokPresent, grokSessionUsd, grokSpend, grokStartup, grokTrimReport, grokUsedServers } from '../src/grok.mjs';
import { admitSpawn, clearSpawn } from '../src/inflight.mjs';
import { hostSnapshot, recordOverhead } from '../src/overhead.mjs';
import { callCost, PRICES } from '../src/prices.mjs';
import { grokSubagentUsage } from '../src/receipts.mjs';
import { loadBlocks } from '../src/results.mjs';
import { canonicalType, getTypeCaps, setTypeCap, subagentTranscript } from '../src/subagents.mjs';
import { toolLimitDecision } from '../src/toollimit.mjs';
import { upgradeNote, whatsNew } from '../src/updates.mjs';
import { grokUsage } from '../src/usage.mjs';
import { sandbox } from './fixtures/cli.mjs';

const tmp = (p) => mkdtempSync(join(tmpdir(), p));
process.env.LIMITCAST_STATE = tmp('lc-fix-state-');
process.env.GROK_HOME = tmp('lc-fix-grok-');
process.env.CODEX_HOME = tmp('lc-fix-codex-');
process.env.CLAUDE_CONFIG_DIR = tmp('lc-fix-claude-');
process.env.XDG_CONFIG_HOME = tmp('lc-fix-xdg-');

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text));
  return file;
};
const fresh = () => {
  process.env.LIMITCAST_STATE = tmp('lc-fix-state-');
  return process.env.LIMITCAST_STATE;
};
const turn = (t, extra = {}) => ({
  endedAt: new Date(t).toISOString(),
  inputTokens: 1_000_000,
  cachedReadTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  modelCalls: 10,
  primaryModelId: 'grok-4.7',
  ...extra,
});
const toolUse = (...blocks) => JSON.stringify({ role: 'assistant', message: { content: blocks.map((b) => ({ type: 'tool_use', ...b })) } });

test('a Grok Build turn without a recorded cost is priced per model call', () => {
  fresh();
  const [u] = grokUsage({ turns: [turn(Date.now())] }, 's', 'p');
  assert.equal(u.modelCalls, 10);
  assert.equal(callCost(u, PRICES), 2, '100k tokens a call stays on the base tier');
  const [recorded] = grokUsage({ turns: [turn(Date.now(), { costUsdTicks: 5e9 })] }, 's', 'p');
  assert.equal(recorded.costUsd, 0.5);
  assert.equal(recorded.modelCalls, undefined);
  assert.ok(callCost({ ...u, model: 'claude-sonnet-5-6' }, PRICES) > 0);
  assert.ok(callCost({ ...u, model: 'gpt-6.2-sol' }, PRICES) > 0);
});

test('the Grok budget reads Grok Build ledgers', () => {
  fresh();
  const home = tmp('lc-fix-host-');
  const root = join(home, 'sessions');
  const now = Date.now();
  put(join(home, 'agent-host', 'sessions', 'abc', 'usage.json'), {
    turns: [
      turn(now - 1000),
      turn(now - 500, {
        modelUsage: {
          'grok-4.7': { inputTokens: 500_000, outputTokens: 0, modelCalls: 5 },
          'grok-4.3': { inputTokens: 400_000, outputTokens: 0, modelCalls: 4 },
        },
      }),
      turn(now - 200, { primaryModelId: 'unknown-model' }),
    ],
  });
  assert.equal(grokPresent(home), true);
  const spend = grokSpend(now, root);
  assert.equal(spend?.['7d'], 3.5);
  assert.equal(grokSessionUsd({ session_id: 'abc' }, root), 3.5);
  assert.equal(grokSessionUsd({ session_id: '../abc' }, root), null);
  const empty = tmp('lc-fix-empty-');
  mkdirSync(join(empty, 'agent-host', 'sessions'), { recursive: true });
  assert.equal(grokSpend(now, join(empty, 'sessions')), null);
});

test('Grok trim sees MCP calls in Grok Build transcripts', () => {
  const home = tmp('lc-fix-trim-');
  const root = join(home, 'sessions');
  const host = join(home, 'agent-host');
  put(join(host, 'sessions', 's1', 'usage.json'), { turns: [turn(Date.now())] });
  const dir = join(host, 'projects', 'proj', 'agent-transcripts', 's1');
  put(
    join(dir, 's1.jsonl'),
    [
      JSON.stringify({ role: 'user', message: { content: [{ type: 'text', text: 'tool_use' }] } }),
      toolUse(
        { name: 'CallDynamicTool', input: { namespace: 'context7', toolName: 'query' } },
        { name: 'GetDynamicTools', input: { namespace: 'looked-at' } },
        { name: 'Execute', input: { code: 'await host.mcp.call("grist", "x", {})' } },
        { name: 'mcp__direct__tool', input: {} },
      ),
      JSON.stringify({ role: 'assistant', message: { content: 'tool_use' } }),
    ].join('\n'),
  );
  put(join(dir, 'subagents', 'c1.jsonl'), toolUse({ name: 'CallDynamicTool', input: { namespace: 'office-word', toolName: 'x' } }));
  put(
    join(dir, 'compaction', 'segment_000.md'),
    "[tool_request: CallDynamicTool]\n- namespace: penpot\n- toolName: x\n[tool_request: Execute]\n- code: await host.mcp.call('mindcloud', 'y', {})\n[tool_request: mcp__old__tool]\n- a: 1\n### Turn 2 (Function)\n",
  );
  put(join(dir, 'compaction', 'INDEX.md'), '[tool_request: CallDynamicTool]\n- namespace: ignored\n');
  put(join(host, 'projects', 'proj', 'agent-transcripts', 'flat.jsonl'), toolUse({ name: 'Read', input: { path: 'a' } }));
  mkdirSync(join(host, 'projects', 'bare'), { recursive: true });
  const used = grokUsedServers(0, root);
  assert.deepEqual([...used].sort(), ['context7', 'direct', 'grist', 'mindcloud', 'office_word', 'old', 'penpot']);
  assert.equal(used.observed, true);
  assert.equal(used.complete, true);

  put(join(dir, 'more.jsonl'), toolUse({ name: 'Execute', input: { code: 'host.mcp.call(server, "x", {})' } }));
  assert.equal(grokUsedServers(0, root).complete, false);
});

test('Grok trim leaves servers on when usage history is missing or incomplete', () => {
  const home = tmp('lc-fix-gap-');
  const root = join(home, 'sessions');
  const servers = [{ name: 'github', enabled: true }];
  const none = grokUsedServers(0, root);
  const r = grokTrimReport({ servers, used: none, startup: null, days: 7 });
  assert.deepEqual(r.unused, []);
  assert.deepEqual(r.unknown, ['github']);
  assert.match(r.text, /missing or incomplete/);

  put(join(home, 'agent-host', 'sessions', 'lost', 'usage.json'), { turns: [turn(Date.now())] });
  assert.equal(grokUsedServers(0, root).complete, false, 'a ledger without a transcript');

  const other = tmp('lc-fix-torn-');
  put(join(other, 'sessions', 'p', 's', 'events.jsonl'), '{"type":"mcp_tool_call_started"');
  put(
    join(other, 'agent-host', 'projects', 'p', 'agent-transcripts', 'x.jsonl'),
    `{"tool_use"\n${toolUse({ name: 'CallDynamicTool', input: { toolName: 'x' } })}`,
  );
  assert.equal(grokUsedServers(0, join(other, 'sessions')).complete, false);

  const broken = tmp('lc-fix-broken-');
  put(join(broken, 'agent-host', 'projects'), 'not a folder');
  assert.equal(grokUsedServers(0, join(broken, 'sessions')).complete, false);
});

test('trim --grok --apply keeps servers when there is no history', (t) => {
  const sb = sandbox(t);
  put(join(sb.env.GROK_HOME, 'config.toml'), '[mcp_servers.github]\ncommand = "gh"\n');
  put(join(sb.env.GROK_HOME, 'agent-host', 'sessions', 'abc', 'usage.json'), { turns: [turn(Date.now())] });
  const r = sb.run(['trim', '--grok', '--apply']);
  assert.match(r.out, /unverified servers stay on/);
  assert.doesNotMatch(readFileSync(join(sb.env.GROK_HOME, 'config.toml'), 'utf8'), /enabled = false/);
});

test('Grok startup and doctor follow the newest ledger', async () => {
  fresh();
  const home = tmp('lc-fix-start-');
  process.env.GROK_HOME = home;
  const root = join(home, 'sessions');
  const legacy = put(join(root, 'p', 's', 'usage.json'), { turns: [turn(Date.now())] });
  put(join(root, 'p', 's', 'system_prompt.txt'), 'x'.repeat(100));
  assert.equal(grokStartup(root)?.prompt, 100);
  const old = new Date(Date.now() - 60_000);
  utimesSync(legacy, old, old);
  put(join(home, 'agent-host', 'sessions', 'n', 'usage.json'), { turns: [{ endedAt: 'x' }] });
  assert.equal(grokStartup(root), null);
  const checks = await formatChecks();
  assert.ok(checks.some((c) => !c.ok && /Grok usage ledger is not in the expected format/.test(c.line)));
});

test('a Grok Build child ledger is read for its receipt', () => {
  const home = tmp('lc-fix-receipt-');
  put(join(home, 'agent-host', 'sessions', 'child', 'usage.json'), { session: { modelCalls: 4 }, turns: [turn(Date.now())] });
  mkdirSync(join(home, 'agent-host', 'sessions', 'bare'), { recursive: true });
  const root = join(home, 'sessions');
  assert.equal(grokSubagentUsage({ sessionId: 'parent', subagentId: 'child' }, root)?.calls, 4);
  assert.equal(grokSubagentUsage({ sessionId: 'parent', subagentId: 'bare' }, root), null);
  assert.equal(grokSubagentUsage({ sessionId: 'child', subagentId: 'child' }, root), null);
});

test('budget run finds the Claude subagent transcript from agent_id', (t) => {
  const sb = sandbox(t);
  const parent = put(join(sb.root, 'sess.jsonl'), '');
  const child = put(
    join(sb.root, 'sess', 'subagents', 'agent-abc.jsonl'),
    `${JSON.stringify({ message: { id: 'm', usage: { input_tokens: 500_000 } } })}\n`,
  );
  assert.equal(subagentTranscript({ transcript_path: parent, agent_id: 'abc' }), child);
  assert.equal(subagentTranscript({ transcript_path: parent, agent_id: 'agent-abc' }), child);
  assert.equal(subagentTranscript({ transcript_path: parent, agent_id: '../x' }), parent);
  assert.equal(subagentTranscript({ transcript_path: child, agent_id: 'abc' }), child);
  assert.equal(subagentTranscript({ agent_transcript_path: child }), child);
  sb.run(['budget', 'run', '200000']);
  const hook = { session_id: 'sess', transcript_path: parent, agent_id: 'abc', tool_name: 'Bash', tool_input: {} };
  for (const command of ['run-budget', 'tool-limit']) {
    const { hookSpecificOutput } = JSON.parse(sb.run([command], { input: JSON.stringify(hook) }).out);
    assert.equal(hookSpecificOutput.permissionDecision, 'deny');
    assert.match(
      hookSpecificOutput.permissionDecisionReason,
      /past your 200k cap.*Stop calling tools now.*Return partial findings and remaining checks/,
    );
  }
});

test('the first guard install defaults to three starts and preserves saved budgets and existing installs', (t) => {
  const freshInstall = sandbox(t);
  freshInstall.run(['install']);
  assert.match(freshInstall.run(['budget', 'type', 'general-purpose']).out, /No per-session cap/);
  assert.match(freshInstall.run(['install', '--guard']).out, /at most 3 per session/);
  assert.match(freshInstall.run(['budget', 'type', 'general-purpose']).out, /at most 3/);
  freshInstall.run(['budget', 'type', 'general-purpose', 'off']);
  freshInstall.run(['install', '--guard']);
  assert.match(freshInstall.run(['budget', 'type', 'general-purpose']).out, /No per-session cap/);

  const configured = sandbox(t);
  configured.run(['budget', 'type', 'general-purpose', '5']);
  configured.run(['install', '--guard']);
  assert.match(configured.run(['budget', 'type', 'general-purpose']).out, /at most 5/);
});

test('untyped and generalPurpose spawns count as general-purpose', () => {
  const state = fresh();
  assert.equal(canonicalType('generalPurpose'), 'general-purpose');
  assert.equal(canonicalType(' Explore '), 'Explore');
  setTypeCap('generalPurpose', 2);
  assert.equal(getTypeCaps().get('general-purpose'), 2);
  const claude = (i, input = {}) => ({ session_id: 'c', tool_name: 'Agent', tool_use_id: `t${i}`, tool_input: { prompt: `p${i}`, ...input } });
  assert.equal(admitSpawn(claude(1)), null);
  assert.equal(admitSpawn(claude(2, { subagent_type: 'general-purpose' })), null);
  assert.match(String(admitSpawn(claude(3))), /cap of 2/);
  assert.equal(admitSpawn(claude(4, { resume: 'agent' })), null, 'a resumed subagent is not a new start');
  const grok = (i, input = {}) => ({ sessionId: 'g', toolName: 'spawn_subagent', toolUseId: `g${i}`, toolInput: { prompt: `q${i}`, ...input } });
  assert.equal(admitSpawn(grok(1)), null);
  assert.equal(admitSpawn(grok(2, { subagent_type: 'generalPurpose' })), null);
  assert.match(String(admitSpawn(grok(3))), /cap of 2/);
  clearSpawn({ sessionId: 'g', subagentType: 'generalPurpose' }, 'grok');
  const live = JSON.parse(readFileSync(join(state, 'inflight.json'), 'utf8'));
  assert.equal(live.filter((e) => e.sid === 'g').length, 1);
});

test('Grok target_file reads of short files are allowed', () => {
  const dir = tmp('lc-fix-read-');
  const file = put(join(dir, 'short.md'), 'hello\n');
  const stats = { Read: { avg: 8000, calls: 10 } };
  assert.equal(toolLimitDecision('read_file', { target_file: file }, stats, { host: 'grok' }), null);
  assert.equal(toolLimitDecision('read_file', { target_file: 'short.md' }, stats, { host: 'grok', cwd: dir }), null);
});

test('Claude hooks stand down for Grok payloads', (t) => {
  const sb = sandbox(t);
  put(join(sb.env.LIMITCAST_STATE, 'tool-stats.json'), { Read: { avg: 8000, calls: 10 } });
  const grok = JSON.stringify({
    hookEventName: 'pre_tool_use',
    sessionId: 'g',
    toolName: 'read_file',
    toolInput: { target_file: '/missing' },
    toolResult: 'z'.repeat(300_000),
    prompt: 'x'.repeat(200_000),
  });
  for (const cmd of ['tool-limit', 'tool-check', 'run-budget', 'prompt-check']) assert.equal(sb.run([cmd], { input: grok }).out, '', cmd);
  const claude = JSON.stringify({ session_id: 'c', tool_name: 'Read', tool_input: { file_path: '/missing' } });
  assert.match(sb.run(['tool-limit'], { input: claude }).out, /deny/);
});

test('Codex startup waits for AGENTS.md and ignores partial updates', async () => {
  fresh();
  const root = tmp('lc-fix-cx-');
  const rows = (...r) => r.map((x) => JSON.stringify(x)).join('\n');
  const meta = (ts) => ({ type: 'session_meta', payload: { timestamp: ts, base_instructions: { text: 'b'.repeat(100) } } });
  const done = put(
    join(root, 'rollout-1.jsonl'),
    rows(
      meta('2026-12-01T00:00:00Z'),
      { type: 'world_state', payload: { state: { model: 'm' } } },
      { type: 'world_state', payload: { state: { agents_md: { text: 'a'.repeat(4000) } } } },
      { type: 'world_state', payload: { state: { command_sessions: [] } } },
    ),
  );
  const old = new Date(Date.now() - 60_000);
  utimesSync(done, old, old);
  put(join(root, 'rollout-2.jsonl'), rows(meta('2026-12-02T00:00:00Z'), { type: 'world_state', payload: { state: { model: 'm' } } }));
  assert.equal((await codexStartup(root))?.agentsMd, 4000);
  const only = tmp('lc-fix-cx2-');
  put(join(only, 'rollout-1.jsonl'), rows(meta('2026-12-02T00:00:00Z')));
  assert.equal((await codexStartup(only))?.base, 100);

  recordOverhead(hostSnapshot('codex', { at: 1, agentsMd: 0, base: 100 }), 'codex');
  assert.equal(recordOverhead(hostSnapshot('codex', { at: 2, agentsMd: 18_000, base: 100 }), 'codex')?.alert, false);
});

test('whatsnew after an upgrade note covers every release since', () => {
  const state = fresh();
  const log = '## 0.3.0\n\nthree\n\n## 0.2.0\n\ntwo\n\n## 0.1.0\n\none\n';
  put(join(state, 'seen-version'), '0.1.0\n');
  upgradeNote('0.2.0');
  upgradeNote('0.3.0');
  const text = whatsNew('0.3.0', log);
  assert.match(text, /## 0\.2\.0/);
  assert.match(text, /## 0\.3\.0/);
  assert.doesNotMatch(whatsNew('0.3.0', log), /## 0\.2\.0/);
});

test('both holds of one cold pause count once', (t) => {
  const sb = sandbox(t);
  const tr = put(
    join(sb.root, 's.jsonl'),
    `${JSON.stringify({ timestamp: new Date(Date.now() - 90 * 60_000).toISOString(), message: { usage: { input_tokens: 10, cache_read_input_tokens: 250_000 } } })}\n`,
  );
  const input = JSON.stringify({ session_id: 'c', transcript_path: tr, prompt: 'go' });
  assert.match(sb.run(['prompt-check'], { input }).out, /twice more/);
  assert.match(sb.run(['prompt-check'], { input }).out, /once more/);
  process.env.LIMITCAST_STATE = sb.env.LIMITCAST_STATE;
  assert.equal(loadBlocks(0).filter((b) => b.kind === 'cold').length, 1);
});

test('results --out writes only the chosen file', (t) => {
  const sb = sandbox(t);
  const menu = put(join(sb.root, 'menu.html'), 'mine');
  const out = join(sb.root, 'report.html');
  assert.equal(sb.run(['results', '--html', '--no-open', '--out', out]).code, 0);
  assert.ok(existsSync(out));
  assert.equal(readFileSync(menu, 'utf8'), 'mine');
});
