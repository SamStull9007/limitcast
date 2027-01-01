// @ts-check
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { stateDir, withStateLock, writeAtomic } from './store.mjs';

// Desktop notifications (opt-in): one per change of state, raised from the status line.
// Optionally also sent to a phone (ntfy) or a Slack/Discord webhook.

const flag = () => join(stateDir(), 'notify.on');
const stateFile = () => join(stateDir(), 'notified.json');
const RANK = { OK: 0, RESET: 0, NEAR: 1, AT_RISK: 2, HIT: 3 };
const NAMES = { claude: 'Claude', codex: 'Codex', grok: 'Grok' };

export const notifyEnabled = () => existsSync(flag());

/**
 * True at most once every few minutes (Codex has no status line, so a Stop hook asks this before it starts the background check).
 * @param {number} now epoch ms
 * @param {number} [gapMs]
 */
export function codexNotifyDue(now, gapMs = 180_000) {
  const mark = join(stateDir(), 'notify-codex.at');
  try {
    if (now - Number(readFileSync(mark, 'utf8')) < gapMs) return false;
  } catch {
    /* never checked */
  }
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(mark, String(now));
  return true;
}

/** @param {boolean} on */
export function setNotify(on) {
  mkdirSync(stateDir(), { recursive: true });
  if (on) writeFileSync(flag(), '');
  else rmSync(flag(), { force: true });
}

/**
 * Messages for windows that got worse since the last notification, or reset after reaching their limit.
 * Within one window the state only ratchets up, so a pace that wobbles around a threshold notifies once.
 * A weekly window's daily share also notifies once a day, at 80% of today's share used (key "<src>|<win>|today",
 * reset = that day's midnight).
 * @param {{src:string, win:string, pct:number, reset:number, wall:number|null, verdict:string, today?:{budget:number, used:number, left:number}|null}[]} rows
 * @param {Record<string, {reset:number, verdict:string}>} prev
 * @param {(ms:number)=>string} clock
 * @param {number} [now] epoch ms
 */
export function transitions(rows, prev, clock, now = Date.now()) {
  const messages = [];
  const next = { ...prev };
  for (const f of rows) {
    const key = `${f.src}|${f.win}`;
    const name = `${NAMES[/** @type {'claude'} */ (f.src)] ?? f.src} ${f.win}`;
    const p = prev[key];
    const sameWindow = p && Math.abs(p.reset - f.reset) <= 120_000;
    if (!sameWindow) {
      if (p?.verdict === 'HIT' && f.verdict !== 'HIT') messages.push(`${name} limit reset: you're clear.`);
      next[key] = { reset: f.reset, verdict: 'OK' };
    }
    const before = next[key].verdict;
    const rank = RANK[/** @type {'OK'} */ (f.verdict)] ?? 0;
    if (rank <= (RANK[/** @type {'OK'} */ (before)] ?? 0)) continue;
    next[key] = { reset: f.reset, verdict: f.verdict };
    if (f.verdict === 'NEAR') messages.push(`${name} limit is at ${Math.round(f.pct)}%. Resets ${clock(f.reset)}.`);
    if (f.verdict === 'AT_RISK' && f.wall)
      messages.push(`${name} limit is on pace to run out at ${clock(f.wall)}, before it resets at ${clock(f.reset)}.`);
    if (f.verdict === 'HIT') messages.push(`${name} limit reached. Resets ${clock(f.reset)}.`);
  }
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  for (const f of rows) {
    const t = f.today;
    const key = `${f.src}|${f.win}|today`;
    if (!t || t.budget <= 0 || t.used < 0.8 * t.budget || f.verdict === 'HIT' || next[key]?.reset === midnight) continue;
    next[key] = { reset: midnight, verdict: 'NEAR' };
    messages.push(
      `${NAMES[/** @type {'claude'} */ (f.src)] ?? f.src} ${f.win}: ${Math.round((t.used / t.budget) * 100)}% of today's share used, ${Math.max(0, Math.round(t.left))}% left today.`,
    );
  }
  return { messages, next };
}

/**
 * Check the rows against what was last notified and send what's new. Never throws.
 * @param {Parameters<typeof transitions>[0]} rows
 * @param {(ms:number)=>string} clock
 * @param {(message:string)=>void} [deliver]
 */
export function notifyChanges(rows, clock, deliver = send) {
  try {
    // Every session checks: read and record under one lock, so each change is sent once.
    const messages = withStateLock(() => {
      let prev = {};
      try {
        prev = JSON.parse(readFileSync(stateFile(), 'utf8'));
      } catch {
        /* first run */
      }
      const { messages, next } = transitions(rows, prev, clock);
      if (JSON.stringify(next) !== JSON.stringify(prev)) writeAtomic(stateFile(), JSON.stringify(next));
      return messages;
    }, 'notify.lock');
    for (const m of messages) deliver(m);
    return messages;
  } catch {
    return [];
  }
}

/**
 * Show a desktop notification. macOS: through limitcast's own notifier app, so it is listed as "limitcast" in
 * System Settings → Notifications (osascript's notifications are attributed to Script Editor, which may not be
 * listed at all). Linux: notify-send. Fire and forget.
 * @param {string} message
 */
