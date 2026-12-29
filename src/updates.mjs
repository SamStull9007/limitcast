// @ts-check
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir, updateConfig, writeAtomic } from './store.mjs';

// Telling people a new version exists, without limitcast learning who they are.
//  - `whatsnew` and a one-time "you upgraded" note are local: they read the CHANGELOG.md shipped in the package and
//    remember the last version you saw in a file on your machine. No network.
//  - The update check is the one thing here that uses the network. It is off until you run `limitcast update-check on`.
//    Then, at most once a day from the background rollup, it makes a single GET of https://registry.npmjs.org/limitcast/latest.
//    That request carries nothing about you or your usage; limitcast never sees the answer except as a version string.

export const REGISTRY_URL = 'https://registry.npmjs.org/limitcast/latest';
export const RELEASES_URL = 'https://github.com/SamStull9007/limitcast/releases';
const DAY = 86400_000;
const RETRY_AFTER_FAILURE = 3600_000;
const seenFile = () => join(stateDir(), 'seen-version');
const updateFile = () => join(stateDir(), 'update.json');
const fromFile = () => join(stateDir(), 'whatsnew-from');

/** The version before the last announced upgrade, kept until `whatsnew` has shown what changed since. */
function readFrom() {
  try {
    const v = readFileSync(fromFile(), 'utf8').trim();
    return parts(v) ? v : null;
  } catch {
    return null;
  }
}

/** @param {string} v @returns {[number, number, number]|null} */
const parts = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

