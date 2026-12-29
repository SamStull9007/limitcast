#!/usr/bin/env node
// @ts-check
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appNote, installApp } from '../src/app.mjs';
import {
  APPLY_BLOCKED,
  applyBlocked,
  applyTrim,
  claudeJsonPath,
  editKeep,
  ensureDefaultKeep,
  getKeep,
  hideableSkillNames,
  installedPlugins,
  isKept,
  markHideable,
  planTrim,
  projectMcpServers,
  reapplyTrim,
  stillLoading,
  transcriptCwd,
  undoTrim,
} from '../src/apply.mjs';
import { calibrate, limitChange, limitChangeMessage, windowPct } from '../src/calibrate.mjs';
import { applyCodexTrim, codexConfigPath, codexServers, codexStartup, codexTrimReport, codexUsedServers, undoCodexTrim } from '../src/codex.mjs';
import { codexHooks, trustLine } from '../src/codex-trust.mjs';
import {
  coldCost,
  coldMessage,
  coldNotice,
  firstLarge,
  firstNotice,
  largePrompt,
  largePromptMessage,
  stillColdMessage,
  warningStep,
} from '../src/cold.mjs';
import {
  emptyOverview,
  extraUsagePath,
  menuDocument,
  overviewHtml,
  overviewModel,
  parseExtraUsage,
  stripStart,
  topClaudeProject,
} from '../src/dashboard.mjs';
import { unknownFlag } from '../src/flags.mjs';
import { forecastAll, oneClaudeAccount, resetTarget } from '../src/forecast.mjs';
import { formatChecks } from '../src/formats.mjs';
import {
  applyGrokSubagentModel,
  applyGrokTrim,
  getGrokBudget,
  grokConfigPath,
  grokHistory,
  grokPresent,
  grokPromptHold,
  grokQuotaDue,
  grokQuotaEnabled,
  grokQuotaSamples,
  grokSamples,
  grokServers,
  grokSessionLine,
  grokSpend,
  grokStartup,
  grokTrimReport,
  grokUsedServers,
  readGrokQuota,
  refreshGrokQuota,
  setGrokBudget,
  setGrokQuota,
  touchGrokQuota,
  undoGrokTrim,
} from '../src/grok.mjs';
import { runGuard } from '../src/guard.mjs';
import { accountForecasts, bindingLine, compactHint, headroom, lastCall, lastCallTokens, lineText } from '../src/hints.mjs';
import { dashboardPageComplete, htmlPage } from '../src/html.mjs';
import { admitSpawn, clearSpawn } from '../src/inflight.mjs';
import { insightsReport, insightsShare, periodInsights } from '../src/insights.mjs';
import { codexHooksPath, doctor, install, installedFeatures, readSettings, settingsPath, uninstall } from '../src/install.mjs';
import { serve as serveMcp } from '../src/mcp.mjs';
import { memoryCheck, memoryDir, memoryReport, scanMemory } from '../src/memory.mjs';
import {
  buildNotifierApp,
  codexNotifyDue,
  loadChannels,
  notifierApp,
  notifyChanges,
  notifyEnabled,
  send,
  setChannel,
  setNotify,
} from '../src/notify.mjs';
import { onboardingReport } from '../src/onboarding.mjs';
import { runOptimizationHook, runOptimize } from '../src/optimize-cli.mjs';
import { driftMessage, hostSnapshot, loadOverhead, recordOverhead, savedPerSession, savedSummary, snapshot } from '../src/overhead.mjs';
import { startPanel } from '../src/panel.mjs';
import { advise, getPlan, loadPeaks, PLANS, planPrices, planStats, recordPeaks, setPlan } from '../src/plan.mjs';
import { hostCommand } from '../src/platform.mjs';
import { costOf, fmtUsd } from '../src/prices.mjs';
import { deferReceipt, hostSubagentUsage, settleReceipts, stopHost } from '../src/receipts.mjs';
import { burnReport, usageCsv, usageJson, usageRows } from '../src/report.mjs';
import { loadBlocks, logBlock, resultsReport, resultsShare, resultsStats, weeklyDue, weeklyLine } from '../src/results.mjs';
import { claudeSamples, readCodex } from '../src/sources.mjs';
import { getSessionCap, promptSpend, setSessionCap } from '../src/spend.mjs';
import { countInteractiveSince, latestInteractiveTranscript } from '../src/startup.mjs';
import { KEEP_MS, load, record, stateDir, updateConfig, writeAtomic } from '../src/store.mjs';
import {
  budgetSpent,
  getBudget,
  getRunCap,
  getSubagentModels,
  getTodayHold,
  getTypeCaps,
  loadSubagents,
  logSubagent,
  receiptMessage,
  runCapReason,
  setBudget,
  setRunCap,
  setSubagentModel,
  setTodayHold,
  setTypeCap,
  subagentTranscript,
  subagentUsage,
  validModel,
  windowStart,
} from '../src/subagents.mjs';
import { forTerminal } from '../src/term.mjs';
import { firstFlag, resultTokens, toolKey, toolNotice } from '../src/toolcheck.mjs';
import { loadLiveStats, loadToolStats, recordToolSize, saveToolStats, toolLimitDecision, toolStats } from '../src/toollimit.mjs';
import { activityKnown, baseline, contributors, measuredSavings, shareSummary, startupReport, trimReport, UNKNOWN_ACTIVITY } from '../src/trim.mjs';
import { checkForUpdate, isNewer, lastUpdateCheck, setUpdateCheck, updateCheckEnabled, updateNote, upgradeNote, whatsNew } from '../src/updates.mjs';
import { claudeRoot, grokRoot, readUsage } from '../src/usage.mjs';
import { dailyDue, foldEvents, loadValue, saveValue, scanSessions, valuePeriod, valueSection, valueTotals } from '../src/value.mjs';
import { attribute, hostWhyReport, jobsReport, leanBaseline, leanReport, whyReport, whySessions, whySlices } from '../src/where.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const HELP = `limitcast ${VERSION}: stretch your Claude Code, Codex and Grok plans

  limitcast onboard                 read-only setup checks and a guided first useful result
  limitcast install [--guard]        wire limitcast into Claude Code (and, with --guard, Codex and Grok); backs up settings
  limitcast uninstall                remove it and restore your original status line
  limitcast doctor [--fix]           check the setup (--fix: re-install with this Node, e.g. after a Node upgrade)
  limitcast status [--json]         used, burn rate, runout time, reset, and today's share of each weekly window
  limitcast mcp                     read-only MCP server so an agent can check its limits (docs/mcp.md)
  limitcast whatsnew                the release notes since the version you last saw (local, no network)
  limitcast update-check on|off|now opt in to a daily look at npm for a newer version (off by default)
  limitcast status --line           one short line for a tmux bar or shell prompt (docs/status-bar.md)
  limitcast status --watch [--interval S]   redraw every S seconds (default 10)
  limitcast trim [--share]           tokens every session loads before you type, and how much you never use
  limitcast trim --codex             the same for Codex: AGENTS.md size and MCP servers you haven't used
  limitcast trim --grok              the same for Grok: system prompt size and MCP servers you haven't used
  limitcast grok-usage [on|off]      Grok's weekly % used, from the Cursor login or grok.com (off by default)
  limitcast memory [dir]             check this project's auto-memory: load cap, broken links, unlinked and oversized files
  limitcast install --optimize       opt-in local loop detection and repository optimizer hooks
  limitcast optimize install --copilot|--pi  install the optional host adapter (--undo removes it)
  limitcast optimize model on|off     opt into bounded Codex-backed learning/judging (uses your plan)
  limitcast optimize status          inspect repository evidence, proposals and optimization receipts
  limitcast optimize learn on|off     learn safe check-command alternatives; three independent sessions to promote
  limitcast optimize map [on|off]     show a bounded source-symbol map or opt into session-start injection
  limitcast optimize capabilities [--codex|--grok]  preview unused tools (Claude), built-in packages and MCP servers (Codex), MCP servers (Grok); --apply <names> / --undo
  limitcast results [--days N]       limits you reached, how far ahead limitcast warned, what the guard blocked
                    [--share]        totals only, safe to post
  limitcast license                  show the MIT license status

  All features are free (MIT License)
  limitcast trim [--days N] [--share]        names what to cut and what each costs
                                             (--share: totals only, no names, safe to post)
  limitcast trim --apply [--yes] / --undo    hide unused skills and turn off MCP servers quiet for 30 days
                                             (backed up, reversible). Refuses while the keep-list is empty
                                             unless you pass --yes. install, doctor --fix, and trim
                                             seed ego-browser when that list was never set.
  limitcast trim --codex --apply [--yes] / --undo   the same for Codex MCP servers (enabled = false; reversible)
  limitcast trim --grok --apply [--yes] / --undo    the same for Grok MCP servers (enabled = false; reversible)
  limitcast trim keep <name>[,<name>…]       never hide or turn off these (any --apply); --remove <name> drops one, no name lists them
  limitcast saved                            starting-context drop since first measured, not a causal save
  limitcast install --guard                  block new subagents when a window is on pace to run out, and run
                                             them on Sonnet while a window is tight (NEAR or AT_RISK); show what
                                             each finished subagent cost, and what that kind has cost before a new
                                             one starts; hold a second spawn of the same type and prompt
                                             while the first is still running; announce a message after the
                                             cheap cache expires (idle over 5 min, LIMITCAST_CACHE_NOTICE_MINUTES)
                                             and hold the first one after 60 min (LIMITCAST_CACHE_MINUTES).
                                             First install defaults to 3 general-purpose starts per session.
  limitcast budget subagents <percent>|off   hold new subagents once they used that much of the 5-hour window
  limitcast budget type <type> <count>|off   hold new subagents of that type after the guard admits
                                             that many starts in the session (Claude, Codex and Grok)
  limitcast budget run <tokens>|off          hold the next tool once a subagent's own transcript
                                             passes that many new tokens (off until set)
  limitcast subagent-model <type> <model>|off  run new subagents of that type on sonnet, opus, haiku, grok-… or a model id
  limitcast plan [--days N]                  does your Claude plan fit your use? Hit-limit and headroom evidence, and the monthly price difference
  limitcast plan set <pro|max5|max20>|off    tell limitcast which Claude plan you are on
  limitcast budget grok <usd>|off            Grok 5-hour dollar cap (Grok stores spend, not a % used; the guard
                                             needs this cap to block spawn_subagent). Optional: budget grok 7d <usd>
  limitcast budget today on|off              hold new subagents once today's share of a weekly window is used up, until
                                             midnight (off: you only get a notification at 80% of the share; notify on)
  limitcast install --alerts                 tell you when your starting context grows, plus a weekly summary,
                                             when one tool result is very large (about 20k tokens), and, before it
                                             runs, when a tool report --why has shown to be fat sets no limit
  limitcast notify on|off|test               desktop notification when a window turns NEAR, AT_RISK or HIT, or resets,
                                             and when your Claude limit itself changes
  limitcast notify ntfy <topic|url>|off      also send them to your phone (ntfy.sh)
  limitcast notify webhook <url>|off         also send them to a Slack or Discord webhook
  limitcast after-reset [--src claude|codex|grok] [--window 5h|7d] [--detach] -- <command>
                                             run a heavy job once the window has reset
  limitcast results --html [--out FILE]      results, current windows and the burn report as one page
  limitcast panel                            macOS menu bar: a compact summary; Open dashboard expands it
  limitcast app [--no-open]                  macOS: build and install Limitcast.app (Dock, window, menu bar item, Settings)
  limitcast report [--days N] [--out FILE]   tokens by tool, day, project, model and session
  limitcast report --json|--csv [--days N]   the same as rows for scripts and spreadsheets (--out FILE to save)
  limitcast report --why [--days N] [--src claude|codex|grok]
                                             where the new tokens went. Claude (the default) splits tool results;
                                             Codex and Grok split subagents, new input and output, because their
                                             ledgers do not name the tool
  limitcast report --jobs [--days N]         the scheduled (headless) jobs that spend the most tokens just starting,
                                             and which startup piece changed between two runs of the same job
  limitcast jobs lean [--check] [--days N]   launch lines for the heaviest headless jobs; --check compares
                                             the latest start with the sizes saved last time
  (status line: points to another account with room, and suggests /compact past ~150k tokens a call)

  Used by Claude Code, Codex and Grok (set up by install)
  limitcast statusline [-- <cmd...>]  record limit readings, then run your status-line command
  limitcast guard                     PreToolUse hook
  limitcast prompt-check              UserPromptSubmit hook: the cold-cache notice and hold
  limitcast tool-limit                PreToolUse hook: a fat tool call that sets no limit
  limitcast run-budget                PreToolUse hook: stop a subagent past its per-run token cap
  limitcast subagent-receipt          SubagentStop hook: what the subagent cost
  limitcast drift [--hook]            SessionStart hook: compare starting context with the last session
