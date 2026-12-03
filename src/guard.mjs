// @ts-check
import { forecastAll, oneClaudeAccount } from './forecast.mjs';
import { grokSamples } from './grok.mjs';
import { logBlock } from './results.mjs';
import { readCodex } from './sources.mjs';
import { spawnHold } from './spend.mjs';
import { KEEP_MS, load } from './store.mjs';
import { budgetMessage, budgetSpent, getBudget, getTodayHold, loadSubagents, pinnedModel, spawnNotice, windowStart } from './subagents.mjs';

const NAMES = { claude: 'Claude', codex: 'Codex', grok: 'Grok' };

/**
 * How far back a Codex guard read must go. Today's share of a weekly window needs a reading from before
 * local midnight. Just after midnight, keep the last two hours so the pace still has a slope.
 * @param {number} now epoch ms
 */
export function codexGuardSince(now) {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  return Math.min(now - 2 * 3600_000, midnight - 60_000);
}

/**
 * Whose limits a subagent-spawning tool call draws on, or null if the call spawns nothing.
 * Claude Code: Task/Agent. Codex: spawn_agent (reported with a namespace prefix). Grok: spawn_subagent.
 * @param {string} tool
 * @returns {'claude'|'codex'|'grok'|null}
 */
export function spawnSource(tool) {
  if (tool === 'Task' || tool === 'Agent') return 'claude';
  if (/spawn_agent$/.test(tool)) return 'codex';
  if (tool === 'spawn_subagent') return 'grok';
  return null;
}

/**
 * Reason to block a new subagent, or null to allow it.
 * Blocks only when the spawning tool's own window is on pace to run out before it resets within `minutes`.
 * A window already at 100% is left to the tool: with extra usage enabled, work continues past it.
 * Grok keeps no % used on disk; `grokSamples` only exist after `limitcast budget grok`, so without a cap its spawns are never blocked.
 * @param {string} tool
 * @param {ReturnType<typeof import('./forecast.mjs').forecastAll>} forecasts
 * @param {number} now epoch ms
 * @param {number} minutes
 */
export function guardDecision(tool, forecasts, now, minutes) {
  const f = blockingForecast(tool, forecasts, now, minutes);
  if (!f || f.wall === null) return null;
  const left = Math.max(0, Math.round((f.wall - now) / 60_000));
  return (
    `limitcast: ${NAMES[/** @type {'claude'} */ (f.src)]} ${f.win} limit is ${Math.round(f.pct)}% used and on pace to run out in ~${left} min, before it resets. ` +
    'Finish with the agents already running, or set LIMITCAST_ALLOW=1 to spawn anyway.'
  );
}

/**
 * The forecast that blocks this spawn, or undefined. See guardDecision.
 * @param {string} tool
 * @param {ReturnType<typeof import('./forecast.mjs').forecastAll>} forecasts
 * @param {number} now epoch ms
 * @param {number} minutes
 */
function blockingForecast(tool, forecasts, now, minutes) {
  const src = spawnSource(tool);
  return forecasts.find((f) => f.src === src && f.verdict === 'AT_RISK' && f.wall !== null && f.wall >= now && f.wall - now <= minutes * 60_000);
}

/**
 * The PreToolUse hook: load the readings for the spawning tool and decide. Returns the deny reason or null.
 * Claude Code and Codex send snake_case fields; Grok sends camelCase.
 * @param {any} hook parsed hook input
 * @param {number} now epoch ms
 * @param {number} minutes
 * @param {{preview?:boolean, admit?:() => string|null}} [opts] admit reserves an allowed start before model changes are reported
 */