/** True when version `a` is newer than `b`. Anything that is not x.y.z is never newer. @param {string} a @param {string} b */
export function isNewer(a, b) {
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/**
 * CHANGELOG.md as [{version, date, body}], in file order (newest first).
 * @param {string} text
 */
export function changelogSections(text) {
  /** @type {{version:string, date:string, body:string}[]} */
  const out = [];
  /** @type {string[]|null} */
  let body = null;
  for (const line of text.split('\n')) {
    const h = /^## (\d+\.\d+\.\d+)(?:\s+[—-]\s+(\S+))?\s*$/.exec(line);
    if (h) {
      if (body) out[out.length - 1].body = body.join('\n').trim();
      out.push({ version: h[1], date: h[2] ?? '', body: '' });
      body = [];
    } else if (/^## /.test(line) && body) {
      out[out.length - 1].body = body.join('\n').trim();
      body = null;
    } else if (body) body.push(line);
  }
  if (body && out.length) out[out.length - 1].body = body.join('\n').trim();
  return out;
}

/**
 * The release notes newer than the last version seen and no newer than the running one. With nothing seen, the latest one.
 * @param {string} text
 * @param {string|null} seen
 * @param {string} current
 */
export function notesSince(text, seen, current) {
  const upToNow = changelogSections(text).filter((s) => !isNewer(s.version, current));
  return seen === null ? upToNow.slice(0, 1) : upToNow.filter((s) => isNewer(s.version, seen));
}

/** CHANGELOG.md from the installed package, or null when it is not there. */
export function readChangelog() {
  try {
    return readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  } catch {
    return null;
  }
}

/** The last version whose release notes were shown, or null. */
function readSeen() {
  try {
    const v = readFileSync(seenFile(), 'utf8').trim();
    return parts(v) ? v : null;
  } catch {
    return null;
  }
}

/** Remember the version shown. False when the state folder cannot be written (read-only home): callers then stay quiet. @param {string} v */
function markSeen(v) {
  try {
    mkdirSync(stateDir(), { recursive: true });
    writeAtomic(seenFile(), `${v}\n`);
    return true;
  } catch {
    return false;
  }
}

/**
 * One line, once, after limitcast was upgraded. A fresh install has nothing to announce, so it only records the version.
 * @param {string} current
 * @returns {string|null}
 */
export function upgradeNote(current) {
  const seen = readSeen();
  if (seen === null) {
    markSeen(current);
    return null;
  }
  if (!isNewer(current, seen)) return null;
  if (!markSeen(current)) return null; // it could not be remembered, so it would repeat on every run
  const from = readFrom();
  if (!from || isNewer(from, seen)) {
    try {
      writeAtomic(fromFile(), `${seen}\n`);
    } catch {
      /* whatsnew then shows the latest release only */
    }
  }
  return `limitcast is now ${current} (it was ${seen}). What changed: limitcast whatsnew`;
}

/**
 * `limitcast whatsnew`: the release notes since the last version you saw (the latest one when there are none), then
 * remembers that you saw them.
 * @param {string} current
 * @param {string|null} [log] CHANGELOG.md text
 */
export function whatsNew(current, log = readChangelog()) {
  if (log === null) return `Release notes: ${RELEASES_URL}`;
  const last = readSeen();
  const from = readFrom();
  const seen = from && (!last || isNewer(last, from)) ? from : last;
  let notes = notesSince(log, seen && !isNewer(seen, current) ? seen : null, current);
  if (!notes.length) notes = notesSince(log, null, current);
  markSeen(current); // read-only state: the notes still print
  try {
    rmSync(fromFile(), { force: true });
  } catch {
    /* read-only state */
  }
  const shown = notes.slice(0, 5);
  const more =
    notes.length > shown.length
      ? ` ${notes.length - shown.length} older ${notes.length - shown.length === 1 ? 'release is' : 'releases are'} in CHANGELOG.md.`
      : '';
  return `${shown.map((s) => `## ${s.version}${s.date ? ` — ${s.date}` : ''}\n\n${s.body}`).join('\n\n')}\n\nAll releases: ${RELEASES_URL}.${more}`;
}

/** Whether the opt-in update check is on. Off unless `limitcast update-check on` was run. */
export function updateCheckEnabled() {
  try {
    return JSON.parse(readFileSync(join(stateDir(), 'config.json'), 'utf8')).updateCheck === true;
  } catch {
    return false;
  }
}

/** @param {boolean} on */
export function setUpdateCheck(on) {
  updateConfig((cfg) => ({ ...cfg, updateCheck: on }));
}

/** @returns {{checkedAt:number, ok:boolean, latest?:string}|null} */
function readUpdateState() {
  try {
    const s = JSON.parse(readFileSync(updateFile(), 'utf8'));
    return typeof s?.checkedAt === 'number' ? { checkedAt: s.checkedAt, ok: s.ok === true, ...(parts(s.latest) ? { latest: s.latest } : {}) } : null;
  } catch {
    return null;
  }
}

/**
 * Ask the npm registry for the latest published version, when the check is on and one is due (a day after the last
 * success, an hour after a failure). Never throws. Returns the version it learned, or null.
 * @param {{fetchFn?: typeof fetch, now?: number, force?: boolean}} [o]
 * @returns {Promise<string|null>}
 */
export async function checkForUpdate({ fetchFn = globalThis.fetch, now = Date.now(), force = false } = {}) {
  if (!updateCheckEnabled()) return null;
  const prev = readUpdateState();
  if (!force && prev && now - prev.checkedAt < (prev.ok ? DAY : RETRY_AFTER_FAILURE)) return null;
  /** @type {string|undefined} */
  let latest;
  try {
    const res = await fetchFn(REGISTRY_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const v = (await res.json())?.version;
      if (typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)) latest = v;
    }
  } catch {
    /* offline or blocked: try again in an hour */
  }
  try {
    mkdirSync(stateDir(), { recursive: true });
    const keep = latest ?? prev?.latest;
    writeAtomic(updateFile(), JSON.stringify({ checkedAt: now, ok: latest !== undefined, ...(keep ? { latest: keep } : {}) }));
  } catch {
    /* a cache: the next run asks again */
  }
  return latest ?? null;
}

/**
 * "limitcast 0.22.0 is out (you have 0.21.0). ..." when the check is on and found a newer version, else null.
 * @param {string} current
 */
export function updateNote(current) {
  if (!updateCheckEnabled()) return null;
  const latest = readUpdateState()?.latest;
  if (!latest || !isNewer(latest, current)) return null;
  return `limitcast ${latest} is out (you have ${current}). Update: npm install -g limitcast (or brew upgrade limitcast). Notes: ${RELEASES_URL}/latest`;
}

/** The last answer the check stored, for `limitcast update-check`. */
export const lastUpdateCheck = readUpdateState;