export function send(message) {
  // The same message to the phone (ntfy) or a chat webhook, by a detached curl so no hook waits on the network.
  try {
    for (const a of remoteArgs(loadChannels(), message)) run('curl', a);
  } catch {
    /* a broken channel config must not stop the desktop notification */
  }
  if (process.platform === 'darwin' && existsSync(notifierApp())) {
    appendFileSync(queueFile(), `${message.replace(/\n/g, ' ')}\n`);
    run('open', ['-g', '-a', notifierApp()]);
    return;
  }
  if (process.platform === 'darwin') run('osascript', ['-e', `display notification ${JSON.stringify(message)} with title "limitcast"`]);
  else if (process.platform === 'win32') run('powershell.exe', windowsNotificationArgs(message));
  else run('notify-send', ['limitcast', message]);
}

export function windowsNotificationArgs(message) {
  const script = [
    '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
    '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null',
    '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
    '$xml.LoadXml(\'<toast><visual><binding template="ToastGeneric"><text>limitcast</text><text id="message" /></binding></visual></toast>\')',
    `$xml.GetElementsByTagName('text').Item(1).InnerText = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(message).toString('base64')}'))`,
    '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Microsoft.Windows.PowerShell').Show($toast)",
  ].join('; ');
  return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
}

const channelsFile = () => join(stateDir(), 'notify.json');

/** @returns {{ntfy?:string, webhook?:string}} */
export function loadChannels() {
  try {
    return JSON.parse(readFileSync(channelsFile(), 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Set or remove ("off") a remote channel. An ntfy topic becomes https://ntfy.sh/<topic>; URLs must be https.
 * @param {'ntfy'|'webhook'} kind
 * @param {string} value
 * @returns {string|null} the error, if the value is not usable
 */
export function setChannel(kind, value) {
  const channels = loadChannels();
  if (value === 'off') delete channels[kind];
  else {
    const url = kind === 'ntfy' && /^[\w-]{1,64}$/.test(value) ? `https://ntfy.sh/${value}` : value;
    if (!/^https:\/\/[^\s/]+/.test(url))
      return kind === 'ntfy' ? 'Give an ntfy topic (letters, digits, - and _) or an https:// URL.' : 'Give an https:// webhook URL.';
    channels[kind] = url;
  }
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(channelsFile(), JSON.stringify(channels), { mode: 0o600 }); // a webhook URL is a secret
  return null;
}

/**
 * curl arguments for each configured channel. Webhooks get {text, content}: Slack reads text, Discord content.
 * --data-raw, so a message starting with @ is never read as a file name.
 * @param {{ntfy?:string, webhook?:string}} channels
 * @param {string} message
 */
export function remoteArgs(channels, message) {
  const base = ['-s', '-m', '10', '-o', devNull];
  const out = [];
  if (channels.ntfy) out.push([...base, '-H', 'Title: limitcast', '--data-raw', message, channels.ntfy]);
  if (channels.webhook)
    out.push([...base, '-H', 'Content-Type: application/json', '--data-raw', JSON.stringify({ text: message, content: message }), channels.webhook]);
  return out;
}

/** @param {string} cmd @param {string[]} args */
function run(cmd, args) {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {}); // no notifier installed: nothing to do
  child.unref();
}

export const notifierApp = () => join(stateDir(), 'limitcast.app');
const queueFile = () => join(stateDir(), 'notify-queue.txt');

/**
 * Build the macOS notifier: a tiny AppleScript app (bundle id dev.limitcast.notifier, no Dock icon) that shows
 * every queued message and exits. Built with the tools macOS ships (osacompile, plutil, codesign); ad-hoc signed.
 * @returns {boolean} whether the app is ready
 */
export function buildNotifierApp() {
  if (process.platform !== 'darwin') return false;
  mkdirSync(stateDir(), { recursive: true });
  const app = notifierApp();
  const src = join(stateDir(), 'notifier.applescript');
  const q = queueFile().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  writeFileSync(
    src,
    [
      'on run',
      `\tset q to "${q}"`,
      '\ttry',
      `\t\tset msgs to do shell script "f=" & quoted form of q & "; if [ -f \\"$f\\" ]; then cat \\"$f\\"; rm -f \\"$f\\"; fi"`,
      '\ton error',
      '\t\treturn',
      '\tend try',
      '\trepeat with m in paragraphs of msgs',
      '\t\tif (length of (m as text)) > 0 then display notification (m as text) with title "limitcast"',
      '\tend repeat',
      '\tdelay 2', // let Notification Center take the messages before the app exits
      'end run',
      '',
    ].join('\n'),
  );
  rmSync(app, { recursive: true, force: true });
  const plist = join(app, 'Contents', 'Info.plist');
  const steps = [
    ['osacompile', ['-o', app, src]],
    ['plutil', ['-replace', 'CFBundleIdentifier', '-string', 'dev.limitcast.notifier', plist]],
    ['plutil', ['-replace', 'CFBundleName', '-string', 'limitcast', plist]],
    ['plutil', ['-replace', 'LSUIElement', '-bool', 'true', plist]],
    ['codesign', ['--force', '--sign', '-', app]],
  ];
  for (const [cmd, args] of /** @type {[string, string[]][]} */ (steps)) {
    if (spawnSync(cmd, args, { stdio: 'ignore' }).status !== 0) return false;
  }
  return existsSync(app);
}