export async function runGuard(hook, now, minutes, { preview = false, admit } = {}) {
  const tool = String(hook?.tool_name ?? hook?.toolName ?? hook?.tool ?? '');
  const src = spawnSource(tool);
  const operation = hook?.tool_use_id ?? hook?.toolUseId ?? hook?.call_id;
  // Codex: back to local midnight, and at least two hours, so today's share can see a reading from before midnight.
  // A two-hour cap hid that reading and the share read low. Grok: spend vs the user's dollar cap.
  const samples =
    src === 'claude'
      ? oneClaudeAccount(load(now - KEEP_MS), hook.session_id ?? hook.sessionId)
      : src === 'codex'
        ? await readCodex(codexGuardSince(now))
        : src === 'grok'
          ? grokSamples(now)
          : [];
  const forecasts = forecastAll(samples, now);
  const reason = guardDecision(tool, forecasts, now, minutes);
  const f = reason ? blockingForecast(tool, forecasts, now, minutes) : undefined;
  if (f?.wall) {
    // Any session of the blocking account identifies it for `results`.
    const sid = f.src === 'claude' ? samples.find((s) => s.src === 'claude' && s.sid)?.sid : undefined;
    try {
      logBlock({
        ...(typeof operation === 'string' ? { operation } : {}),
        t: now,
        src: f.src,
        win: f.win,
        pct: f.pct,
        wall: f.wall,
        reset: f.reset,
        ...(sid ? { sid } : {}),
        ...(preview ? { shadow: true } : {}),
      });
    } catch {
      /* a failed log must not change the decision */
    }
  }
  if (reason) return preview ? null : reason;
  // Today's share of a weekly window is used up: hold new subagents until local midnight, when the share starts over.
  // Opt-in for Pro (`limitcast budget today on`; the default is a notification at 80%); a free preview records it either way.
  // A window already at 100% is left to the tool.
  const day = todayOver(src, forecasts);
  if (day && (preview || getTodayHold())) {
    try {
      logBlock({
        ...(typeof operation === 'string' ? { operation } : {}),
        t: now,
        kind: 'today',
        src: day.src,
        win: day.win,
        pct: Math.round(day.today.used),
        wall: now,
        reset: new Date(now).setHours(24, 0, 0, 0),
        ...(preview ? { shadow: true } : {}),
      });
    } catch {
      /* a failed log must not change the decision */
    }
    if (!preview) return todayMessage(day);
  }
  // Hold new Claude subagents once those of this account have used their budget of the current 5-hour window.
  const budget = src === 'claude' ? getBudget() : null;
  if (budget) {
    const start = windowStart(forecasts, now);
    const sid = hook.session_id ?? hook.sessionId;
    const known = new Set(load(now - KEEP_MS).map((s) => s.sid));
    const spent = budgetSpent(loadSubagents(start), new Set([...samples.map((s) => s.sid), sid]), known);
    if (spent >= budget) {
      try {
        logBlock({
          ...(typeof operation === 'string' ? { operation } : {}),
          t: now,
          kind: 'budget',
          src: 'claude',
          win: '5h',
          pct: spent,
          wall: now,
          reset: start + 5 * 3600_000,
          sid,
          ...(preview ? { shadow: true } : {}),
        });
      } catch {
        /* a failed log must not change the decision */
      }
      if (!preview) return budgetMessage(spent, budget);
    }
  }
  // A session past its dollar cap (`budget session`) starts no more subagents until the cap changes.
  const over = src === 'claude' ? spawnHold(hook.transcript_path) : null;
  if (over) {
    try {
      logBlock({
        ...(typeof operation === 'string' ? { operation } : {}),
        t: now,
        kind: 'spend',
        src: 'claude',
        win: '5h',
        pct: 0,
        wall: now,
        reset: now,
        sid: hook.session_id ?? hook.sessionId,
        ...(preview ? { shadow: true } : {}),
      });
    } catch {
      /* a failed log must not change the decision */
    }
    if (!preview) return over;
  }
  const hold = preview ? null : admit?.();
  if (hold) return hold;
  // Not blocked, but a window is tight: run a new Claude subagent on Sonnet instead of the main (usually Opus) model.
  const input = hook?.tool_input ?? hook?.toolInput;
  const tight = forecasts.find((x) => x.src === 'claude' && (x.verdict === 'AT_RISK' || x.verdict === 'NEAR'));
  const type = String(input?.subagent_type ?? input?.subagentType ?? input?.agent_type ?? '');
  const pinned = isUnset(input?.model) && type && src ? pinnedModel(type, src) : undefined;
  if (src === 'grok') return grokPinOrNotice(input, type, pinned, forecasts, now, preview, operation);
  if (src === 'codex') {
    // Codex has no Sonnet switch or model pin here; it gets the same "what this kind of subagent has cost" hint.
    if (preview) return null;
    const notice = spawnNotice(loadSubagents(now - 30 * 86400_000), type, undefined, 'codex');
    return notice ? { notice } : null;
  }
  if (src !== 'claude') return null;
  const model = pinned ?? input?.model;
  if (!tight || !switchable(model)) {
    if (pinned) {
      try {
        logBlock({
          ...(typeof operation === 'string' ? { operation } : {}),
          t: now,
          kind: 'default',
          src: 'claude',
          win: '5h',
          pct: 0,
          wall: now,
          reset: now,
          from: input?.model ?? 'default',
          to: pinned,
          type,
          ...(preview ? { shadow: true } : {}),
        });
      } catch {
        /* a failed log must not change the decision */
      }
      if (preview) return null;
      return {
        updatedInput: { ...input, model: pinned },
        reason: `limitcast: ${type} subagents run on ${pinned}, the model you set for them. Set LIMITCAST_ALLOW=1 to keep the main model.`,
      };
    }
    // Allowed as is: tell the user (never the model) what this kind of subagent has cost so far.
    if (preview) return null;
    const win = forecasts.find((x) => x.src === 'claude' && x.win === '5h' && x.verdict !== 'RESET');
    const notice = spawnNotice(loadSubagents(now - 30 * 86400_000), input?.subagent_type, win);
    return notice ? { notice } : null;
  }
  try {
    logBlock({
      ...(typeof operation === 'string' ? { operation } : {}),
      t: now,
      kind: 'switch',
      src: 'claude',
      win: tight.win,
      pct: tight.pct,
      wall: tight.wall ?? tight.reset,
      reset: tight.reset,
      from: model ?? 'default',
      ...(preview ? { shadow: true } : {}),
    });
  } catch {
    /* a failed log must not change the decision */
  }
  if (preview) return null;
  return {
    updatedInput: { ...input, model: SWITCH_TO },
    reason: `limitcast: Claude ${tight.win} limit is ${Math.round(tight.pct)}% used${tight.verdict === 'AT_RISK' ? ' and on pace to run out before it resets' : ''}; this subagent runs on Sonnet. Set LIMITCAST_ALLOW=1 to keep the main model.`,
  };
}

