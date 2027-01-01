// @ts-check
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { costOf, fmtUsd } from './prices.mjs';
import { fmt } from './report.mjs';
import { stateDir, updateConfig } from './store.mjs';
import { claudeUsage, jsonlLinesSync } from './usage.mjs';

// A dollar cap per Claude Code session, for people who pay by the token. The cost is the API-equivalent list price of
// everything the session sent: its own transcript plus the subagents it started. At 80% a notice; at the cap the next
// message is held once (send it again to go ahead) and new subagents are held until the cap is raised.

const NOTICE_AT = 0.8;
const stateFile = () => join(stateDir(), 'spend.json');

/** @returns {number|null} dollars one session may use, or null for no cap */
export function getSessionCap() {
  try {
    const v = JSON.parse(readFileSync(join(stateDir(), 'config.json'), 'utf8')).sessionCapUsd;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** @param {number|null} usd */
export function setSessionCap(usd) {
  updateConfig((cfg) => ({ ...cfg, sessionCapUsd: usd }));
}

/**
 * API-equivalent dollars of one Claude Code session: its transcript plus the subagent transcripts beside it.
 * Null when the transcript cannot be read, so a hook fails open.
 * @param {unknown} transcript path of the session's transcript
 * @returns {{usd:number, unpriced:number}|null}
 */
export function sessionCost(transcript) {
  if (typeof transcript !== 'string' || !transcript.endsWith('.jsonl')) return null;
  const session = basename(transcript, '.jsonl');
  const files = [transcript];
  try {
    const sub = join(dirname(transcript), session, 'subagents');
    for (const n of readdirSync(sub)) if (n.endsWith('.jsonl')) files.push(join(sub, n));
  } catch {
    /* a session without subagents */
  }
  const seen = new Set();
  /** @type {import('./usage.mjs').Usage[]} */
  const calls = [];
  try {
    for (const f of files) {
      for (const line of jsonlLinesSync(f)) {
        const u = claudeUsage(line, seen, session);
        if (u) calls.push(u);
      }
    }
  } catch {
    return null;
  }
  const c = costOf(calls);
  return { usd: c.total, unpriced: c.unpriced };
}

/**
 * 0 below 80% of the cap, 0.8 from there to the cap, then 1, 2, 3... for each whole multiple of the cap.
 * @param {number} usd
 * @param {number} cap
 */
export function capLevel(usd, cap) {
  return usd >= cap ? Math.floor(usd / cap) : usd >= cap * NOTICE_AT ? NOTICE_AT : 0;
}

/**
 * True the first time a session reaches this level, false for a re-sent message at the same level.
 * @param {string} sid
 * @param {number} level
 */
export function firstAtLevel(sid, level) {
  /** @type {Record<string, number>} */
  let seen = {};
  try {
    seen = JSON.parse(readFileSync(stateFile(), 'utf8'));
  } catch {
    /* first warning */
  }
  if ((seen[sid] ?? 0) >= level) return false;
  const keep = Object.entries(seen)
    .filter(([k]) => k !== sid)
    .slice(-49);
  writeFileSync(stateFile(), JSON.stringify(Object.fromEntries([...keep, [sid, level]])));
  return true;
}

/** @param {{usd:number, unpriced:number}} s */
const unpricedNote = (s) => (s.unpriced ? ` ${fmt(s.unpriced)} tokens on models without a list price are not counted.` : '');

/**
 * What the UserPromptSubmit hook should do about the session cap: hold this message, announce it, or nothing.
 * @param {any} hook parsed hook input
 * @param {number|null} [cap]
 * @returns {{hold:boolean, message:string, usd:number, cap:number}|null}
 */
export function promptSpend(hook, cap = getSessionCap()) {
  if (!cap) return null;
  const s = sessionCost(hook?.transcript_path);
  if (!s) return null;
  const level = capLevel(s.usd, cap);
  // Keyed by the cap too: a raised cap starts its notices over.
  if (!level || !firstAtLevel(`${hook?.session_id ?? ''}@${cap}`, level)) return null;
  const note = unpricedNote(s);
  if (level >= 1) {
    return {
      hold: true,
      usd: s.usd,
      cap,
      message:
        `limitcast: this session has used ${fmtUsd(s.usd)} at API list prices, past your ${fmtUsd(level * cap)} session cap.${note} ` +
        `Send your message again to go ahead. New subagents stay held until you raise the cap: limitcast budget session ${Math.ceil(s.usd * 2)}.`,
    };
  }
  return {
    hold: false,
    usd: s.usd,
    cap,
    message:
      `limitcast: this session has used ${fmtUsd(s.usd)} of your ${fmtUsd(cap)} cap (${Math.round((s.usd / cap) * 100)}%, at API list prices).${note} ` +
      'It keeps going. At the cap your next message is held once and new subagents are held.',
  };
}

/**
 * The guard's reason for holding a new subagent: the session is at or past its cap. Null otherwise or when unreadable.
 * @param {unknown} transcript
 * @param {number|null} [cap]
 */
export function spawnHold(transcript, cap = getSessionCap()) {
  if (!cap) return null;
  const s = sessionCost(transcript);
  if (!s || s.usd < cap) return null;
  return (
    `limitcast: this session has used ${fmtUsd(s.usd)} at API list prices, at or past your ${fmtUsd(cap)} session cap, so no new subagent starts.${unpricedNote(s)} ` +
    `Tell the user. They can raise the cap (limitcast budget session ${Math.ceil(s.usd * 2)}), remove it (limitcast budget session off), or set LIMITCAST_ALLOW=1 for this session.`
  );
}
