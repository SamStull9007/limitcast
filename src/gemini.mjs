// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, sep } from 'node:path';

/** @typedef {import('./usage.mjs').Usage} Usage */

// Gemini CLI keeps each chat as a JSONL file under <home>/.gemini/tmp/<project>/chats/. The first line is a header
// (session id, kind main or subagent); each reply is a record with `tokens` and `model`. A reply is written again
// whenever the chat is saved, and inside `$set` rewrites of the whole message list, always with the same tokens, so a
// message id is counted once. Read for reports only: Gemini CLI exposes no usage-limit readings to forecast from.

/** Gemini CLI's home is $GEMINI_CLI_HOME when set, else the user's home; its data lives in .gemini under it. */
export const geminiRoot = () => join(process.env.GEMINI_CLI_HOME ?? homedir(), '.gemini');

/**
 * Usage from one Gemini CLI chat file.
 * tokens.cached is part of tokens.input, so it is split out as a cache read. Thinking tokens bill as output and
 * tool-use prompt tokens as input; tokens.total is input + output + thoughts + tool.
 * @param {string} text the file's contents
 * @param {string} project
 * @param {string} [fallbackSession] used when the file has no header line
 * @returns {Usage[]}
 */
export function geminiUsage(text, project, fallbackSession = '') {
  let session = fallbackSession;
  let sidechain = false;
  /** @type {Map<string, Usage>} */
  const byId = new Map();
  const take = (/** @type {any} */ m) => {
    const k = m?.tokens;
    const t = Date.parse(m?.timestamp);
    if (m?.type !== 'gemini' || !k || typeof m.id !== 'string' || !Number.isFinite(t) || byId.has(m.id)) return;
    const n = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
    const cached = Math.min(n(k.cached), n(k.input));
    byId.set(m.id, {
      t,
      src: 'gemini',
      session,
      project,
      model: typeof m.model === 'string' ? m.model : '',
      sidechain,
      input: n(k.input) - cached + n(k.tool),
      cacheWrite: 0,
      cacheRead: cached,
      output: n(k.output) + n(k.thoughts),
    });
  };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue; // a line still being written
    }
    if (j?.sessionId) {
      session = String(j.sessionId);
      sidechain = j.kind === 'subagent';
    } else if (Array.isArray(j?.$set?.messages)) for (const m of j.$set.messages) take(m);
    else take(j);
  }
  // Messages read before the header was seen carry the fallback; the header comes first in a real file.
  return [...byId.values()];
}

/**
 * `~/.gemini/projects.json` maps a project's path to the folder name used under tmp/. Returns folder name → path.
 * @param {string} root
 * @returns {Map<string, string>}
 */
export function geminiProjects(root) {
  const out = new Map();
  try {
    const file = join(root, 'projects.json');
    if (!existsSync(file)) return out;
    for (const [path, name] of Object.entries(JSON.parse(readFileSync(file, 'utf8')).projects ?? {}))
      if (typeof name === 'string') out.set(name, path);
  } catch {
    /* the folder name is label enough */
  }
  return out;
}

/** The project folder name a chat file sits under: <root>/tmp/<name>/chats/... @param {string} root @param {string} file */
export function geminiProjectName(root, file) {
  return relative(join(root, 'tmp'), file).split(sep)[0] || '';
}