/**
 * The spawning tool's weekly window when today's even share of it is used up (and the window itself is not at 100%).
 * @param {'claude'|'codex'|'grok'|null} src
 * @param {ReturnType<typeof import('./forecast.mjs').forecastAll>} forecasts
 */
function todayOver(src, forecasts) {
  return forecasts.find((f) => f.src === src && f.today && f.today.left < 0 && f.verdict !== 'HIT' && f.verdict !== 'RESET');
}

/** @param {NonNullable<ReturnType<typeof todayOver>>} f */
const todayMessage = (f) =>
  `limitcast: today's share of your ${NAMES[/** @type {'claude'} */ (f.src)]} ${f.win} limit is used up (${Math.round(f.today?.used ?? 0)}% of ${Math.round(f.today?.budget ?? 0)}%). ` +
  'New subagents are held until midnight. Turn this off: `limitcast budget today off`, or set LIMITCAST_ALLOW=1 to spawn anyway.';

const SWITCH_TO = 'sonnet';

/**
 * Whether a subagent's model is worth switching: unset or "inherit" (the main model, usually Opus), or Opus/Fable.
 * An explicit Sonnet or Haiku is left alone.
 * @param {unknown} model
 */
export const switchable = (model) => model === undefined || model === null || model === 'inherit' || /opus|fable/i.test(String(model));

/** Whether a spawn names no model of its own, so a pinned one may apply. @param {unknown} model */
const isUnset = (model) => model === undefined || model === null || model === '' || model === 'inherit';

/**
 * Grok: pin via updatedInput only when the spawn already has a `model` field (adding one fails the tool schema and
 * denies the call). [subagents.models] in config.toml covers the rest after restart. Spawn notice when a cap exists.
 * @param {any} input
 * @param {string} type
 * @param {string|undefined} pinned
 * @param {ReturnType<typeof import('./forecast.mjs').forecastAll>} forecasts
 * @param {number} now
 * @param {boolean} preview
 * @param {unknown} operation
 */
function grokPinOrNotice(input, type, pinned, forecasts, now, preview, operation) {
  const grokPin = pinned && /^grok-/i.test(pinned) ? pinned : undefined;
  const hasModelField = input && typeof input === 'object' && Object.hasOwn(input, 'model');
  if (grokPin && hasModelField) {
    try {
      logBlock({
        ...(typeof operation === 'string' ? { operation } : {}),
        t: now,
        kind: 'default',
        src: 'grok',
        win: '5h',
        pct: 0,
        wall: now,
        reset: now,
        from: input?.model ?? 'default',
        to: grokPin,
        type,
        ...(preview ? { shadow: true } : {}),
      });
    } catch {
      /* a failed log must not change the decision */
    }
    if (preview) return null;
    return {
      updatedInput: { ...input, model: grokPin },
      reason: `limitcast: ${type} subagents run on ${grokPin}, the model you set for them. Set LIMITCAST_ALLOW=1 to keep the main model.`,
    };
  }
  if (preview) return null;
  const win = forecasts.find((x) => x.src === 'grok' && x.win === '5h' && x.verdict !== 'RESET');
  const notice = spawnNotice(loadSubagents(now - 30 * 86400_000), type, win, 'grok');
  return notice ? { notice } : null;
}