`;

const [cmd, ...args] = process.argv.slice(2);
const now = Date.now();
// Hooks run unattended and fail open; everything else rejects a mistyped option instead of ignoring it.
const typo = ['guard', 'prompt-check', 'tool-check', 'tool-limit', 'run-budget', 'subagent-receipt', 'codex-notify', 'drift', 'statusline'].includes(
  cmd,
)
  ? undefined
  : unknownFlag(args);
if (typo) {
  console.error(`Unknown option ${typo}. Run "limitcast help" for the options.`);
  process.exit(1);
}
const flag = (/** @type {string} */ name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
/** The tool a hook belongs to: `--src codex|grok` on hooks install writes for them, Claude Code otherwise. @returns {'claude'|'codex'|'grok'} */
const hookHost = () => {
  const s = flag('--src');
  return s === 'codex' || s === 'grok' ? s : 'claude';
};
/**
 * Grok also runs the hooks in Claude Code's settings. Grok has its own limitcast hooks, so a Claude hook that
 * receives Grok's camelCase payload stands down.
 * @param {any} hook
 */
const claudeHookInGrok = (hook) =>
  hookHost() === 'claude' && (hook?.sessionId !== undefined || hook?.hookEventName !== undefined || hook?.transcriptPath !== undefined);
/** Grok writes a finished subagent's usage after its stop hook ran: log the receipts parked at the stop. Never throws. */
const settleGrokReceipts = () => {
  try {
    settleReceipts(now);
  } catch {
    /* a hook must never break the session */
  }
};
const days = () => {
  const n = Number(flag('--days') ?? 7);
  if (!Number.isFinite(n) || n <= 0 || !Number.isFinite(new Date(now - n * 86400_000).getTime())) {
    console.error('--days must be a finite positive number.');
    process.exit(1);
  }
  return Math.max(1, n);
};

/**
 * The large-result notice for one PostToolUse payload. The optimizer already paid for this process, so every tool
 * is checked. A standalone `tool-check` hook is still limited by its matcher. Returns the user-facing line, or null.
 * The caller catches a failure.
 * @param {any} hook
 * @param {'claude'|'codex'|'grok'} host
 */
function runToolCheck(hook, host) {
  const name = String(hook?.tool_name ?? hook?.toolName ?? '');
  if (!name) return null;
  const response = hook?.tool_response ?? hook?.tool_result ?? hook?.toolResult;
  if (host !== 'claude') recordToolSize(host, toolKey(name, host), resultTokens(response));
  const notice = toolNotice(
    name,
    response,
    host === 'claude' ? loadValue().calib : null,
    Number(process.env.LIMITCAST_TOOL_TOKENS) || undefined,
    host,
  );
  return notice && firstFlag(String(hook.session_id ?? hook.sessionId ?? ''), toolKey(name, host)) ? notice : null;
}

if (cmd === '_optimize-hook') {
  /** @type {any} */
  let hook = null;
  try {
    hook = JSON.parse(readStdin());
  } catch {
    // Hook payloads and settings can contain secrets; never echo a failed parse or its input.
    console.error('limitcast optimizer skipped: invalid hook, repository or state; run optimize status to inspect');
  }
  if (hook && process.env.LIMITCAST_ALLOW !== '1') {
    // `--src pi` and `--src copilot` must reach the optimizer unchanged. The notice only exists for claude, codex and grok.
    const host = flag('--src') ?? 'claude';
    const noticeHost = host === 'codex' || host === 'grok' ? host : 'claude';
    /** @type {Record<string, any>} */
    let out = {};
    let failed = false;
    try {
      out = runOptimizationHook(hook, host) ?? {};
    } catch {
      failed = true;
      console.error('limitcast optimizer skipped: invalid hook, repository or state; run optimize status to inspect');
    }
    let notice = null;
    if (args.includes('--notice')) {
      try {
        if (noticeHost === 'grok') settleGrokReceipts();
        notice = runToolCheck(hook, noticeHost);
      } catch {
        /* a hook must never break the session */
      }
    }
    if (!failed || notice) {
      if (notice) out.systemMessage = [out.systemMessage, notice].filter(Boolean).join('\n\n');
      console.log(JSON.stringify(out));
    }
  }
} else if (cmd === 'mcp') {
  // An MCP server over stdio for an agent to read its own limits. Opt-in; stdout carries only protocol messages.
  await serveMcp();
} else if (cmd === 'optimize') {
  try {
    const result = runOptimize(args);
    console.log(result.text ?? JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid optimizer JSON; preserve the file and repair it before retrying.' : error.message);
    process.exitCode = 1;
  }
} else if (cmd === 'status' && args.includes('--watch')) {
  // A live view: run `status` again every few seconds, so each frame reads fresh logs and a fresh clock.
  if (args.includes('--json')) {
    console.error('--watch redraws the screen; use `status --json` without it, or `status --line` for a one-line frame.');
    process.exit(1);
  }
  const every = Math.max(1, Number(flag('--interval') ?? 10) || 10);
  const frame = args.filter((a, i) => a !== '--watch' && a !== '--interval' && args[i - 1] !== '--interval');
  const self = fileURLToPath(import.meta.url);
  for (;;) {
    const r = spawnSync(process.execPath, [self, 'status', ...frame], { encoding: 'utf8', windowsHide: true });
    if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H');
    console.log(`limitcast status · ${new Date().toLocaleTimeString([], { hour12: false })} · every ${every}s · Ctrl-C to stop\n`);
    process.stdout.write(r.stdout ?? '');
    if (r.stderr) process.stderr.write(r.stderr);
    await new Promise((resolve) => setTimeout(resolve, every * 1000));
  }
} else if (cmd === 'status') {
  // `--line` is for a tmux bar or shell prompt, run often: it never refreshes Grok's weekly reading over the network.
  if (!args.includes('--line') && grokQuotaEnabled() && grokPresent()) await refreshGrokQuota(now);
  const rows = forecastAll(oneClaudeAccount([...load(now - KEEP_MS), ...(await readCodex(now - KEEP_MS)), ...grokSamples(now)]), now);
  if (args.includes('--line')) console.log(lineText(rows, clock));
  else if (args.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else {
    console.log(rows.length ? table(rows) : 'No data yet. Run `limitcast install`, then send a message in Claude Code, Codex or Grok.');
    const binds = bindingLine(rows, getGrokBudget(), clock, grokQuotaSamples(now).length > 0);
    if (binds) console.log(`\n${binds}`);
    // the other Claude accounts limitcast has current readings for (the table shows the latest one).
    for (const a of accountForecasts(load(now - KEEP_MS), now).slice(1))
      console.log(
        `other Claude account (last used ${clock(a.lastSeen)}): ${a.rows.map((f) => `${f.win} ${f.verdict === 'RESET' ? 0 : Math.round(f.pct)}%${f.verdict === 'OK' || f.verdict === 'RESET' ? '' : ` ${f.verdict}`}`).join(' · ')}`,
      );
    const gq = grokQuotaEnabled() ? readGrokQuota() : null;
    if (gq && !gq.ok) console.log(`grok: weekly usage unavailable (${gq.error ?? 'no reading yet'})`);
    else if (gq?.label && gq.label !== 'Weekly')
      console.log(`grok: your plan reports ${gq.label.toLowerCase()} usage (${Math.round(gq.pct ?? 0)}% used), which limitcast does not forecast`);
    const spend = grokSpendLine(now);
    if (spend) console.log(spend);
    else if (existsSync(grokRoot()) && !rows.some((f) => f.src === 'grok'))
      console.log('grok: spent $0 in the current windows. Set a cap to forecast runout: limitcast budget grok <usd>');
    for (const note of [upgradeNote(VERSION), updateNote(VERSION)]) if (note) console.log(`\n${note}`);
  }
} else if (cmd === 'statusline') {
  const input = readStdin();
  let sid;
  /** @type {any} */
  let feed;
  /** @type {string[]} */
  const hints = [];
  try {
    feed = JSON.parse(input);
    sid = feed?.session_id;
    record(claudeSamples(feed, now));
    // Grok runs the same status-line command. Its feed gets its own file, so `doctor`'s Claude checks only see Claude feeds.
    saveFeedShape(feed, grokSessionLine(feed) ? 'last-feed-grok.json' : 'last-feed.json');
    // Readings are kept 8 days; the daily rollup folds what they showed into the long-term value record.
    if (dailyDue(now))
      spawn(process.execPath, [fileURLToPath(import.meta.url), 'rollup'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    const health = healthHint();
    if (health) hints.push(health);
    {
      const samples = load(now - KEEP_MS);
      if (notifyEnabled()) notifyChanges(forecastAll(oneClaudeAccount([...samples, ...grokSamples(now)], sid), now), clock);
      const room = headroom(samples, sid, now);
      if (room) hints.push(room);
      const ctxPct = Number(feed?.context_window?.used_percentage);
      if (Number.isFinite(ctxPct) && ctxPct >= 80) hints.push(`${ctxPct}% ctx`);
      else if (typeof feed?.transcript_path === 'string') {
        const ctx = compactHint(lastCallTokens(feed.transcript_path));
        if (ctx) hints.push(ctx);
      }
    }
  } catch {
    /* never break the status line */
  }
  try {
    // Grok's weekly % comes from the Cursor login when one is stored, otherwise grok.com (opt-in); refresh it in the background so no status line waits on the network.
    if (grokQuotaDue(now)) {
      touchGrokQuota(now);
      spawn(process.execPath, [fileURLToPath(import.meta.url), 'grok-usage', '--refresh'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    }
  } catch {
    /* never break the status line */
  }
  const sep = args.indexOf('--');
  const wrapped = sep >= 0 ? args.slice(sep + 1) : [];
  const grokOwn = grokSessionLine(feed);
  let line = 'waiting for data';
  try {
    // Grok spend/forecast stays on the Grok status line. Claude's feed has rate_limits; mixing the two
    // would print grok $ on Claude Code and break "waiting for data" when there are no Claude readings.
    const grokExtra = grokOwn ? grokSamples(now) : [];
    line = statusLines(
      forecastAll(oneClaudeAccount([...load(now - KEEP_MS), ...grokExtra], sid), now),
      grokOwn ? grokSpendLine(now) : '',
      hints,
      grokOwn ? 'grok' : 'claude',
    ).join('\n');
  } catch {
    /* never break the status line */
  }
  if (wrapped.length) {
    const r = spawnSync(...hostCommand(wrapped[0], wrapped.slice(1)), { input, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    // Your status line stays as it was; limitcast adds its own line under it (status scripts often printf without a newline).
    const yours = r.stdout?.toString() ?? '';
    process.stdout.write(yours && !yours.endsWith('\n') ? `${yours}\n` : yours);
    emitStatus(line);
    process.exit(r.status ?? 1);
  }
  if (grokOwn) console.log(grokOwn);
  emitStatus(line);
} else if (cmd === 'guard') {
  // The installed guard protects all users; LIMITCAST_ALLOW=1 remains the explicit override.
  if (process.env.LIMITCAST_ALLOW === '1') process.exit(0);
  try {
    const hook = JSON.parse(readStdin());
    settleGrokReceipts();
    const d = await runGuard(hook, now, Number(process.env.LIMITCAST_GUARD_MINUTES ?? 30), { admit: () => admitSpawn(hook) });
    if (typeof d === 'string') {
      console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d } }));
    } else if (d && 'notice' in d) {
      console.log(JSON.stringify({ systemMessage: d.notice }));
    } else if (d) {
      console.log(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'allow',
            permissionDecisionReason: d.reason,
            updatedInput: d.updatedInput,
          },
        }),
      );
    }
  } catch (e) {
    // Fail open: a broken governor must not stop the agent.
    console.error(`limitcast guard skipped: ${e instanceof Error ? e.message : e}`);
  }
} else if (cmd === 'prompt-check') {
  // UserPromptSubmit hook: hold a huge paste once, hold a cold resume until it shrinks or is sent twice,
  // and on Grok hold once when the 5-hour dollar cap is already spent. Fails open.
  try {
    const hook = JSON.parse(readStdin());
    const host = hookHost();
    if (process.env.LIMITCAST_ALLOW === '1' || claudeHookInGrok(hook)) process.exit(0);
    const sid = String(hook.session_id ?? hook.sessionId ?? '');
    const big = largePrompt(hook?.prompt);
    if (big && firstLarge(sid, big.hash)) {
      logBlock({ t: now, kind: 'prompt', src: host, win: host === 'codex' ? '7d' : '5h', pct: 0, wall: now, reset: now, tokens: big.tokens, sid });
      console.log(JSON.stringify({ decision: 'block', reason: largePromptMessage(big) }));
      process.exit(0);
    }
    if (host === 'grok') {
      const held = grokPromptHold(hook, now);
      if (held?.hold) {
        logBlock({ t: now, kind: 'grok-spend', src: 'grok', win: '5h', pct: held.usd, wall: now, reset: now, sid });
        console.log(JSON.stringify({ decision: 'block', reason: held.message }));
      }
      process.exit(0);
    }
    if (host === 'codex') process.exit(0);
    const path = hook?.transcript_path;
    // The session's dollar cap comes first: it speaks for the whole session, the cold-cache warning only for this pause.
    const spend = promptSpend(hook);
    if (spend) {
      if (spend.hold) logBlock({ t: now, kind: 'spend', src: 'claude', win: '5h', pct: spend.usd, wall: now, reset: now, sid: hook.session_id });
      console.log(JSON.stringify(spend.hold ? { decision: 'block', reason: spend.message } : { systemMessage: spend.message }));
      process.exit(0);
    }
    const last = typeof path === 'string' && existsSync(path) ? lastCall(path) : null;
    const c = coldCost(hook?.prompt, last, now, {
      minutes: Number(process.env.LIMITCAST_CACHE_MINUTES ?? 60),
      noticeMinutes: Number(process.env.LIMITCAST_CACHE_NOTICE_MINUTES ?? 5),
      calib: loadValue().calib,
    });
    const step = c && last && c.hold ? warningStep(sid, last.t) : 0;
    if (c && last && step) {
      logBlock({
        t: now,
        operation: `cold:${last.t}`, // both holds of one pause count once
        kind: 'cold',
        src: 'claude',
        win: '5h',
        pct: c.pct ?? 0,
        wall: now,
        reset: now,
        tokens: c.tokens,
        sid: hook.session_id,
      });
      console.log(JSON.stringify({ decision: 'block', reason: step === 2 ? stillColdMessage(c) : coldMessage(c) }));
    } else if (c && last && !c.hold && firstNotice(sid, last.t)) {
      logBlock({
        t: now,
        kind: 'cold-notice',
        src: 'claude',
        win: '5h',
        pct: c.pct ?? 0,
        wall: now,
        reset: now,
        tokens: c.tokens,
        sid: hook.session_id,
      });
      console.log(JSON.stringify({ systemMessage: coldNotice(c) }));
    }
  } catch {
    /* a hook must never stop a prompt by failing */
  }
} else if (cmd === 'tool-limit') {
  // PreToolUse hook (installed with --alerts). A fat tool with no limit is denied so the model can retry smaller.
  // A limit that is only too large is lowered. Fail open, and LIMITCAST_ALLOW=1 skips it.
  if (process.env.LIMITCAST_ALLOW === '1') process.exit(0);
  try {
    const hook = JSON.parse(readStdin());
    if (claudeHookInGrok(hook)) process.exit(0);
    // A subagent past its own token cap stops on the next tool, including Read and Grep before the run-budget hook is loaded.
    const runCap = runCapReason(subagentTranscript(hook));
    if (runCap) {
      const host = hookHost();
      logBlock({
        t: now,
        kind: 'run',
        src: host,
        win: host === 'codex' ? '7d' : '5h',
        pct: 0,
        wall: now,
        reset: now,
        sid: hook.session_id ?? hook.sessionId,
      });
      console.log(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: runCap } }),
      );
      process.exit(0);
    }
    // `--src codex|grok` (set by install) reads that tool's payload and its live-learned sizes; Claude's come from `report --why`.
    const host = hookHost();
    if (host === 'grok') settleGrokReceipts();
    const name = String(hook?.tool_name ?? hook?.toolName ?? '');
    const stats = host === 'claude' ? loadToolStats() : loadLiveStats(host);
    const d = name ? toolLimitDecision(name, hook?.tool_input ?? hook?.toolInput, stats, { host, rewrite: host !== 'codex', cwd: hook?.cwd }) : null;
    const opId = hook?.tool_use_id ?? hook?.toolUseId;
    if (d && 'deny' in d) {
      logBlock({
        t: now,
        kind: 'tool-limit',
        src: host,
        win: host === 'codex' ? '7d' : '5h',
        pct: 0,
        wall: now,
        reset: now,
        sid: hook.session_id ?? hook.sessionId,
        ...(typeof opId === 'string' ? { operation: opId } : {}),
      });
      console.log(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: d.deny } }),
      );
    } else if (d) {
      logBlock({
        t: now,
        kind: 'tool-cap',
        src: host,
        win: host === 'codex' ? '7d' : '5h',
        pct: 0,
        wall: now,
        reset: now,
        sid: hook.session_id ?? hook.sessionId,
        ...(typeof opId === 'string' ? { operation: opId } : {}),
      });
      console.log(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'allow',
            permissionDecisionReason: d.reason,
            updatedInput: d.updatedInput,
          },
        }),
      );
    }
  } catch {
    /* a hook must never break the session */
  }
} else if (cmd === 'run-budget') {
  // PreToolUse hook (installed with --guard). Every tool in a subagent transcript stops once that run is past the cap.
  if (process.env.LIMITCAST_ALLOW === '1') process.exit(0);
  try {
    const hook = JSON.parse(readStdin());
    if (claudeHookInGrok(hook)) process.exit(0);
    const reason = runCapReason(subagentTranscript(hook));
    if (reason) {
      logBlock({ t: now, kind: 'run', src: 'claude', win: '5h', pct: 0, wall: now, reset: now, sid: hook.session_id ?? hook.sessionId });
      console.log(
        JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }),
      );
    }
  } catch {
    /* a hook must never break the session */
  }
} else if (cmd === 'tool-check') {
  // PostToolUse hook (installed with --alerts): tell the user, once per tool per session, about a very large tool
  // result and what to ask for next time. Never reaches the model.
  try {
    {
      const hook = JSON.parse(readStdin());
      if (claudeHookInGrok(hook)) process.exit(0);
      const host = hookHost();
      if (host === 'grok') settleGrokReceipts();
      const notice = runToolCheck(hook, host);
      if (notice) console.log(JSON.stringify({ systemMessage: notice }));
    }
  } catch {
    /* a hook must never break the session */
  }
} else if (cmd === 'subagent-receipt') {
  // SubagentStop hook: price the finished subagent against the 5-hour window and log it (for budgets and results).
  // The receipt is shown to the user (systemMessage, never the model). Internal agents (empty type) are skipped.
  try {
    const hook = JSON.parse(readStdin());
    // Claude Code and Codex send snake_case; Grok sends `sessionId` and `subagentType`. Every host clears the duplicate hold
    // and gets a receipt: Claude's from its transcript, Codex's from the child rollout, Grok's from the child session ledger.
    const path = hook?.agent_transcript_path;
    const host = stopHost(hook);
    clearSpawn(hook, host);
    if (host !== 'claude') {
      const type = String(hook?.agent_type ?? hook?.subagentType ?? hook?.agentType ?? '');
      if (host === 'grok') settleGrokReceipts();
      const got = type ? hostSubagentUsage(hook) : null;
      // Grok has not written this subagent's usage yet (it does a moment after the stop): park it for the next hook.
      if (!got?.usage.calls && host === 'grok' && type) deferReceipt(now, type, hook);
      if (got?.usage.calls) {
        const { usage } = got;
        logSubagent({
          t: now,
          src: got.src,
          id: hook.agent_id ?? hook.subagentId,
          sid: hook.session_id ?? hook.sessionId,
          type,
          calls: usage.calls,
          fresh: usage.fresh,
          read: usage.read,
          ...(usage.usd === null ? {} : { usd: usage.usd }),
        });
        console.log(JSON.stringify({ systemMessage: receiptMessage(type, usage, null, usage.usd) }));
      }
    } else if (hook?.agent_type && typeof path === 'string') {
      const u = subagentUsage(path);
      const calib = loadValue().calib;
      const pct = calib ? windowPct(calib, { writes: u.fresh, reads: u.read }) : null;
      if (u.calls) {
        logSubagent({
          t: now,
          id: hook.agent_id,
          sid: hook.session_id,
          type: hook.agent_type,
          calls: u.calls,
          fresh: u.fresh,
          read: u.read,
          ...(pct === null ? {} : { pct }),
        });
        console.log(JSON.stringify({ systemMessage: receiptMessage(hook.agent_type, u, pct) }));
      }
    }
  } catch {
    /* a hook must never break the session */
  }
} else if (cmd === 'codex-notify') {
  // Codex has no status line to raise a notification from. A Stop hook (installed with --guard) calls this with --hook; at most
  // every few minutes it starts the check below in the background, so no Codex turn waits on reading the rollouts.
  try {
    if (args.includes('--hook')) {
      // This hook needs no payload. Reading stdin can block past Codex's Stop deadline.
      if (notifyEnabled() && codexNotifyDue(now))
        spawn(process.execPath, [fileURLToPath(import.meta.url), 'codex-notify'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (notifyEnabled()) {
      notifyChanges(
        forecastAll(oneClaudeAccount(await readCodex(now - KEEP_MS)), now).filter((f) => f.src === 'codex'),
        clock,
      );
    }
  } catch {
    /* a hook must never break the session */
  }
} else if (cmd === 'plan') {
  if (args[0] === 'set') {
    const id = args[1];
    if (id !== 'off' && !(id in PLANS)) {
      console.log('Usage: limitcast plan set <pro|max5|max20>|off');
      process.exit(1);
    }
    setPlan(id === 'off' ? null : /** @type {keyof typeof PLANS} */ (id));
    console.log(id === 'off' ? 'Plan forgotten.' : `Plan set to Claude ${PLANS[/** @type {keyof typeof PLANS} */ (id)].name}. Run: limitcast plan`);
    process.exit(0);
  }
  const planDays = Math.max(1, Number(flag('--days') ?? 28));
  recordPeaks(load(now - KEEP_MS), now);
  const plan = getPlan();
  const prices = planPrices();
  const advice = advise(plan, planStats(loadPeaks(), now, planDays), prices);
  const out = [
    '# limitcast plan',
    '',
    `Claude plan: ${plan ? `${PLANS[plan].name}, ${fmtUsd(prices[plan])} a month` : 'not set'}`,
    '',
    ...advice.lines,
  ];
  const used = (await readUsage(now - planDays * 86400_000, {})).filter((u) => u.src === 'claude');
  const cost = costOf(used);
  if (plan && cost.priced) {
    const span = Math.min(planDays, Math.max(1, (now - Math.min(...used.map((u) => u.t))) / 86400_000));
    out.push(
      '',
      `At API list prices your Claude Code tokens of the last ${Math.round(span)} days would have cost ${fmtUsd(cost.total)} (about ${fmtUsd((cost.total * 30) / span)} a month at this pace), against ${fmtUsd(prices[plan])} for your plan.`,
    );
  }
  out.push(
    '',
    '_From the peak of every 5-hour and weekly window limitcast has seen; plan prices and multipliers from claude.com/pricing, 2026-10-26._',
  );
  console.log(forTerminal(out.join('\n')));
  process.exit(0);
} else if (cmd === 'subagent-model') {
  const [type, model] = args;
  if (type && (model === undefined || (model !== 'off' && !validModel(model)))) {
    console.log(
      'Usage: limitcast subagent-model <type> <sonnet|opus|haiku|claude-id|grok-id>|off\n       limitcast subagent-model            list them',
    );
    process.exit(1);
  }
  if (type) {
    const next = model === 'off' ? null : model;
    setSubagentModel(type, next);
    applyGrokSubagentModel(type, next);
  }
  const pinned = Object.entries(getSubagentModels());
  console.log(pinned.length ? pinned.map(([t, m]) => `${t}: ${m}`).join('\n') : 'No subagent type is pinned to a model.');
  const ran = new Map();
  for (const e of loadSubagents(now - 30 * 86400_000)) if (e.type) ran.set(e.type, (ran.get(e.type) ?? 0) + 1);
  if (ran.size)
    console.log(
      `\nTypes you ran in the last 30 days: ${[...ran]
        .sort((a, b) => b[1] - a[1])
        .map(([t, n]) => `${t} (${n})`)
        .join(', ')}`,
    );
  if (pinned.length) {
    console.log(
      '\nNew subagents of these types run on that model unless the spawn names one itself. Needs the guard: limitcast install --guard, then restart Claude Code.',
    );
    if (pinned.some(([, m]) => /^grok-/i.test(m))) console.log('Grok also writes [subagents.models] in ~/.grok/config.toml; restart Grok.');
  } else console.log('\nExample: limitcast subagent-model Explore haiku');
  process.exit(0);
} else if (cmd === 'budget') {
  if (args[0] === 'grok') {
    const win = args[1] === '7d' || args[1] === '5h' ? args[1] : '5h';
    const value = args[1] === '7d' || args[1] === '5h' ? args[2] : args[1];
    if (value !== undefined && value !== 'off' && !(Number(value) > 0)) {
      console.log('Usage: limitcast budget grok <usd>|off    (5-hour dollar cap)\n       limitcast budget grok 7d <usd>|off');
      process.exit(1);
    }
    if (value !== undefined) setGrokBudget(value === 'off' ? null : Number(value), win);
    const budget = getGrokBudget();
    const spend = grokSpend(now);
    const cap = budget?.[win];
    const used = spend?.[win];
    console.log(
      cap
        ? `Grok ${win} budget: $${cap}. Spent this window: $${(used ?? 0).toFixed(2)} (${Math.min(100, ((used ?? 0) / cap) * 100).toFixed(0)}%). The guard holds new spawn_subagent calls when this window is on pace to run out.`
        : `No Grok ${win} dollar cap. Spent this window: $${(used ?? 0).toFixed(2)}. Grok stores spend, not a % used; set a cap so the guard can block: limitcast budget grok 5`,
    );
    if (getGrokBudget() && !installedFeatures().guard && grokPresent())
      console.log('The budget is enforced by the guard: limitcast install --guard (then restart Grok).');
    process.exit(0);
  }
  if (args[0] === 'session') {
    const value = args[1];
    const usd = Number(value);
    if (value !== undefined && value !== 'off' && !(Number.isFinite(usd) && usd > 0 && usd <= 1_000_000)) {
      console.log('Usage: limitcast budget session <usd>|off    (a dollar cap per Claude Code session, at API list prices)');
      process.exit(1);
    }
    if (value !== undefined) setSessionCap(value === 'off' ? null : usd);
    const cap = getSessionCap();
    console.log(
      cap
        ? `Session cap: $${cap.toFixed(2)} per Claude Code session, at API list prices (subagents included). You get a notice at 80%; at the cap your next message is held once (send it again to go ahead) and new subagents are held. Change it: limitcast budget session <usd>`
        : 'No session dollar cap. For API-billed use, set one: limitcast budget session 5',
    );
    if (cap && !installedFeatures().guard) console.log('The cap is enforced by the guard: limitcast install --guard');
    process.exit(0);
  }
  if (args[0] === 'type') {
    const type = args[1]?.trim();
    const value = args[2];
    const count = Number(value);
    if (!type || (value !== undefined && value !== 'off' && !(Number.isInteger(count) && count >= 1 && count <= 100))) {
      console.log('Usage: limitcast budget type <subagent-type> <count per session, 1-100>|off');
      process.exit(1);
    }
    if (value !== undefined) setTypeCap(type, value === 'off' ? null : count);
    const cap = getTypeCaps().get(type.toLowerCase());
    console.log(
      cap
        ? `${type}: at most ${cap} new subagent${cap === 1 ? '' : 's'} of this type per session. The guard holds the next one on Claude Code, Codex and Grok. Raise it: limitcast budget type ${type} <count>`
        : `No per-session cap for ${type}. Set one: limitcast budget type ${type} 1`,
    );
    if (cap && !installedFeatures().guard) console.log('The cap is enforced by the guard: limitcast install --guard');
    process.exit(0);
  }
  if (args[0] === 'today') {
    if (args[1] !== undefined && args[1] !== 'on' && args[1] !== 'off') {
      console.log('Usage: limitcast budget today on|off');
      process.exit(1);
    }
    if (args[1]) setTodayHold(args[1] === 'on');
    console.log(
      getTodayHold()
        ? "Daily hold is on: the guard holds new subagents once today's share of a weekly window is used up, until midnight. Turn it off: limitcast budget today off"
        : "Daily hold is off: you get a notification at 80% of today's share (limitcast notify on), nothing is held. Hold new subagents past it: limitcast budget today on",
    );
    if (getTodayHold() && !installedFeatures().guard) console.log('The hold is enforced by the guard: limitcast install --guard');
    process.exit(0);
  }
  if (args[0] === 'run') {
    const value = args[1];
    const tokens = Number(value);
    if (value !== undefined && value !== 'off' && !(Number.isInteger(tokens) && tokens >= 1000 && tokens <= 50_000_000)) {
      console.log('Usage: limitcast budget run <tokens, 1000-50000000>|off');
      process.exit(1);
    }
    if (value !== undefined) setRunCap(value === 'off' ? null : tokens);
    const cap = getRunCap();
    console.log(
      cap
        ? `Per-run cap: ${cap} new tokens. Once a Claude Code subagent's own transcript passes that, its next tool call is held. Raise it: limitcast budget run <tokens>. Turn it off: limitcast budget run off. The guard installs the run-budget hook, which checks every tool; Read and Grep are also checked by tool-limit. Then restart Claude Code.`
        : 'No per-run token cap. Set one: limitcast budget run 200000',
    );
    if (cap && !installedFeatures().guard) console.log('The cap is enforced by the guard: limitcast install --guard');
    process.exit(0);
  }
  const value = args[1];
  if (args[0] !== 'subagents' || (value !== undefined && value !== 'off' && !(Number(value) > 0 && Number(value) <= 100))) {
    console.log(
      'Usage: limitcast budget subagents <percent of the 5-hour window, 1-100>|off\n       limitcast budget type <subagent-type> <count per session, 1-100>|off\n       limitcast budget run <tokens, 1000-50000000>|off\n       limitcast budget grok <usd>|off\n       limitcast budget session <usd>|off\n       limitcast budget today on|off',
    );
    process.exit(1);
  }
  if (value !== undefined) setBudget(value === 'off' ? null : Number(value));
  const budget = getBudget();
  const samples = oneClaudeAccount(load(now - KEEP_MS));
  const start = windowStart(forecastAll(samples, now), now);
  const spent = budgetSpent(loadSubagents(start), new Set(samples.map((s) => s.sid)), new Set(load(now - KEEP_MS).map((s) => s.sid)));
  console.log(
    budget
      ? `Subagent budget: ${budget}% of each 5-hour window. Used this window so far: ≈${spent.toFixed(1)}%. Once it's spent, the guard holds new subagents until the window resets.`
      : `No subagent budget. Subagents used ≈${spent.toFixed(1)}% of this 5-hour window so far. Set one: limitcast budget subagents 15`,
  );
  if (budget && !installedFeatures().guard) console.log('The budget is enforced by the guard: limitcast install --guard');
  if (budget && !loadValue().calib)
    console.log(
      'limitcast prices subagents from your own limit readings, which takes about a day of use; until then nothing counts against the budget.',
    );
} else if (cmd === 'jobs') {
  if (args[0] !== 'lean') {
    console.log('Usage: limitcast jobs lean [--check] [--days N]');
    process.exit(1);
  }
  const since = now - days() * 86400_000;
  const r = attribute(await whySessions(claudeRoot(), since), since);
  const file = join(stateDir(), 'job-baselines.json');
  /** @type {Record<string, {tokens:number, at:number}>} */
  let saved = {};
  if (args.includes('--check')) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed;
    } catch {
      saved = {};
    }
    console.log(forTerminal(leanReport(r, saved)));
  } else {
    console.log(forTerminal(leanReport(r, {})));
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(file, JSON.stringify(leanBaseline(r)));
    console.log('Saved start sizes. After the jobs run again: limitcast jobs lean --check');
  }
  process.exit(0);
} else if (cmd === 'install') {
  const wantGuard = args.includes('--guard');
  const wantAlerts = args.includes('--alerts');
  const firstGuard = wantGuard && !installedFeatures().guard;
  if (firstGuard) {
    updateConfig((cfg) => (Object.hasOwn(cfg, 'subagentTypeCaps') ? cfg : { ...cfg, subagentTypeCaps: { 'general-purpose': 3 } }));
  }
  for (const c of install({ guard: wantGuard, alerts: wantAlerts, optimize: args.includes('--optimize') })) console.log(`✓ ${c}`);
  if (firstGuard && getTypeCaps().get('general-purpose') === 3) console.log('General-purpose subagents: at most 3 per session.');
  if (ensureDefaultKeep().seeded) console.log('Kept ego-browser: trim --apply will not turn it off. Add more with limitcast trim keep <name>.');
  console.log('Restart Claude Code, Codex and Grok to load it. Then: limitcast doctor');
  if (wantGuard && grokPresent() && !getGrokBudget())
    console.log('Grok stores spend, not a % used. Set a 5-hour dollar cap so the guard can block: limitcast budget grok <usd>');
  // First run: show the number that matters right away, and what comes next.
  try {
    const latest = await latestInteractiveTranscript(claudeRoot());
    if (latest) {
      recordOverhead(snapshot(latest));
      /** @type {Map<string, number>} */
      const groups = new Map();
      for (const p of latest.pieces) groups.set(p.group, (groups.get(p.group) ?? 0) + p.chars);
      const k = (/** @type {number} */ c) => `${(c / 4000).toFixed(1)}k`;
      const total = [...groups.values()].reduce((a, c) => a + c, 0);
      const top = [...groups].sort((a, b) => b[1] - a[1]).slice(0, 3);
      console.log(
        [
          '',
          `Your last Claude Code session loaded ~${k(total)} tokens of hooks, MCP servers, skills and instruction files before you typed`,
          `(biggest: ${top.map(([g, c]) => `${g} ${k(c)}`).join(', ')}). It's re-sent on every turn and to every subagent.`,
          'See what you never use: limitcast trim',
        ].join('\n'),
      );
    }
  } catch {
    /* no transcripts yet */
  }
  console.log(`In a week, \`limitcast results\` shows every limit you hit and how far ahead limitcast warned you.`);
} else if (cmd === 'uninstall') {
  const changes = uninstall();
  console.log(changes.length ? changes.map((c) => `✓ ${c}`).join('\n') : 'Nothing to remove.');
} else if (cmd === 'onboard') {
  const checks = await healthChecks();
  let features = { statusLine: false, guard: false, alerts: false };
  try {
    features = installedFeatures();
  } catch {
    /* invalid settings are explained by doctor */
  }
  const latest = await latestInteractiveTranscript(claudeRoot());
  const providers = [];
  if (existsSync(settingsPath()) || latest) providers.push('Claude Code');
  if (existsSync(codexConfigPath())) providers.push('Codex');
  if (grokPresent()) providers.push('Grok');
  console.log(
    forTerminal(
      onboardingReport({
        checks,
        features,
        providers,
        contextTokens: latest ? latest.pieces.reduce((n, p) => n + p.chars, 0) / 4 : null,
      }),
    ),
  );
} else if (cmd === 'doctor') {
  if (args.includes('--fix')) {
    // Re-install what is installed, with this Node and this copy of limitcast (after a Node upgrade, say).
    const f = installedFeatures();
    if (!f.statusLine) console.log('limitcast is not installed. Run `limitcast install` first.');
    else {
      for (const c of install({ guard: f.guard, alerts: f.alerts, optimize: f.optimize })) console.log(`✓ ${c}`);
      ensureDefaultKeep();
      console.log('Restart Claude Code, Codex and Grok to load it. Codex asks you to approve the guard again: start Codex and accept it.');
    }
  }
  const checks = await healthChecks();
  saveHealth(checks);
  // The key in Codex's config.toml only says a hook was approved once, not that this version of it was. When limitcast has hooks
  // in Codex, ask Codex itself which ones it trusts (it takes a second, so it belongs here and not in the daily background check).
  try {
    if (readFileSync(codexHooksPath(), 'utf8').includes('limitcast')) {
      const rows = await codexHooks();
      const line = rows ? trustLine(rows) : null;
      if (line) {
        const at = checks.findIndex((c) => c.line.startsWith('Codex subagent guard installed'));
        if (at >= 0) checks.splice(at, 1);
        checks.push(line);
      }
    }
  } catch {
    /* no Codex hooks file, or Codex did not answer: the checks above stand */
  }
  // Memory is per project: shown here, but kept out of the saved health that the daily background check overwrites.
  const mem = memoryCheck(scanMemory(memoryDir()));
  if (mem) checks.push(mem);
  for (const c of checks) console.log(`${c.ok ? '✓' : '✗'} ${c.line}`);
  for (const note of [upgradeNote(VERSION), updateNote(VERSION), appNote(VERSION)]) if (note) console.log(`\n${note}`);
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
} else if (cmd === 'grok-usage') {
  const arg = args.find((a) => !a.startsWith('-'));
  if (args.includes('--refresh')) {
    await refreshGrokQuota(now, { force: true }); // the background refresh the status line starts
  } else if (arg && arg !== 'on' && arg !== 'off') {
    console.log('usage: limitcast grok-usage [on|off]');
    process.exit(2);
  } else if (arg === 'on' && !grokPresent()) {
    console.log('Grok is not installed here (no ~/.grok), so there is no usage to read.');
    process.exit(1);
  } else {
    if (arg) setGrokQuota(arg === 'on');
    if (arg === 'on')
      console.log(
        'Grok weekly usage is on. About every 5 minutes limitcast reads the login Grok keeps in ~/.grok/auth.json. A Cursor login is sent only to api2.cursor.sh; otherwise the xAI login is sent only to grok.com. It is never stored or logged. Turn it off: limitcast grok-usage off',
      );
    if (arg === 'off') console.log('Grok weekly usage is off. limitcast no longer reads your Grok login or contacts Cursor or grok.com.');
    else if (grokQuotaEnabled()) {
      const q = await refreshGrokQuota(now, { force: arg === 'on' });
      console.log(
        q.ok
          ? `Grok ${q.label?.toLowerCase()}: ${Math.round(q.pct ?? 0)}% used${q.reset ? `, resets ${new Date(q.reset * 1000).toLocaleString()}` : ''}`
          : `Grok usage unavailable: ${q.error ?? 'no reading yet'}`,
      );
      if (!q.ok) process.exit(1);
    } else console.log('Grok weekly usage is off. Turn it on: limitcast grok-usage on');
  }
} else if (cmd === 'memory') {
  const dir = args.find((a) => !a.startsWith('-')) ?? memoryDir();
  console.log(memoryReport(scanMemory(dir), dir));
} else if (cmd === 'report' || cmd === 'trim') {
  const since = now - days() * 86400_000;
  if (cmd === 'report' && (args.includes('--json') || args.includes('--csv'))) {
    // Scripts and spreadsheets: flat rows from the local logs. Same period flags as the Markdown report.
    const asJson = args.includes('--json');
    if ((asJson && args.includes('--csv')) || args.includes('--why') || args.includes('--jobs')) {
      console.error('--json and --csv are separate exports (--csv = rows for a spreadsheet); they do not combine with each other, --why or --jobs.');
      process.exit(1);
    }
    const usage = await readUsage(since);
    const text = asJson ? `${JSON.stringify(usageJson(usage, { since, now }), null, 2)}\n` : usageCsv(usageRows(usage));
    const to = flag('--out');
    if (to) {
      writeFileSync(to, text);
      console.log(`Wrote ${to}`);
      process.exit(0);
    }
    process.stdout.write(text, () => process.exit(0)); // exit only after a pipe has taken it all
    await new Promise(() => {});
  }
  if (cmd === 'trim' && args.includes('--share') && (args[0] === 'keep' || args.includes('--apply') || args.includes('--undo'))) {
    console.error('--share is read-only; run keep, --apply, or --undo separately.');
    process.exit(1);
  }
  if (cmd === 'trim' && args[0] !== 'keep' && !args.includes('--undo') && !args.includes('--share')) ensureDefaultKeep();
  if (cmd === 'trim' && args.includes('--apply') && applyBlocked(getKeep(), args.includes('--yes'))) {
    console.log(APPLY_BLOCKED);
    process.exit(1);
  }
  const monthSince = now - 30 * 86400_000;
  if (cmd === 'trim' && args[0] === 'keep') {
    // The keep-list: servers and skills `trim --apply` never touches (Claude, Codex and Grok).
    const drop = args[1] === '--remove';
    const names = args
      .slice(drop ? 2 : 1)
      .join(',')
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);
    if (names.length) editKeep((keep) => (drop ? keep.filter((k) => !isKept(names, k)) : [...keep, ...names]));
    const keep = getKeep();
    console.log(keep.length ? `Kept by \`trim --apply\`: ${keep.join(', ')}` : 'Nothing on the keep-list. Example: limitcast trim keep ego-browser');
    process.exit(0);
  }
  if (cmd === 'trim' && args.includes('--codex')) {
    // Codex: AGENTS.md and the MCP servers in ~/.codex/config.toml.
    if (args.includes('--undo')) {
      const e = undoCodexTrim();
      console.log(
        e ? `✓ Back to how they were: ${e.servers.map((s) => s.name).join(', ')}. Takes effect in your next Codex session.` : 'Nothing to undo.',
      );
      process.exit(0);
    }
    if (!existsSync(codexConfigPath())) {
      console.log(
        args.includes('--share')
          ? 'Codex context summary: unavailable (no setup found).'
          : `No Codex setup found (${codexConfigPath()}). Set CODEX_HOME if Codex keeps it elsewhere.`,
      );
      process.exit(0);
    }
    const servers = codexServers(readFileSync(codexConfigPath(), 'utf8'));
    const usedCodex = await codexUsedServers(since);
    const usedCodexMonth = days() >= 30 ? null : await codexUsedServers(monthSince);
    const r = codexTrimReport({
      servers,
      used: usedCodex,
      usedMonth: usedCodexMonth,
      startup: await codexStartup(),
      days: days(),
      keep: getKeep(),
    });
    if (args.includes('--apply')) {
      const changed = applyCodexTrim(r.unused);
      console.log(
        (changed.length
          ? `✓ Turned off ${changed.length} Codex MCP servers (enabled = false in ${codexConfigPath()}): ${changed.map((s) => s.name).join(', ')}\nTakes effect in your next Codex session. Undo: limitcast trim --codex --undo`
          : r.unknown.length
            ? 'Nothing to turn off: usage history is missing or incomplete, so unverified servers stay on.'
            : 'Nothing to turn off: every server that is on was used or is on your keep-list.') + keptNote(r.kept),
      );
    } else
      console.log(
        args.includes('--share')
          ? `Codex trim: ${r.unused.length} unused MCP servers, ${r.kept.length} kept.${r.standing.length ? ` ${r.standing.length} used in the last 30 days and left on.` : ''} Totals only; no names or paths. https://limitcast.dev`
          : forTerminal(r.text),
      );
    process.exit(0);
  }
  if (cmd === 'trim' && args.includes('--grok')) {
    if (args.includes('--undo')) {
      const e = undoGrokTrim();
      console.log(
        e ? `✓ Back to how they were: ${e.servers.map((s) => s.name).join(', ')}. Takes effect in your next Grok session.` : 'Nothing to undo.',
      );
      process.exit(0);
    }
    if (!existsSync(grokConfigPath())) {
      console.log(
        args.includes('--share')
          ? 'Grok context summary: unavailable (no setup found).'
          : `No Grok setup found (${grokConfigPath()}). Set GROK_HOME if Grok keeps it elsewhere.`,
      );
      process.exit(0);
    }
    const r = grokTrimReport({
      servers: grokServers(),
      used: grokUsedServers(since),
      usedMonth: days() >= 30 ? null : grokUsedServers(monthSince),
      startup: grokStartup(),
      days: days(),
      keep: getKeep(),
    });
    if (args.includes('--apply')) {
      const changed = applyGrokTrim(r.unused);
      console.log(
        (changed.length
          ? `✓ Turned off ${changed.length} Grok MCP servers (enabled = false in ${grokConfigPath()}): ${changed.map((s) => s.name).join(', ')}\nTakes effect in your next Grok session. Undo: limitcast trim --grok --undo`
          : r.unknown.length
            ? 'Nothing to turn off: usage history is missing or incomplete, so unverified servers stay on.'
            : 'Nothing to turn off: every server that is on was used or is on your keep-list.') + keptNote(r.kept),
      );
    } else
      console.log(
        args.includes('--share')
          ? `Grok trim: ${r.unused.length} unused MCP servers, ${r.kept.length} kept.${r.standing.length ? ` ${r.standing.length} used in the last 30 days and left on.` : ''} Totals only; no names or paths. https://limitcast.dev`
          : forTerminal(r.text),
      );
    process.exit(0);
  }
  /** @type {import('../src/trim.mjs').Activity} */
  const used = { skills: new Set(), mcp: new Set() };
  const jobs = cmd === 'report' && args.includes('--jobs');
  const why = cmd === 'report' && args.includes('--why');
  const usage = why || jobs ? [] : await readUsage(since, {}, cmd === 'trim' ? used : undefined);
  /** @type {import('../src/trim.mjs').Activity|null} */
  let usedMonth = null;
  if (cmd === 'trim' && days() < 30) {
    usedMonth = { skills: new Set(), mcp: new Set() };
    await readUsage(monthSince, {}, usedMonth);
  }
  let text;
  if (why || jobs) {
    const host = flag('--src');
    if (host && host !== 'claude' && host !== 'codex' && host !== 'grok') {
      console.error('Usage: limitcast report --why [--src claude|codex|grok] [--days N]');
      process.exit(1);
    }
    if ((host === 'codex' || host === 'grok') && jobs) {
      console.error('limitcast report --jobs reads Claude Code transcripts. For Codex or Grok: limitcast report --why --src codex|grok');
      process.exit(1);
    }
    if (why && (host === 'codex' || host === 'grok')) {
      text = hostWhyReport(await readUsage(since), { since, now, src: host });
    } else {
      const r = attribute(await whySessions(claudeRoot(), since), since);
      saveToolStats(toolStats(r.tools));
      text = jobs ? jobsReport(r, { since, now }) : whyReport(r, { since, now, calib: loadValue().calib });
    }
  } else if (cmd === 'report') text = burnReport(usage, { since, now });
  else {
    // Prefer the measured starting context of the latest interactive session; older Claude Code logs fall back to estimates.
    const latest = await latestInteractiveTranscript(claudeRoot());
    if (latest) recordOverhead(snapshot(latest));
    // Plugin and bundled skills ignore skillOverrides: never suggest hiding them.
    if (latest) markHideable(latest.pieces, hideableSkillNames(transcriptCwd(latest.file) ?? process.cwd()));
    // The share view omits private names; the local view includes actionable detail.
    if (args.includes('--apply') || args.includes('--undo')) {
      console.log(args.includes('--undo') ? undoMessage(undoTrim()) : applyMessage(latest, used, usedMonth));
      process.exit(0);
    }
    const keep = getKeep();
    if (latest && args.includes('--share')) text = shareSummary(baseline(usage), latest, used, days(), keep, usedMonth);
    else
      text = latest
        ? startupReport(baseline(usage), latest, used, days(), keep, usedMonth)
        : trimReport(baseline(usage), contributors(), used, days(), args.includes('--share'));
    if (latest && !args.includes('--share')) {
      const still = stillLoading(latest);
      text += still.length
        ? `\n\nStill loading after \`trim --apply\`: ${still.join(', ')}. A Claude Code session that was running may have rewritten ~/.claude.json; quit Claude Code and run \`limitcast trim --apply\` again.`
        : measuredSavings(latest.pieces, used, keep, usedMonth).tokens > 0
          ? '\n\nApply these cuts: `limitcast trim --apply` turns off MCP servers quiet for 30 days and hides unused skills (backed up; `limitcast trim --undo` reverses it).'
          : '';
    }
  }
  const out = flag('--out');
  if (out) {
    writeFileSync(out, `${text}\n`);
    console.log(cmd === 'trim' && args.includes('--share') ? 'Wrote shared summary.' : `Wrote ${out}`);
  } else console.log(forTerminal(text));
} else if (cmd === 'drift') {
  // SessionStart hook: tells the user (systemMessage, never the model's context) when starting context grew.
  const hook = args.includes('--hook');
  const host = hookHost();
  if (host === 'grok') settleGrokReceipts();
  try {
    // Claude Code: the last interactive transcript. Codex and Grok (`--src`): the sizes their last interactive session logged.
    const claudeLatest = host === 'claude' ? await latestInteractiveTranscript(claudeRoot()) : null;
    const start = host === 'codex' ? await codexStartup() : host === 'grok' ? grokStartup() : null;
    const latest = claudeLatest ?? start;
    const d = claudeLatest
      ? recordOverhead(snapshot(claudeLatest))
      : start && host !== 'claude'
        ? recordOverhead(hostSnapshot(host, start), host)
        : null;
    if (hook) {
      const lines = d?.alert ? [driftMessage(d, host)] : [];
      // A host rewrite cannot be distinguished from a user edit: preserve the current settings.
      const re = host === 'claude' ? reapplyTrim() : { reapplied: [], released: [] };
      if (re.released.length)
        lines.push(`limitcast: ${re.released.length} trim settings changed; your current choices were preserved. Run limitcast trim to review.`);
      // Once a week, what limitcast did: shown to the user at session start, never to the model.
      if (weeklyDue(now)) {
        const since = now - 7 * 86400_000;
        const samples = [...load(since), ...(await readCodex(since)), ...grokHistory(since, now)];
        const s = loadOverhead();
        // The daily rollup keeps the value record current; a session-start hook must not scan transcripts itself.
        const week = valuePeriod(loadValue(), since, now);
        lines.push(weeklyLine(resultsStats({ now, days: 7, samples, blocks: loadBlocks(since) }), s ? savedPerSession(s) : null, week.tokens));
      }
      if (lines.length) console.log(JSON.stringify({ systemMessage: lines.join('\n') }));
    } else if (!latest) console.log(`No interactive ${host === 'claude' ? 'Claude Code' : host === 'codex' ? 'Codex' : 'Grok'} session found yet.`);
    else if (!d) console.log('Starting context recorded. limitcast will tell you when it grows.');
    else console.log(d.alert ? forTerminal(driftMessage(d, host)) : 'No meaningful change in your starting context since the last session.');
  } catch (e) {
    if (!hook) throw e; // a hook must never break session start
  }
} else if (cmd === 'saved') {
  const latest = await latestInteractiveTranscript(claudeRoot());
  if (latest) recordOverhead(snapshot(latest));
  const s = loadOverhead();
  console.log(
    forTerminal(s ? savedSummary(s, await countInteractiveSince(claudeRoot(), s.first.at)) : 'Nothing measured yet. Run `limitcast trim` first.'),
  );
} else if (cmd === 'results') {
  const since = now - days() * 86400_000;
  let saved = '';
  let perSession = null;
  /** @type {{first:number, last:number}|null} */
  let start = null;
  const latest = await latestInteractiveTranscript(claudeRoot());
  if (latest) recordOverhead(snapshot(latest));
  const s = loadOverhead();
  start = s ? { first: s.first.chars, last: s.last.chars } : null;
  perSession = s ? savedPerSession(s) : null;
  saved =
    s && !args.includes('--share')
      ? savedSummary(s, 0).split('\n')[0] // the per-session drop; the value section above has the totals
      : 'Run `limitcast trim` once to record your starting context, then check back here.';
  const samples = [...load(since), ...(await readCodex(since)), ...grokHistory(since, now)];
  const blocks = loadBlocks(since);
  const usage = await readUsage(Math.min(since - days() * 86400_000, now - KEEP_MS), {}); // one read feeds both below
  const value = await refreshValue(usage);
  const totals = valueTotals(value);
  const insight = periodInsights({ value, usage: usage.filter((u) => u.t >= since - days() * 86400_000), blocks, since, until: now });
  if (args.includes('--share'))
    console.log(
      resultsShare(resultsStats({ now, days: days(), samples, blocks }), {
        days: days(),
        savedPerSession: perSession,
        notResent: totals.tokens,
      }) +
        '\n' +
        insightsShare(insight),
    );
  else if (args.includes('--html')) {
    // Overview first, then results, the current windows and the burn report. One file, no network.
    const rows = forecastAll(oneClaudeAccount([...load(now - KEEP_MS), ...(await readCodex(now - KEEP_MS)), ...grokSamples(now)]), now);
    const quotaReadings = grokQuotaSamples(now);
    const grokCap = quotaReadings.length === 0 && (getGrokBudget()?.['7d'] ?? 0) > 0;
    let grokNote = '';
    if (!rows.some((f) => f.src === 'grok' && f.win === '7d')) {
      const gq = grokQuotaEnabled() ? readGrokQuota() : null;
      if (gq && !gq.ok) grokNote = `weekly usage unavailable (${gq.error ?? 'no reading yet'})`;
      else if (gq?.label && gq.label !== 'Weekly' && Number.isFinite(gq.pct))
        grokNote = `plan reports ${gq.label.toLowerCase()} usage, ${Math.round(gq.pct)}% used. Not a weekly window.`;
    }
    const burn = burnReport(
      usage.filter((u) => u.t >= since),
      { since, now },
    ).replace(/^(#{1,2}) /gm, '#$1 ');
    const md = [
      insightsReport(insight),
      resultsReport({
        now,
        days: days(),
        samples,
        blocks,
        saved,
        value: valueSection(totals, { now, start }),
        subagents: loadSubagents(since),
      }),
      '## Right now',
      '```',
      rows.length ? table(rows) : 'No readings yet.',
      '```',
      burn,
    ].join('\n\n');
    const out = flag('--out') ?? join(stateDir(), 'dashboard.html');
    const periodStats = resultsStats({ now, days: days(), samples, blocks });
    let sources = [];
    try {
      sources = whySlices(attribute(await whySessions(claudeRoot(), since), since));
    } catch {
      sources = [];
    }
    let extra = null;
    try {
      extra = parseExtraUsage(readFileSync(extraUsagePath(), 'utf8'), now);
    } catch {
      extra = null;
    }
    const windowOpt = {
      rows,
      grokCap,
      grokNote,
      binding: bindingLine(rows, getGrokBudget(), clock, quotaReadings.length > 0),
      hits: periodStats.hits,
      sources,
      project: topClaudeProject(usage.filter((u) => u.t >= since)),
      guard: {
        hit: periodStats.outcomes.filter((o) => o.outcome === 'hit').length,
        under: periodStats.outcomes.filter((o) => o.outcome === 'under').length,
        open: periodStats.outcomes.filter((o) => o.outcome === 'open').length,
      },
      extra,
    };
    let model = null;
    let overview;
    try {
      model = overviewModel({
        now,
        days: days(),
        value,
        totals,
        start,
        insight,
        stripBlocks: loadBlocks(stripStart(now)),
        hasReadings: Boolean(totals.since) || samples.length > 0,
      });
      overview = overviewHtml(model, windowOpt);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unreadable readings';
      console.error(`Overview unavailable: ${message}`);
      if (existsSync(out)) {
        console.error(`Left ${out} unchanged.`);
        process.exitCode = 1;
        overview = '';
      } else overview = emptyOverview(days());
    }
    if (overview) {
      const page = htmlPage(md, { title: 'What Limitcast measured', generated: new Date(now).toLocaleString(), overview });
      if (!dashboardPageComplete(page)) {
        console.error('Dashboard page was incomplete, so the previous file was left in place.');
        process.exitCode = 1;
      } else {
        try {
          mkdirSync(dirname(out), { recursive: true });
          writeAtomic(out, page);
          // The menu belongs beside the default dashboard. A chosen --out file gets no sibling that could replace the user's own.
          if (!flag('--out')) {
            const menu = menuDocument(model, windowOpt, { dashboardHref: basename(out), span: process.env.LIMITCAST_MENU_SPAN });
            if (dashboardPageComplete(menu)) writeAtomic(join(dirname(out), 'menu.html'), menu);
          }
          console.log(`Wrote ${out}`);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'write failed';
          console.error(`Could not write ${out}: ${message}`);
          process.exitCode = 1;
        }
      }
    }
    if (!process.exitCode && !args.includes('--no-open') && existsSync(out)) {
      const opener = spawn(
        ...hostCommand(process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [out]),
        { detached: true, stdio: 'ignore', windowsHide: true },
      );
      opener.on('error', () => {});
      opener.unref();
    }
  } else
    console.log(
      forTerminal(
        [
          insightsReport(insight),
          resultsReport({
            now,
            days: days(),
            samples,
            blocks,
            saved,
            value: valueSection(totals, { now, start }),
            subagents: loadSubagents(since),
          }),
        ].join('\n\n'),
      ),
    );
} else if (cmd === 'app') {
  process.exit(installApp({ open: !args.includes('--no-open') }));
} else if (cmd === 'panel') {
  process.exit(startPanel({ script: fileURLToPath(new URL(import.meta.url)) }));
} else if (cmd === 'notify') {
  // Desktop notifications from the status line (opt-in).
  const what = args[0];
  if (what === 'ntfy' || what === 'webhook') {
    // Phone (ntfy) or Slack/Discord: every notification also goes there; setting one turns notifications on.
    const err = args[1] ? setChannel(what, args[1]) : 'Usage: limitcast notify ntfy <topic|https-url>|off, or notify webhook <https-url>|off';
    if (err) {
      console.log(err);
      process.exit(1);
    }
    if (args[1] !== 'off') {
      setNotify(true);
      send('limitcast notifications work.');
    }
    const ch = loadChannels();
    console.log(
      args[1] === 'off'
        ? `Stopped sending to ${what === 'ntfy' ? 'ntfy' : 'the webhook'}.`
        : `Sent a test to ${what === 'ntfy' ? `${ch.ntfy} (subscribe to that topic in the ntfy app)` : 'the webhook'}. Notifications are on. limitcast sends only the notification text there.`,
    );
    process.exit(0);
  }
  if (what === 'on' || what === 'off') setNotify(what === 'on');
  // macOS: limitcast's own notifier app, so it shows up as "limitcast" in System Settings → Notifications.
  const mac = process.platform === 'darwin';
  const app = mac && (what === 'on' || what === 'test') && !existsSync(notifierApp()) ? buildNotifierApp() : mac && existsSync(notifierApp());
  if (mac && (what === 'on' || what === 'test') && !app) console.log('Could not build the notifier app; falling back to osascript.');
  if (what === 'on' || what === 'test') send('limitcast notifications work.');
  console.log(
    what === 'test' || what === 'on'
      ? mac
        ? 'Sent a test notification. The first one asks to allow notifications from "limitcast"; if you missed it, turn it on in System Settings → Notifications → limitcast.'
        : process.platform === 'win32'
          ? 'Sent a test notification. Nothing showed up? Check Windows notification settings and Do not disturb.'
          : 'Sent a test notification. Nothing showed up? Install notify-send.'
      : '',
  );
  if (what !== 'test')
    console.log(
      `Notifications are ${notifyEnabled() ? 'on: you get one when a Claude window turns NEAR, AT_RISK or HIT, and when it resets after a HIT' : 'off'}. (limitcast notify on|off|test)`,
    );
} else if (cmd === 'after-reset') {
  // Run a command once a window has reset: queue the heavy job instead of watching the clock.
  const sep = args.indexOf('--');
  const command = sep >= 0 ? args.slice(sep + 1) : [];
  const src = flag('--src') ?? 'claude';
  if (!command.length) {
    console.log('Usage: limitcast after-reset [--src claude|codex|grok] [--window 5h|7d] [--detach] -- <command...>');
    process.exit(1);
  }
  const samples = src === 'codex' ? await readCodex(now - KEEP_MS) : src === 'grok' ? grokSamples(now) : oneClaudeAccount(load(now - KEEP_MS));
  const rows = forecastAll(samples, now).filter((x) => x.src === src);
  // Without --window, use the shortest window this tool reports: a Codex plan may report only a 7-day window.
  const f = flag('--window') ? rows.find((x) => x.win === flag('--window')) : (rows.find((x) => x.win === '5h') ?? rows.find((x) => x.win === '7d'));
  const win = f?.win ?? flag('--window') ?? '5h';
  if (!f) {
    console.log(
      src === 'grok'
        ? 'No grok readings yet, so the reset time is unknown. Set a dollar cap first: limitcast budget grok <usd>'
        : `No ${src} ${win} readings yet, so the reset time is unknown.`,
    );
    process.exit(1);
  }
  const at = resetTarget(f, now);
  if (args.includes('--detach')) {
    mkdirSync(stateDir(), { recursive: true });
    const log = join(stateDir(), `after-reset-${now}.log`);
    const out = openSync(log, 'a');
    const rest = args.filter((a) => a !== '--detach');
    spawn(process.execPath, [fileURLToPath(import.meta.url), 'after-reset', ...rest], {
      detached: true,
      stdio: ['ignore', out, out],
      windowsHide: true,
    }).unref();
    console.log(`Will run at ${clock(at)} (after the ${src} ${win} reset), in the background. Output: ${log}`);
    process.exit(0);
  }
  if (at > now) console.log(`Waiting for the ${src} ${win} reset at ${clock(at)}…`);
  // Short sleeps against the wall clock, so a laptop that sleeps through the reset still wakes on time.
  while (Date.now() < at) await new Promise((r) => setTimeout(r, Math.min(60_000, at - Date.now())));
  const r = spawnSync(...hostCommand(command[0], command.slice(1)), { stdio: 'inherit' });
  process.exit(r.status ?? 1);
} else if (cmd === 'rollup') {
  // Started daily in the background by the status line: keeps the value record current and checks the setup.
  // Never prints.
  try {
    saveHealth(await healthChecks());
  } catch {
    /* next time */
  }
  try {
    await refreshValue();
  } catch {
    /* next time */
  }
  try {
    await checkForUpdate(); // off unless `limitcast update-check on`; then one request a day
  } catch {
    /* next time */
  }
} else if (cmd === 'whatsnew') {
  console.log(whatsNew(VERSION));
} else if (cmd === 'update-check') {
  const what = args[0];
  if (what !== undefined && !['on', 'off', 'now'].includes(what)) {
    console.log('Usage: limitcast update-check on|off|now');
    process.exit(1);
  }
  if (what === 'on' || what === 'off') setUpdateCheck(what === 'on');
  if (!updateCheckEnabled()) {
    console.log(
      what === 'now'
        ? 'The update check is off, so nothing was requested. Turn it on: limitcast update-check on'
        : 'The update check is off (the default): limitcast makes no request to learn about new versions. Turn it on: limitcast update-check on',
    );
    process.exit(0);
  }
  if (what === 'now') await checkForUpdate({ force: true });
  const last = lastUpdateCheck();
  console.log(
    'The update check is on: once a day limitcast asks registry.npmjs.org for the latest published version (one GET of /limitcast/latest; nothing about you, your usage or your machine is sent). A newer version is mentioned in `limitcast status` and `limitcast doctor`. Turn it off: limitcast update-check off',
  );
  if (what === 'on') console.log('The first check runs with the next daily background run, or now: limitcast update-check now');
  if (what === 'now')
    console.log(
      last?.ok
        ? `Latest published version: ${last.latest}${last.latest && !isNewer(last.latest, VERSION) ? ' (you are up to date)' : ''}`
        : 'Could not reach the registry; it will try again within the hour.',
    );
} else if (['activate', 'deactivate', 'license', 'trial'].includes(cmd)) {
  console.log('limitcast is free and open source under the MIT License. All features are available; no license key, account or trial is required.');
} else if (cmd === '--version' || cmd === '-v') {
  console.log(VERSION);
} else {
  console.log(HELP);
  process.exit(cmd && !['help', '--help', '-h'].includes(cmd) ? 1 : 0);
}

/** Everything `doctor` checks: setup, data freshness, and whether each tool's logs still parse. */
async function healthChecks() {
  // Readings are only stored when they change, so freshness comes from the last feed the status line saw.
  let latest = 0;
  try {
    latest = JSON.parse(readFileSync(join(stateDir(), 'last-feed.json'), 'utf8')).at ?? 0;
  } catch {
    /* never fed */
  }
  const checks = doctor({ samplesAgeMs: latest ? now - latest : null });
  return [...checks, ...(await formatChecks())];
}

/**
 * Remember the failing checks that need the user (not just "no reading yet": that fixes itself), for the
 * status-line hint, and notify once when a new one appears.
 * @param {{ok:boolean, line:string}[]} checks
 */
function saveHealth(checks) {
  const file = join(stateDir(), 'health.json');
  const failed = checks.filter((c) => !c.ok && !/^(No Claude limit readings|Last Claude reading)/.test(c.line)).map((c) => c.line);
  let before = [];
  try {
    before = JSON.parse(readFileSync(file, 'utf8')).failed ?? [];
  } catch {
    /* first check */
  }
  try {
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(file, JSON.stringify({ at: now, failed }));
  } catch {
    /* read-only state: the checks still print and the notice below still fires for this run */
  }
  // The age in a Grok usage failure changes on every check; the failure itself is the same.
  const same = (/** @type {string} */ l) => l.replace(/\(checked [^)]*\)/, '');
  const known = new Set(before.map(same));
  const fresh = failed.filter((l) => !known.has(same(l)));
  if (fresh.length && notifyEnabled()) send(`limitcast needs a fix: ${fresh[0]} Run: limitcast doctor`);
  return failed;
}

/** The status-line hint while the last health check found something to fix. */
function healthHint() {
  try {
    const { failed } = JSON.parse(readFileSync(join(stateDir(), 'health.json'), 'utf8'));
    // A Grok usage failure that has since recovered needs no fix.
    const open = (failed ?? []).filter(
      (/** @type {string} */ l) => !l.startsWith('Grok usage unavailable') || (grokQuotaEnabled() && !readGrokQuota().ok),
    );
    return open.length ? '⚠ run limitcast doctor' : null;
  } catch {
    return null;
  }
}

/**
 * Fold the last 8 days of readings and blocks, and any new sessions, into the long-term value record.
 * @param {import('../src/usage.mjs').Usage[]} [preread] usage already read since at least KEEP_MS ago, to skip a second walk of the transcripts
 */
async function refreshValue(preread) {
  const since = now - KEEP_MS;
  const claude = load(since);
  recordPeaks(claude, now); // the long-lived record of window peaks behind `limitcast plan`
  const o = loadOverhead();
  // limitcast started watching at its first status-line reading (or first measurement), not when Codex's logs begin.
  const start = Math.min(now, o?.first.at ?? now, ...claude.map((s) => s.t));
  const v = foldEvents(loadValue(), {
    now,
    samples: [...claude, ...(await readCodex(since)), ...grokHistory(since, now)],
    blocks: loadBlocks(since),
    start,
  });
  await scanSessions(v, { root: claudeRoot(), baseline: o ? { at: o.first.at, chars: o.first.chars } : null, now });
  // Recalibrate from the last 8 days when there is enough data; keep the last good calibration otherwise.
  const usage = preread ? preread.filter((u) => u.t >= since) : await readUsage(since, {});
  const c = calibrate(claude, usage);
  if (c) v.calib = { ...c, at: now };
  // Once a day, the last 3 days on their own: a lasting shift against earlier days means the limit itself changed.
  const cut = now - 3 * 86400_000;
  const history = v.calibHistory ?? [];
  if (!history.length || now - /** @type {number} */ (history.at(-1)?.at) >= 20 * 3600_000) {
    const recent = calibrate(
      claude.filter((s) => s.t >= cut),
      usage.filter((u) => u.t >= cut),
    );
    if (recent) v.calibHistory = [...history, { ...recent, at: now }].slice(-60);
  }
  const change = limitChange(v.calibHistory ?? []);
  if (change && (!v.limitChange || now - v.limitChange.at > 7 * 86400_000)) {
    v.limitChange = { ...change, at: now };
    if (notifyEnabled()) send(limitChangeMessage(change));
  }
  saveValue(v);
  return v;
}

/**
 * `trim --apply`: hide unused skills and turn off unused MCP servers for the project of the measured session.
 * @param {Awaited<ReturnType<typeof latestInteractiveTranscript>>} latest
 * @param {import('../src/trim.mjs').Activity} used
 */
function applyMessage(latest, used, usedMonth) {
  if (!latest) return '`limitcast trim --apply` needs one Claude Code session first.';
  if (!activityKnown(used) || !activityKnown(usedMonth ?? used)) return UNKNOWN_ACTIVITY;
  const s = measuredSavings(latest.pieces, used, getKeep(), usedMonth);
  const cwd = transcriptCwd(latest.file) ?? process.cwd();
  const plan = planTrim({
    skills: s.unusedSkills.map((k) => k.name),
    mcp: s.staleMcp.map((m) => m.name),
    cwd,
    settings: readSettings(settingsPath()),
    claudeJson: readSettings(claudeJsonPath()),
    plugins: installedPlugins(),
    projectMcpJson: projectMcpServers(cwd),
    localSkills: hideableSkillNames(cwd),
    keep: getKeep(),
  });
  const e = applyTrim(plan, { cwd, now });
  const lines = [];
  if (e.skills.length)
    lines.push(`✓ Hid ${e.skills.length} skills from the model (\`/name\` still works): ${e.skills.map((k) => k.name).join(', ')}`);
  if (e.mcp.length) lines.push(`✓ Turned off ${e.mcp.length} MCP servers for ${cwd}: ${e.mcp.join(', ')}`);
  if (plan.pluginSkills.length) lines.push(`- Plugin skills can only be turned off with their plugin (\`/plugin\`): ${plan.pluginSkills.join(', ')}`);
  if (plan.manualMcp.length) lines.push(`- Turn these off in \`/mcp\` (limitcast couldn't confirm their exact names): ${plan.manualMcp.join(', ')}`);
  if (plan.kept.length) lines.push(`- Kept, as on your keep-list: ${[...new Set(plan.kept)].join(', ')}`);
  if (!e.skills.length && !e.mcp.length) lines.unshift('Nothing to change automatically.');
  else
    lines.push(
      "Takes effect in your next Claude Code session; quit running sessions first so they don't write over ~/.claude.json. Undo: `limitcast trim --undo`",
    );
  return lines.join('\n');
}

/** The keep-list servers a Codex or Grok `trim --apply` left on. @param {string[]} kept */
function keptNote(kept) {
  return kept.length ? `\nKept, as on your keep-list: ${kept.join(', ')}` : '';
}

/** @param {ReturnType<typeof undoTrim>} e */
function undoMessage(e) {
  if (!e) return 'Nothing to undo.';
  return [
    e.skills.length ? `✓ Skills visible to the model again: ${e.skills.map((k) => k.name).join(', ')}` : '',
    e.mcp.length ? `✓ MCP servers back on for ${e.cwd}: ${e.mcp.join(', ')}` : '',
    'Takes effect in your next Claude Code session.',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Keep the latest feed's structure (key names and rate_limits only, no prompt or path content) for diagnosing parsing.
 * @param {any} feed
 * @param {string} [file]
 */
function saveFeedShape(feed, file = 'last-feed.json') {
  const shape = { at: now, keys: Object.keys(feed ?? {}), session_id: feed?.session_id, rate_limits: feed?.rate_limits };
  writeFileSync(join(stateDir(), file), JSON.stringify(shape, null, 2));
}

/**
 * The whole of stdin. A host that pipes a large payload (a tool result can be 100 KB or more) may hand us a non-blocking pipe,
 * where readFileSync(0) throws EAGAIN once the pipe runs dry and the rest of the payload is lost. Wait for the writer instead,
 * for at most ten seconds.
 */
function readStdin() {
  const chunks = [];
  const buf = Buffer.alloc(65536);
  const until = Date.now() + 10_000;
  for (;;) {
    let n = 0;
    try {
      n = readSync(0, buf, 0, buf.length, null);
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code === 'EAGAIN' && Date.now() < until) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        continue;
      }
      break; // EOF on some platforms, or a closed or unreadable stdin: what arrived so far is what we have
    }
    if (n === 0) break;
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** @param {number|null} ms */
function clock(ms) {
  if (ms === null) return '-';
  const d = new Date(ms);
  const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  return d.toDateString() === new Date(now).toDateString() ? hm : `${d.toLocaleDateString([], { weekday: 'short' })} ${hm}`;
}

/** @param {ReturnType<typeof forecastAll>} rows */
function table(rows) {
  const lines = rows.map((f) => [
    `${f.src} ${f.win}`,
    `${Math.round(f.pct)}%`,
    f.rate === null ? '-' : `${f.rate >= 0 ? '+' : ''}${f.rate.toFixed(1)}%/h`,
    f.verdict === 'AT_RISK' ? clock(f.wall) : '-',
    clock(f.reset),
    f.today ? todayLabel(f.today) : '-',
    f.verdict,
  ]);
  const head = ['window', 'used', 'burn', 'runs out', 'resets', 'today', 'status'];
  const w = head.map((h, i) => Math.max(h.length, ...lines.map((l) => l[i].length)));
  return [head, ...lines]
    .map((l) =>
      l
        .map((c, i) => c.padEnd(w[i]))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

/**
 * One window on a status-line row. Host Grok/Codex windows keep their src prefix;
 * a labeled `limitcast claude:` / `limitcast grok:` row does not repeat it.
 * @param {NonNullable<ReturnType<typeof forecastAll>>[number]} f
 * @param {boolean} labeled
 */
function windowBit(f, labeled = false) {
  const name = labeled || f.src === 'claude' ? '' : `${f.src} `;
  return (
    `${name}${f.win} ${Math.round(f.pct)}%` +
    (f.verdict === 'AT_RISK' ? ` ⚠ out ${clock(f.wall)}` : f.verdict === 'NEAR' ? ' ⚠ near limit' : f.verdict === 'HIT' ? ' ⛔' : '') +
    (f.today && f.verdict !== 'HIT' ? ` · today ${todayLabel(f.today)}` : '')
  );
}

/**
 * Status-line rows: one provider per line, Grok spend on the Grok row, then hints on the host row.
 * @param {ReturnType<typeof forecastAll>} rows
 * @param {string} spend
 * @param {string[]} hints
 * @param {string} host
 */
function statusLines(rows, spend, hints, host = 'claude') {
  const order = host === 'grok' ? ['grok', 'claude', 'codex'] : ['claude', 'codex', 'grok'];
  /** @type {string[]} */
  const lines = [];
  for (const src of order) {
    const group = rows.filter((f) => f.src === src);
    if (!group.length && !(src === 'grok' && spend)) continue;
    const labeled = src !== host;
    const bits = group.map((f) => windowBit(f, labeled));
    if (src === 'grok' && spend) bits.push(spend);
    if (!bits.length) continue;
    const tag = src === host ? 'limitcast' : `limitcast ${src}`;
    lines.push(`${tag}: ${bits.join(' · ')}`);
  }
  if (hints.length) {
    if (lines.length) lines[0] += ` · ${hints.join(' · ')}`;
    else lines.push(`limitcast: ${hints.join(' · ')}`);
  }
  return lines.length ? lines : ['limitcast: waiting for data'];
}

/** Print limitcast rows. `limitcast claude:` already has the prefix; `waiting for data` does not. */
function emitStatus(line) {
  console.log(line.startsWith('limitcast') ? line : `limitcast: ${line}`);
}

/** Grok spend line when no dollar cap is set (a cap becomes a forecast row instead). */
function grokSpendLine(t) {
  if (getGrokBudget()) return '';
  const s = grokSpend(t);
  if (!s) return '';
  return `grok 5h $${s['5h'].toFixed(2)} · 7d $${s['7d'].toFixed(2)}`;
}

/**
 * "6% left" / "3% over" of today's even share of a weekly window.
 * @param {{left:number}} t
 */
function todayLabel(t) {
  const n = Math.round(Math.abs(t.left));
  return t.left >= 0 ? `${n}% left` : `${n}% over`;
}
