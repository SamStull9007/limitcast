# Changelog

## 0.26.10 — 2027-01-01

- Resumed and forked chats count their copied calls once.
- A raised session cap gives its notice and hold again, and the cap reads very large transcripts.
- `install` keeps a wrapped status line and the position of your Codex hooks, and writes through a linked settings file.
- Sessions checking at once send one notification, and a lock left by a reused process id clears itself after five minutes.
- `plan` works on very long histories and rejects a bad `--days`; long-term history files are written whole.
- Grok turns that used several models are priced the same everywhere. The menu panel keeps custom config folders. `doctor` no longer crashes when Codex exits early, and Windows cleans up the old Pi extension.

## 0.26.9 — 2027-01-01

- Sessions of one Claude account are no longer treated as several accounts when one reports a few points behind another. That had left concurrent sessions out of forecasts, subagent budgets and the calibration, which is made again at the next daily rollup.

## 0.26.8 — 2027-01-01

- Claude Code subagent tokens now count toward the percent-per-token calibration and under the session that spawned them. Shown percentages were too high for anyone who uses subagents. The old calibration is replaced at the next daily rollup. A subagent budget set as a percentage now holds later.

## 0.26.7 — 2027-01-01

- `install`, `uninstall` and `doctor` treat a command as limitcast's only when it runs limitcast. A status line or hook whose path merely contains the word is left alone.
- No hook approves a tool call. A read or search limit that is too large is now denied with the number to use, and a subagent model pin no longer skips your permission checks.
- Building the Mac app no longer posts a test message to ntfy.sh.

## 0.26.6 — 2026-12-29

- The first `limitcast install --guard` defaults to three general-purpose subagent starts per session across Claude Code, Codex, and Grok. Existing guard installations and saved budgets keep their settings.
- A Claude Code per-run token denial tells the subagent to stop using tools and return partial findings and remaining checks. Launch-budget denials tell the parent to work with the agents it already started and ask before changing the cap.

## 0.26.5 — 2026-12-29

- The Claude, Codex, and Grok plugins use the current Limitcast mark: a lime L in a usage gauge.
- Grok Build: the dollar budget, `trim --grok` and `doctor` read Grok Build's session data. Turns without a recorded cost are estimated per model call. `trim --grok` leaves servers on when usage history is missing or incomplete, and no longer shows a stale starting-context size.
- `budget run` now stops Claude Code subagents past the cap. It finds the subagent's own transcript from `agent_id`.
- `budget type` counts Claude Code and Grok spawns that name no type, and Grok Build's `generalPurpose`, as `general-purpose`.
- Tool limits: HubSpot tools without a `limit` argument are left alone, Grok reads of short files go through, and Codex `view_image` holds only images over 200 KB. Claude's hooks stand down when Grok runs them.
- Prices for Claude Fable 5.2, Opus 5.6 and Sonnet 5.6, and for GPT-6.3 Astra, GPT-6.2 Sol, GPT-6.1 Terra and GPT-6 Luna.
- The Codex starting-context alert waits until Codex has written its AGENTS.md size. A recovered Grok usage failure clears its status-line warning.
- Dashboard: shows the Codex and Grok 5-hour windows, counts per-run, spend, type and duplicate holds, lists the newest limit hits with dates, and corrects the All sessions and New tokens cards. `results --html --out FILE` writes only that file.
- Mac app: the window shows the latest refresh, changing the dashboard or summary period refreshes at once, and the app finds limitcast in more install locations.
- `whatsnew` after an upgrade notice covers every release since. The cold-cache hold says how to go ahead and counts each pause once.

## 0.26.4 — 2026-12-20

- Help for `limitcast saved` no longer says "tokens saved". The command still reports the drop in controllable starting context.
- README Commands table lists `limitcast app` and `limitcast panel`.

## 0.26.3 — 2026-12-18

- Mac app: the menu bar item shows the live percent next to the L, refreshed every minute: the most used window across Claude, Codex and Grok by default, or Claude 5-hour, week or both, or just the L (Settings → General → Menu bar shows). It turns amber when a window is near or at risk and red when one is hit, and the tooltip lists every window.

## 0.26.2 — 2026-12-18

- Mac app: when the menu bar icon is switched on but hidden (a full menu bar, or a manager such as Bartender), the summary opens from the window instead of the screen corner, and Settings → General says the icon is hidden and what to do.

## 0.26.1 — 2026-12-18

- Mac app, Settings → Limits: shows your Codex plan (read from Codex's own logs) and sets Grok's 5-hour and weekly dollar caps, which are Grok's plan in limitcast because Grok reports neither a plan nor a percent used.
- Mac app, refresh: the dashboard and the summary keep the pane you were on and how far you had scrolled, instead of jumping back to Overview or Today. It no longer refreshes in the background while the window and summary are closed.
- Mac app: Settings switches change at once instead of snapping back while the command runs; a command that hangs is stopped after a minute; Settings → Advanced shows the app and command versions and says when the app is older; View → Zoom (⌘+ ⌘- ⌘0); a choice not to open the window at launch; the title bar stays dark in light mode; the Settings window is resizable and fits small screens.
- `limitcast app` replaces a running app by restarting it on the new build, never leaves you without an app if a copy fails, and says so when it could not install anywhere. `limitcast doctor` notes when the installed app is older than the command, since brew and npm upgrades do not rebuild it.
- The app's self-test now runs every setting through the real command against a throwaway state folder.

## 0.26.0 — 2026-12-18

- `limitcast app` builds Limitcast.app from the sources in the package and installs it to `~/Applications` and `/Applications`, so the npm and Homebrew installs include the Mac app. It needs the Xcode command line tools to compile.

## 0.25.0 — 2026-12-18

- The menu-bar summary opens on Today instead of Month. `LIMITCAST_MENU_SPAN=today|week|month|year` picks another period.
- New: a Mac app, Limitcast.app, with a Dock icon, a dashboard window, an optional menu bar item and a Settings window (notifications, plan, guard holds, refresh, open at login). Build and install it from a git checkout with `scripts/build-app.sh` (the npm and Homebrew installs do not include the app yet); it runs the `limitcast` command for everything. Nothing leaves the computer.

## 0.24.1 — 2026-12-17

- The fat-tool PreToolUse matcher now includes HubSpot search and query tools, so the page-100 cap from 0.23.0 actually runs. `limitcast install --alerts` or `doctor --fix` updates an existing `Read|Grep` matcher. Every other MCP tool is still left untouched.
- `report --why --src grok` reads Grok Build / Cursor ledgers at `~/.grok/agent-host/sessions/*/usage.json` as well as the CLI tree under `~/.grok/sessions`. The weekly percent from `grok-usage` is unchanged.

## 0.24.0 — 2026-12-13

- The local dashboard sidebar switches sections without leaving the page. Overview, Limits, Context, Forecast, Guard, New tokens, and the full report each stay one click away. The menu-bar window keeps JavaScript off and makes no network request.
- Claude extra usage is a row on the quota table, read from the local spending-cap cache already on this computer. A missing reading says so. A reading older than 30 minutes is marked stale.
- Used figures (plan windows, extra spend, new tokens) are labeled apart from the estimated context that was not re-sent. That estimate is still not a causal savings total.
- `limitcast results --html` replaces the page only after the file is complete. A failed refresh leaves the last page in place. A reading that is not a number stays off the page. The menu bar reloads only after that refresh exits cleanly, and a page that will not open says so.
- The local dashboard shows estimated context not re-sent for this month, the same days last month, and the year to date. A month that was not fully watched is unavailable, not zero. The figure stays an estimate, not a causal savings total.
- The month comparison names the months and writes a start date as October 24, 2026. Overview groups usage limits, that comparison, the selected range, other readings, each day, and guard actions so each number has a title.
- The menu bar opens a compact summary. Open dashboard expands it to the full page. Clicking outside hides the summary and leaves the expanded page up.

## 0.23.0 — 2026-12-12

- A Read of a file that already fits the line and token cap is allowed, even when earlier Read results were large. A missing or oversized file is still held.
- HubSpot search and query tools (`query_crm_data`, and tool names that start with `search_`) are held when they set no page limit, and a limit above 100 is lowered to 100. On Codex that oversized limit is held instead of rewritten. Every other MCP tool is left untouched.
- Codex `view_image` is held before it runs when recent results are large. Attach a smaller image. `install --alerts` adds that one matcher.
- A user message of about 30k tokens or more is held once. Send it again to go ahead. Messages that start with `<`, and `/compact` or `/clear`, are left alone.
- A cold Claude resume is held a second time when the same context is still being re-sent. The third send goes through. A new model call starts the count over.
- On Grok, the next message is held once when this session or the current 5-hour window is past `budget grok`. Send it again to go ahead. `install --guard` adds that prompt check.
- `limitcast budget run <tokens>` holds the next tool call once a Claude Code subagent's own transcript passes that many new tokens. It is off until set. `off` clears it. `install --guard` adds the `run-budget` hook; Read and Grep are also checked by `tool-limit`.
- `limitcast jobs lean` prints a hooks-off launch line for the heaviest headless jobs and saves their start sizes. `jobs lean --check` compares the next start with that baseline. It does not edit the scheduled jobs.

## 0.22.1 — 2026-12-09

- `limitcast grok-usage` reads a Cursor login in `~/.grok/auth.json` (`cursor::session`) and asks Cursor for the included weekly percent. grok.com does not accept that login. An xAI login still asks grok.com. The login is sent only to that one host, never stored or logged.

## 0.22.0 — 2026-12-06

- `limitcast results --html` opens with a local overview of context not re-sent, forecast lead time, and protection counts. Each figure is marked estimated, measured, or counted only. The page is still one file on this computer, with no network request.
- The overview is laid out as a dark local app: a sidebar, large figures, a 26-week activity grid, and inline charts. The measurements are the same.
- The page uses the limitcast.dev palette (lime on dark), and the report below the overview is a set of cards. Comparable tables get a bar chart, with the day under each bar and the last two folders of a long project path.
- `limitcast panel` adds an L to the macOS menu bar and opens that same local page at the top of the screen. It makes no network request.
- The overview leads with the current windows in the same columns as the terminal footer: Claude's 5-hour window, then the weekly window for Claude, Codex and Grok. Each row shows percent used, percent left, reset and pace from the local forecast. A window with no reading says so. A Grok percent that comes from a dollar cap is labeled as that cap. The rest of the overview is a tighter grid of the same measured figures.
- The local page scrolls inside the window and stops at the footer, so the menu-bar panel no longer has an empty screen below the last line.
- `limitcast panel` toggles from the menu-bar L and hides when you click outside it or press Escape. The window is a rounded card. Nothing is uploaded.
- The overview names the window on pace to run out first, lists limits reached and how early the forecast called them, and ranks where new Claude tokens went. A weekly row shows today's share of its daily pace when that figure exists. The full burn report stays in the same file, closed until opened. Holds stay counts, not saved tokens.

## 0.21.1 — 2026-12-05

- Fix: `limitcast status` and `doctor` no longer crash with a stack trace when the state folder cannot be written (a read-only home or a locked-down container). After an upgrade, the one-time "what changed" note now stays quiet if it cannot be remembered, instead of repeating on every run.
- The retired paid-tier code is removed from the package (license, Polar and pilot modules, and the "Pro would have…" report branches). limitcast has been free and MIT since 0.15.0; `limitcast license`, `trial`, `activate` and `deactivate` print the same free-and-open-source message as before.

## 0.21.0 — 2026-12-03

- `limitcast report --json` and `--csv` export usage as flat rows (day, tool, project, model, sessions, calls, tokens, API-equivalent dollars) for scripts and spreadsheets. Dollars are `null`, not 0, for a model with no list price, and a cell that starts with `=`, `+`, `-` or `@` is defused for spreadsheets.
- `limitcast status --line` prints the forecast as one short line for a tmux bar or shell prompt, and `status --watch [--interval S]` redraws it live. `docs/status-bar.md` has tmux, zsh, Raycast and SwiftBar setups. `--line` makes no network request.
- `limitcast budget session <usd>` caps the API-equivalent dollars of a Claude Code session (its transcript plus its subagents). A notice at 80%; at the cap your next message is held once and new subagents are held until the cap is raised, and again at each whole multiple of it. Applied holds appear in `results`.
- `limitcast mcp` is an opt-in, read-only MCP server with `limitcast_status` and `limitcast_report`, so an agent can check its own window before it spawns subagents. It is not in the plugins, because tool definitions add to every session's starting context. See `docs/mcp.md`.
- `limitcast report` now reads Gemini CLI chat logs (token counts by day, project and model). Its dollars show `-` because limitcast has no price for its models, and there is no forecast or guard for it.
- `limitcast whatsnew` shows the release notes since the version you last saw, from the CHANGELOG.md now shipped in the package; `status` and `doctor` mention it once after an upgrade. No network.
- `limitcast update-check on|off|now` is an opt-in, off-by-default daily look at npm for a newer version: one GET of `https://registry.npmjs.org/limitcast/latest`, nothing about you or your usage. The README and site privacy text now list it as a fourth optional network feature.
- Fix: `results`, `report` and `doctor` no longer crash on a symlink to a transcript that no longer exists (Claude Code can leave one under `subagents/`).

## 0.20.11 — 2026-11-27

- Fix a Windows failure where two limitcast commands running at once could exit with `EPERM` when replacing a settings or state file another process had open. The rename now retries for up to two seconds on Windows and fails at once on other errors.

## 0.20.10 — 2026-11-25

- Enforce per-session subagent caps across parallel starts and independently of usage receipts. Type names are case-insensitive when reading, setting, or removing a cap.
- In the jobs report, qualify connector activity as main-thread evidence, require a hook-dependency check before trying a hooks-off run, and describe observed prompt-cache reuse without assigning a cause.
- In Codex doctor, report disabled hooks separately from hooks that need approval.

## 0.20.9 — 2026-11-23

- `limitcast report --jobs` now lists what the latest run of each heavy job loaded: every named startup group, the part of the starting prompt the transcript does not itemize, and MCP servers that were loaded and not called. The cold-start note says a stable prefix does not recover that cost, because each run is a new process. The launch line remains hooks off, which keeps claude.ai connectors.
- `limitcast budget type <type> <count>` holds a new subagent of that type once the session already has that many running or finished, on Claude Code, Codex and Grok. It is off until set. A resume is not counted. The guard does not add a `model` field to a Grok spawn.
- `limitcast report --why --src codex` and `--src grok` split new tokens into subagents, main-thread input and output, and the largest sessions. Those ledgers do not name tools, so they do not invent a tool breakdown.
- The pre-call Read and Grep cap also applies when a tool's results add up to at least 200k new tokens over 3 or more calls, even if the average is under 5k. MCP arguments are still never rewritten or held.

## 0.20.8 — 2026-11-23

- Add native Windows installation with Node.js 22+ and Git for Windows; WSL is optional. Hook launchers handle Windows paths and existing status lines, with Windows desktop notifications and dashboard opening.
- Fix Windows lock contention and orphan recovery, transcript path detection, and model-worker timeout cleanup. The full test suite and packed npm installation now run on Windows, macOS and Linux with Node 22/24/26; publishing requires all eleven CI jobs.

## 0.20.7 — 2026-11-21

- Fix: install, reinstall and `doctor --fix` keep a wrapper you put around a limitcast hook command (for example a host adapter running `sh -c '<limitcast command>'`). Only the limitcast invocation inside it is updated, and `--notice` is added inside the wrapper instead of after it. A wrapper around a launcher path that has since moved is replaced by the current command.

## 0.20.6 — 2026-11-21

- Fix: transcripts are split into lines on newline only. A record holding U+2028 or U+2029 (common in scraped web text) was torn into unparseable pieces, so `trim` reported the usage history as incomplete and suggested nothing, and token, startup and Codex readers dropped the record. The usage and where caches are re-read once.
- Fix: `trim` suggests hiding only skills that `skillOverrides` can hide: personal and project skills, commands and account-synced skills. Plugin and bundled skills are no longer listed or counted in the removable estimate.

## 0.20.5 — 2026-11-19

- Fix: install, reinstall, notice folding and uninstall preserve unrelated commands in shared hook groups. Dedicated Grok hook files containing foreign commands are refused.
- Fix: installation stages host settings and the launcher before committing, with atomic writes and the existing recovery journal; invalid later-host settings leave earlier hosts unchanged.
- Fix: deferred Grok receipts serialize queue changes and settlement, retain native identity aliases and ignore repeated completions.
- Fix: doctor requires Node 22+, matching the package requirement.
- Release: npm publication requires a clean checkout and successful complete push CI for the exact release commit. Coverage floors are unchanged.
- Validation: add configuration ownership, rollback, concurrent receipt and publication regressions, plus a real-task optimizer measurement protocol. Net savings remains unproven.

## 0.20.4 — 2026-11-18

- Fix: the shared PostToolUse notice checks every tool result. A large write, edit, search, or directory listing is reported once per tool per session, and Codex and Grok record its size. An alerts-only install still follows its hook matcher.

## 0.20.3 — 2026-11-18

- Fix: optimizer hooks lock their own state. They no longer take the settings lock or read `config.json`, so a trim or a broken settings file cannot stall or skip them. An optimizer update that does not change the state is not rewritten.
- Fix: when the repository optimizer and the large-result notice are both installed, one PostToolUse process does both. Tools outside that notice matcher still record only the optimizer event.

## 0.20.2 — 2026-11-17

- Metadata: the npm `author` field now names the public project contact and links the maintainer page, https://limitcast.dev/sam-stull/. No code changes.

## 0.20.1 — 2026-11-17

- Fix: Claude trim parses activity independently of JSON whitespace and refuses cuts when usage evidence is missing or incomplete, including cached histories.
- Fix: unchanged usage keeps one fresh observation per series without appending duplicate history; old short-window burn rates and overdue predictions cannot authorize forecast holds.
- Fix: Codex/Grok MCP proposals require five completed sessions that observed the particular server. Removed and re-added servers start a new evidence window.
- Fix: Claude trim validates nested settings and undo entries before writing, preventing false successful changes on unsupported schemas.
- Fix: Claude transcript ingestion shares the 400-tool catalog limit and exposes incomplete bounded reads; incomplete catalogs do not count toward pruning eligibility.
- Measurement: optimizer status counts eligible, successful, unsupported and ambiguous check observations without retaining excluded command text. Historical counters remain unknown; effectiveness and net savings remain unproven.
- Validation: add regression fixtures for all audited code paths and exercise the five installed optimizer adapter contracts from the packed package.

## 0.20.0 — 2026-11-15

- Fix: MCP arguments are never rewritten or denied by the generic result limiter. Large-output notices remain; only native Read/Grep controls are enforced.
- Fix: live settings locks cannot be evicted based on age. Dead-owner recovery and release check unique ownership. Malformed existing settings are preserved and refused.
- Fix: Claude, Codex and Grok trim/apply/undo persist a write-ahead recovery record before changing configuration. Partial writes recover, and conflicting user edits are preserved for reconciliation.
- Fix: drift checks preserve explicit user choices, including fully disabled skills and re-enabled servers.
- Fix: Codex usage parsing accepts flat and namespaced call records, independent of JSON whitespace. Missing or incomplete usage history cannot authorize pruning.
- Validation: security scans and isolated packed-artifact smoke checks now run in CI. Added persistence, ownership, schema-safety and native model subprocess regressions, including timeout and cancelled-worker behavior.
- Measurement: optimizer status reports injected context overhead and actual model usage receipts without inferring task success or net savings. The privacy disclosure includes optional Codex-backed model calls.
- Compatibility: Node.js 22+ is now required; CI tests maintained LTS versions 22, 24 and 26 on macOS and Linux. Node 20 users must upgrade their runtime.

## 0.19.4 — 2026-11-13

The rest of the Codex and Grok parity audit, checked against live Codex 0.169 and Grok 1.0.77 sessions.

- Fix: Grok pruning never took effect. Grok replaces a user-level MCP server with the project's entry whole and ignores one that has no command, so `optimize capabilities --grok --apply` (0.19.3) wrote a file that Grok skipped and always rolled back. It now writes a stub (`command = "true"`, `enabled = false`) that never runs and copies nothing of your server's definition. Checked with the real CLI: `grok mcp list` shows the server off, and a headless Grok session does not start it. In your home directory, where the project file is your own user config, `--apply` now points to `trim --codex|--grok --apply` instead.
- New: subagent receipts for Codex and Grok. Codex prices the child's rollout at the stop; Grok writes a subagent's usage about a second after its stop hook, so the receipt is parked and logged by the next hook (the start of your next session at the latest). Both are in API-equivalent dollars and feed the spawn hint and `results`; the hint counts only the receipts of the tool that is spawning (the Grok hint used to mix in Claude's).
- New: the fat-tool notice and limit check for Codex and Grok (`install --alerts`). Tool names are normalized per host (Grok's `server__tool` and `read_file`), result sizes are learned from the hooks as they run, Grok may lower a limit in place, and Codex is held with a message that names the limit to use.
- New: starting-context alert for Codex and Grok (`install --alerts`), each with its own baseline beside Claude's. `trim --codex` reports the measured first-call prompt of your latest interactive session; `trim --codex` and `--grok` skip subagent sessions when measuring.
- New: Codex limit notifications (`notify on`) from a throttled Stop hook, because Codex has no status line to raise them from (`install --guard`).
- New: Codex price rows (`gpt-6.1-sol`, `gpt-5.6-sol`, from OpenAI's pricing page, read 2026-11-13; `codex-auto-review` has no list price and stays unpriced). The xAI rows were checked again.
- Fix: Codex encrypts `spawn_agent` arguments, so the duplicate-spawn hold now compares the task name the model gave, and a Codex subagent with no type is "default" on both the spawn and the stop. A Codex home other than `~/.codex` is recognized by its payload.
- Fix: Codex and Grok subagent threads count as subagent usage of the session that spawned them in `report` ("Subagents used N% of Codex tokens").
- Fix: `doctor` asks Codex itself which limitcast hooks it trusts (`hooks/list`) instead of looking for a key in `config.toml`, so an edited hook that still has a key is reported.
- Fix: old Grok "under" outcomes in the value record are judged again from the rebuilt Grok readings, or marked unknown when the block is gone.

## 0.19.3 — 2026-11-13

Codex and Grok parity, from an audit of how each host was handled.

- Fix: `optimize capabilities --codex` failed on Codex 0.169 (it lists `multi_agent` as "deprecated", which is still a control).
- New: the optimizer proposes MCP servers that no session in the repository called, for Codex and Grok, and switches them off per project (`.codex/config.toml`, `.grok/config.toml`, `enabled = false`). Same safeguards as Claude: five sessions of evidence, a keep list, a journaled write, a post-write check against `codex mcp list` / `grok mcp list`, and an undo that restores exact bytes. Grok has no persistent setting for built-in tools, so it proposes servers only. The Claude tool catalog now holds 400 tools instead of 200.
- Fix: a model pinned for Grok (`subagent-model explore grok-4.3`) was applied to Claude spawns.
- Fix: the duplicate-spawn hold never fired for Codex, whose `spawn_agent` sends `message`; a Grok `resume_from` re-run is no longer held as a duplicate. Codex and Grok now send `SubagentStop` to clear the hold (`install --guard` adds the hook; approve it in Codex).
- Fix: `results`, the weekly line and the value rollup judged every past Grok block without readings, so outcomes were invented. Grok windows are rebuilt from the spend ledger, and percentages round.
- Fix: Grok's status line overwrote the Claude feed file that `doctor` checks. Notifications say "Grok". Session labels in the burn report use the end of the id, because Codex and Grok ids start with a timestamp.
- Fix: `after-reset` accepts `--src grok`, and without `--window` uses the shortest window the tool reports (a Codex plan with only a 7-day window used to fail on the default 5h).
- Fix: Grok cost in `report` uses the cost Grok recorded for each turn instead of pricing the whole turn at the long-context rate (about 1.8x too high).

## 0.19.2 — 2026-11-11

- Fix optimizer learning so replacements preserve the verification check. Lint, build, type-check and unrelated test runners cannot substitute for one another; incompatible historical replacements are excluded from injected context.
- Cache repository maps only from clean trees and regenerate legacy caches. Restoring an edited file no longer leaves temporary declarations in the clean-tree map.
- Show the LimitCast icon in Codex plugin settings, and update all plugin commands to the matching package version.

## 0.19.1 — 2026-11-09

- Fix Codex code-mode patch normalization: decode JSON-escaped patch literals before hashing the edited filename. Repeated edits to the same file now remain one churn signal even when the patch body changes. No source text is retained. A native-shaped replay regression verifies that the loop detector redirects this case.

## 0.19.0 — 2026-11-09

- Opt-in repository optimizer: `install --optimize` adds local failure-loop detection, evidence-backed check-command learning, explicit reversible built-in capability pruning and a bounded tracked-source map. Existing forecasts, guards and MCP trimming remain available. Learning, map injection and model calls start off.
- Native Claude Code, Codex and Grok hook adapters, per-repository evidence, concurrent-event serialization, bounded receipts, three-session fact confirmation, contradiction retirement, privacy filtering and a deterministic replay/evaluation workflow. See `docs/optimizer.md` for the supported surface and limits; these additions do not establish comparative real-world savings.
- Capability changes journal before writing, refuse tracked/symlinked/conflicting configuration, verify Codex's actual project feature state and restore only if the file still matches. The optimizer's state-writing hooks use the settings lock; existing read-only hooks are unchanged.
- Optional Codex-backed model worker selects verified check guidance and judges suspicious loops asynchronously. Six attempts per repository per day, 45-second native timeout, grounded outputs, three-session promotion, stale-turn rejection and inspectable actual usage/error receipts.
- Copilot CLI personal hooks and Pi extension adapters support context injection, loop redirects and evidence collection. Forecasting remains specific to Claude/Codex/Grok; the optional model backend requires an authenticated Codex CLI.
- Tests: isolate the launcher's missing-install fixture from a real Homebrew installation and verify its PATH fallback separately.

## 0.18.3 — 2026-11-08

- Fix: two commands that change settings at the same moment no longer lose one of the changes. `budget`, `plan set`, `trim keep`, `models`, `grok-usage` and the other commands that write `config.json` each read the file and wrote it back, so when two ran together (a second terminal, a script) the later write undid the earlier change. Every settings write now takes a short lock, re-reads the file inside it, and writes the result through a temp file. A lock left by a command that was killed is broken after 2 seconds. Hooks only read settings and never wait on the lock.

## 0.18.2 — 2026-11-08

- Fix: a mistyped option now fails with `Unknown option --gaurd` and exit 1. Before, `limitcast install --gaurd` or `trim --aply` ignored the typo and ran the plain command. Hooks (`guard`, `statusline` and the others) are not checked, so they still fail open.
- Fix: settings (`config.json`), the usage cache, `last.json` and the pruned `samples.jsonl` are written to a temp file and renamed. A hook that read one while a command was writing it could see an empty file and treat budgets and the keep-list as unset for that call.
- Faster: `results` reads usage once instead of walking the transcripts twice (median 5.3 s to 4.2 s on a machine with 6,500 transcripts). The usage cache (17 MB there) and the `report --why` cache are rewritten only when a transcript changed. Other commands did not measurably change; the transcript walk (about 0.6 s per pass there) is what is left.
- `report --why` says "reading N transcripts for the first time" before a cold read of more than 100 transcripts, which took 25 s with no output.
- Comments and docs: removed the "Pro" labels that outlived 0.15.0, and folded the stale "Unreleased" block into 0.15.0 in this changelog.

## 0.18.1 — 2026-11-05

- `results` leads with the net change in the controllable starting context, then says how many sessions started below the first snapshot. The estimated tokens-not-re-sent figure stays, after that line.
- `trim --apply` turns off only MCP servers that have been quiet for 30 days. Servers unused in the report window but used within 30 days are listed and left on. `install`, `doctor --fix`, and a trim report (not `trim keep`, `--undo`, or `--share`) seed `ego-browser` on the keep-list when it has never been set. An empty keep-list refuses `--apply` unless you pass `--yes`.
- The Codex guard reads back to local midnight, and at least the last two hours, so today's share of a weekly window can see a reading from before midnight.

## 0.18.0 — 2026-11-01

- New: the guard holds a second subagent of the same type and prompt while the first is still running in that session. Claude's stop hook clears it; a record older than 30 minutes is dropped so a missed stop cannot hold the prompt all day. `LIMITCAST_ALLOW=1` still spawns.
- New: `install --alerts` adds a PreToolUse check. After `report --why` or `report --jobs`, a tool whose results averaged at least 5k tokens over 3 or more calls is held when the call sets no limit (Read, Grep, and MCP tools), or its limit is lowered when it is above the cap (400 lines for Read, 100 for MCP). Bash and WebFetch are left alone. Re-run `install --alerts` to add the hook.
- New: `report --jobs` names the startup piece that changed between the earliest and latest run of a job, when both runs recorded one.
- New: after 5 idle minutes (`LIMITCAST_CACHE_NOTICE_MINUTES`) a large session's next message is announced and still sent. The hold stays at 60 minutes (`LIMITCAST_CACHE_MINUTES`).
- Fix: `trim --share` keeps configuration names and paths private when no measured startup transcript is available, and honors totals-only output for Codex and Grok. Sharing cannot be combined with keep-list edits, apply, or undo.
- Community: release-email instructions, Discussions, tester guidance, contribution and issue/PR templates, and a weekly maintainer draft reminder.

## 0.17.3 — 2026-10-28

- Fix: the Grok status line prints one line per tool. Claude and Grok windows no longer share one unlabeled row (two 7d figures and two daily shares). Host windows stay on `limitcast:`; Claude on Grok is `limitcast claude:`.

## 0.17.2 — 2026-10-27

- Fix: doctor accepts Claude sessions awaiting their first assistant response and optional subscription limit fields, while still rejecting malformed readings.
- Fix: memory checks follow plain filename citations, exclude agent policy files, and distinguish missing local links from externally indexed notes. The memory audit command checks external catalog provenance before proposing repairs.

## 0.17.1 — 2026-10-27

- **Fix:** the Grok weekly-usage request now sends `User-Agent: limitcast` instead of `Grok Build`, so it says who is asking. grok.com gave the same answer with either. `limitcast grok-usage on` and the docs no longer say the request is the one Grok Build makes: that was never verified.

## 0.17.0 — 2026-10-27

- New: `limitcast grok-usage on` shows Grok's real weekly % used. Grok keeps no % on disk, so limitcast asks grok.com for your billing cycle with the login in `~/.grok/auth.json`, about every 5 minutes. It is off by default because it is the one place limitcast uses a login: the login is read in memory, sent only to grok.com (redirects refused) and never stored or logged. The readings feed `status`, the Grok status line, the guard and `doctor`, and a weekly dollar cap steps aside for them. `limitcast grok-usage off` stops it. Weekly plans only; a monthly credit plan is reported but not forecast.

## 0.16.0 — 2026-10-27

- New: `limitcast memory [dir]` checks this project's auto-memory folder: how much of `MEMORY.md` fits in what Claude Code loads every session (the first 200 lines or 25 KB), broken links, topic files nothing links to, and files over 150 lines. `limitcast doctor` shows the same as one line and fails it only when the index is past the cap.
- New plugin commands: `/limitcast:memory-audit` (stale, broken, unlinked and contradictory notes; proposes fixes, changes nothing until you agree) and `/limitcast:memory-split` (an oversized memory file into a short hub plus topic files, after you approve the boundary).

## 0.15.0 — 2026-10-27

- All features are now free and open source under the MIT License, copyright Sam Stull.
- Removed subscription/trial requirements and runtime billing-service checks. Existing activation commands are harmless compatibility messages; old local license files are left untouched.
- Previously installed preview guards now enforce forecasts and enabled budgets; `LIMITCAST_ALLOW=1` remains the override.
- Guards, model controls, budgets, trimming, alerts, notifications and dashboards work without a key. Controls remain opt-in, with existing keep-lists, undo and overrides.
- Added guided read-only onboarding, accurate weekly capacity reporting, private share totals and local pilot measurement.
- Read-only `limitcast onboard` guides setup, personal findings, trial choices, restarts and safe controls without changing settings.
- `results`, its local dashboard and voluntary share output separate provider usage, estimated context reduction, protection events and free previews. Weekly context estimates use main-thread call timestamps, including sessions crossing the boundary; legacy state remains readable and is rescanned when available.
- Hook records accept host operation IDs so reporting can deduplicate repeated decisions. Missing IDs stay explicitly labeled attempts. Existing guard decisions, overrides and entitlement checks are preserved.
- Savings/trim labels state the character-count/baseline estimate. Previous-period comparisons require complete history; no model/cache/block savings are invented. Added a local consent-based pilot metrics tool and market/retention protocol.

## 0.14.0

- New: `limitcast trim keep <name>[,<name>]` lists servers and skills that `trim --apply` never turns off or hides (Claude, Codex and Grok), for example `limitcast trim keep ego-browser`. `trim` shows what it would keep, and `--remove <name>` drops one.
- New (Pro): the `today N% left` pace of a weekly window now acts. You get one notification a day at 80% of today's share, and `limitcast budget today on` makes the guard hold new subagents once today's share is used up, until local midnight. It is off by default, a window already at 100% is left to the tool, and `LIMITCAST_ALLOW=1` overrides it. Free installs see what Pro would have held in `results`.
- `limitcast status` now says which window runs out first and where else there is room, for example "You'll hit Claude 7d first (Thu 14:00). Grok 5h still has $38."

## 0.13.1

- **Fix:** the advice at the end of `limitcast report --jobs` told you to launch a job with `--setting-sources "" --strict-mcp-config`, which also drops the claude.ai connectors, so a job that reads from HubSpot or Slack would stop working. It now leads with `--settings '{"disableAllHooks": true}'` (hooks off, connectors kept; about 16k new tokens down to about 5k per start in one test) and says plainly that the harder flags drop the connectors.

- **Grok API-equivalent cost.** `limitcast report` prices Grok models at xAI list prices (docs.x.ai, 2026-10-26): grok-4.7 / 4.6 / 4.5 / 4.3 / 4.20 and grok-build-0.1, including the 200k-prompt long-context rate. Cache creation is billed as input (xAI lists cached reads, not a write multiplier). `grok-4.6-build` matches `grok-4.6`. Unknown models stay uncounted.
- **Grok `subagent-model`.** `limitcast subagent-model explore grok-4.3` accepts grok ids, matches types case-insensitively, and writes `[subagents.models]` in `~/.grok/config.toml` (restart Grok). The guard rewrites `spawn_subagent` only when the spawn already has a `model` field: adding one fails Grok's schema and would deny the call.

## 0.13.0

- New (Pro): `limitcast plan` says whether your Claude plan fits how much you use. It keeps a record of the peak of every 5-hour and weekly window (so it needs a week or two of history before it recommends anything), then points to the next plan with the monthly price difference if you reached a limit three or more times (or the weekly limit once), or to a smaller plan if its limits would have held your busiest windows with room to spare. It also shows what your Claude Code tokens would cost at API list prices. Set your plan with `limitcast plan set pro|max5|max20`.

- New (Pro): `limitcast report` shows the API-equivalent cost of your tokens: a total line, and a dollar column by tool, day, project, model and session. It prices input, 5-minute and 1-hour cache writes, cache reads and output at the API's list prices for Claude 5.x models (Haiku is priced higher above 100k-token prompts); any other model is left out and counted as "not counted", never as $0. Add or change prices in `~/.local/state/limitcast/prices.json`.
- New (Pro): `limitcast subagent-model <type> <model>` runs every new subagent of that type on the model you choose, for example `limitcast subagent-model Explore haiku`. A spawn that names its own model is left alone. While a window is tight, a type pinned to Opus is still moved to Sonnet. `limitcast subagent-model` lists what is pinned and the types you ran in the last 30 days, and `results` counts the subagents it moved (free installs see what it would have done).

## 0.12.0

- **Grok status line, trim and guard.** `limitcast install` wraps `[ui.status_line]` in `~/.grok/config.toml`. `--guard` writes `~/.grok/hooks/limitcast.json` for `spawn_subagent`. `limitcast trim --grok` measures the system prompt and unused MCP servers (`--apply` / `--undo` like Codex). Grok stores spend, not a % used: the status line shows `grok 5h $X · 7d $Y` from `usage.json`; `limitcast budget grok <usd>` (Pro) turns that into a forecast the guard can block on.
- `limitcast report --why` now splits subagent tokens by type and model and shows all new tokens by model. A subagent's type comes from the `.meta.json` file next to its transcript. Models may count differently against your limit, so these are token counts, not window shares.
- `limitcast report --jobs` adds a cold-starts column per job and a "Cold starts" section: how many runs started without the prompt cache, how much more that cost than the same job's warm runs, and whether starting a job's runs closer together would help.

- New (Pro): `limitcast report --jobs` lists the scheduled (headless) jobs whose runs spend the most new tokens just starting. Runs of one job are grouped by the first 45 characters of their prompt, with runs, average new tokens at start, average starting prompt, share of all new tokens and calls per run, plus how to launch a job leaner. `report --why` points to it when there are headless runs.

- New (Pro, `install --alerts`): a PostToolUse hook tells you, once per tool per session, when a single tool result is very large (about 20k tokens or more, from its size; `LIMITCAST_TOOL_TOKENS` changes the threshold), with what to ask for next time. It runs on Bash, Read, Grep, WebFetch and MCP tools, shows the message to you only, and adds about 30 ms per call. Re-run `limitcast install --alerts` (or `doctor --fix`) to add it to an existing install.
- `limitcast report --why` ends with "What to try": how many single steps added over 20k new tokens and what share of tool-result tokens they were, and advice for the sources whose results average 2k+ new tokens.

- New (Pro, with the guard): before a subagent starts you see what that kind has cost you, e.g. "Explore subagents have cost you a median ≈1.2% (max ≈3.6%) of a 5-hour window over 7 runs; this window is 38% used". It appears once there are 3 priced runs, uses all your subagents when that kind has fewer, and stays quiet when a typical run is under 1% of a window and the window is not NEAR. It never blocks.
- New: `limitcast report --why` shows where your new tokens went (subagents, session starts, cache rebuilds after idle, tool results by tool, model output) and the largest single steps. It reads your Claude Code transcripts once and caches them, so only the first run over a few GB is slow (3 to 40 seconds, depending on whether the disk cache is warm) and later runs only read what changed.
- `limitcast report` now ranks projects, models and sessions by new tokens (input, cache writes, output) instead of total tokens, so cached reads no longer decide the order.

## 0.11.5

- The license is the Elastic License 2.0, as in 0.11.3. 0.11.4 was published with the wrong license text and is deprecated; use 0.11.5 or later. No code changes.

## 0.11.3

- If you wrap your own status line, the limitcast line (`5h 14% · 7d 18% · today 9% left`, plus any warning) now always shows on the line under it. Before, it appeared only when there was something to act on, so the runout forecast was invisible to anyone with their own status line.
- A status-line script that prints without a trailing newline no longer gets the limitcast line glued onto its end.

## 0.11.2

- When a Polar license stops working because the subscription ended or the key was revoked, `limitcast license` now says so and links to pricing, instead of "license not found at Polar".

## 0.11.1

- Install docs: Homebrew 7+ refuses formulas from untrusted taps, so the README now says to run `brew trust samstull9007/limitcast` before `brew install`. No code changes.

## 0.11.0

Four new Pro features, each priced from your own measured tokens-per-percent:
- **Cold-cache warning:** after a pause longer than the prompt cache lives (60 min; `LIMITCAST_CACHE_MINUTES`), the next message re-sends the whole context as new tokens. A UserPromptSubmit hook holds that first message once, when the context is 100k+ tokens, and says what it costs ("≈1.5% of your 5-hour window, ≈0.02% if the cache were still warm"). Send it again to go ahead, or `/compact` first. Background-agent reports and `/compact`/`/clear` are never held. Free installs record what it would have held.
- **Subagent receipts and budgets:** a SubagentStop hook shows what each finished subagent cost ("that Explore subagent used ≈2.1% of your 5-hour window (34 calls, 180k new tokens)"). `limitcast budget subagents <percent>` makes the guard hold new subagents once they have used that share of the current window.
- **Limit-change alert:** the daily rollup keeps a 3-day calibration per day and notifies you when the new tokens per 1% of your window moves by 15% or more against the weeks before ("Your Claude limit looks smaller: 1% now takes ~139k new tokens, down from ~167k"). `results` shows it for two weeks.
- **Phone and webhook notifications:** `limitcast notify ntfy <topic>` and `limitcast notify webhook <url>` (Slack and Discord) send every notification there too, by a detached `curl`, so no hook waits on the network. Only the notification text is sent.

Also: `results` has a "Subagents and cold caches" section; the weekly summary and the free weekly hint count cold-cache holds and budget holds. `install --guard` adds the two new hooks and `uninstall` removes them, leaving your own hooks alone; `limitcast doctor` tells Pro users who installed `--guard` before 0.11 to run `limitcast doctor --fix`.

## 0.10.1

- `results`, `trim`, `report`, `saved` and `drift` print headings and highlights in bold in a terminal instead of showing raw Markdown (`##`, `**`). Piped output and `--out` files are still Markdown; `NO_COLOR` gives plain text without the markers.

## 0.10.0

Robustness:
- Hooks go through a small launcher in the state dir (`limitcast-hook.sh`) that survives Node upgrades: if the Node or limitcast it points at moved, it runs `limitcast` from PATH, and if that's gone too, your status line still shows and every hook allows. `limitcast doctor --fix` re-installs with the current Node. (Codex asks you to approve the guard again after a re-install.)
- Daily background health check (the doctor checks): a problem shows `⚠ run limitcast doctor` in the status line, and a notification if they're on.
- `trim --apply` cuts that a running Claude Code session wrote over (all at once) are put back at the next session start. Ones you turn back on yourself are left alone.
- Parsed transcripts are cached: `trim`, `report` and the dashboard read only new or changed ones (41 s → 1 s on a heavy setup).

Value and conversion:
- `results` shows what a smaller starting context was worth against your 5-hour limit, calibrated from your own readings: how many new tokens and how many cached tokens move your meter by 1%.
- `limitcast trial`: Pro for 7 days on this computer, no card.
- Free installs see one line a week in the status line with what Pro would have done (subagents stopped, moved to Sonnet), when there's something to show.
- `install` shows your starting context right away and what `results` will show in a week.
- Team plan: $69 per seat per year (3 seats minimum), each person gets their own key.
- Claude Code plugin marketplace in this repo (`/limitcast:status`, `/limitcast:results`, `/limitcast:trim`) and a Homebrew tap.

## 0.9.2

- macOS notifications come from limitcast's own notifier app (`dev.limitcast.notifier`, no Dock icon, built and ad-hoc signed by `limitcast notify on` with the tools macOS ships), so "limitcast" is listed in System Settings → Notifications and can be allowed there. Before, they came from osascript, attributed to Script Editor, which may not be listed at all. `notify on` also sends a first test notification.

## 0.9.1

- Pricing in the README: Pro is $9/month or $79/year with a 14-day free trial; the Lifetime plan is retired (existing keys keep working). No code changes.

## 0.9.0

Pro now acts on what limitcast sees; free gets the daily allowance and a preview of each action.

- **Daily allowance (free):** weekly windows show today's even share of what's left until the reset, and how much of it today used: `7d 41% · today 6% left` in the status line, a `today` column in `status`.
- **Model guard (Pro):** while a Claude window is NEAR or AT_RISK, a new subagent that would run on the main model (or Opus/Fable) runs on Sonnet instead, through the hook's `updatedInput`. An explicit Sonnet or Haiku is left alone; `LIMITCAST_ALLOW=1` keeps the main model. Free installs record what Pro would have switched. `results` counts the switches.
- **Account headroom (Pro):** `status` lists every other Claude account with current readings; when the current one is NEAR, AT_RISK or at its limit, the status line points to the one with the most room.
- **Long sessions (Pro):** past ~150k tokens re-sent per model call, the status line suggests `/compact`. If you wrap your own status line, Pro adds a second line only when there is something to act on.
- **Desktop notifications (Pro, opt-in):** `limitcast notify on` sends one notification when a Claude window turns NEAR, AT_RISK or HIT, and when it resets after a HIT (macOS, or Linux with notify-send).
- **Run after reset (Pro):** `limitcast after-reset [--src] [--window] [--detach] -- <command>` waits for the reset, then runs the command.
- **Codex trim:** `limitcast trim --codex` shows the AGENTS.md size Codex loads and the MCP servers in `~/.codex/config.toml` you haven't used; Pro names them and `--apply` turns them off with `enabled = false` (backed up; `--undo` restores the file exactly).
- **HTML dashboard (Pro):** `limitcast results --html` writes results, current windows and the burn report to one page and opens it.

## 0.8.1

- Weekly (and other multi-day) windows are forecast from the average pace over the last full day, idle time included, instead of the last hour. One busy hour no longer shows a weekly runout days early (`7d 3% ⚠ out Tue`). If the last hour's pace would run the window out within the hour, that still wins, so the guard catches a burst near the end of the week. The 5-hour window is unchanged.

## 0.8.0

- Fix: Claude readings were forecast per session, and a short session rarely has 5 minutes of readings, so the forecast and the guard often had no burn rate. Sessions of the same account (same window reset times, usage only rising) now share one history. On the author's own data this turned a missed 7-day limit into a 40-minute warning.
- New **NEAR** status at 95%+, even before there is a burn rate. The guard still blocks only on AT_RISK.
- `limitcast trim --apply` (Pro): hides the unused skills from the model (`skillOverrides`, `/name` still works) and turns off the unused MCP servers for that project (the same list `/mcp` writes). Backs up both files; `limitcast trim --undo` reverses exactly what it changed. Plugin skills and servers whose exact name it can't confirm are listed for `/plugin` and `/mcp`. `trim` warns if something it turned off still loads.
- Guard preview: without Pro, `install --guard` installs the guard in log-only mode. It never blocks; `limitcast results` shows what Pro would have blocked and whether those windows then ran out.
- Weekly summary (Pro, with `--alerts`): once a week at session start, one line to you (never the model): limits reached, warning lead, subagents blocked, tokens saved.
- `limitcast results --share`: totals only, safe to post.
- `limitcast results` opens with what limitcast did since it started watching, kept beyond the 8 days of raw readings: tokens not re-sent (your smaller starting context times every main-thread model call, read from your transcripts), how many of the limits it watched you approach it warned you about and how far ahead, and the subagents the guard stopped. A daily background rollup, started by the status line, keeps it current.

## 0.7.0

- `limitcast results [--days N]`: each limit window that reached 100% and how far ahead the forecast warned, replayed from your own readings. Pro adds every subagent the guard blocked and whether that window then ran out, plus starting-context savings.
- The guard records each block (time, window, percent, forecast) in `guard.jsonl` so `results` can check it later. Nothing else is logged.

## 0.6.2

- README: Lifetime is $149 once, with no "first 100 buyers" limit. No code changes.

## 0.6.1

- Fix: a Pro license used only through hooks (guard, alerts) was never re-checked with Polar and switched off after 30 days. The status line now starts a detached weekly re-check (at most one attempt an hour) and never waits on the network.
- Free `limitcast trim` shows your measured starting context and how much of it you haven't used (totals, no names); Pro names each item.
- `doctor` no longer calls a Polar subscription "lifetime": it shows when the key was last checked with Polar.
- Clear messages when Polar rate-limits activate or deactivate. `limitcast license` is in the help.
- README states exactly what talks to Polar. Biome lint in CI.

## 0.6.0

- Polar license keys: `limitcast activate LIMITCAST-…` registers this computer with Polar once (3 computers per key), then works offline. Interactive commands re-check weekly; hooks never touch the network. A key keeps working 30 days offline, and stops when Polar says it was revoked, refunded or expired.
- `limitcast deactivate` frees this computer so the key can move to another one.
- Signed offline keys (`LC1.…`) still work.

## 0.5.0

- `install --alerts` (Pro): a SessionStart hook that tells you, as a message the model never sees, when your starting context grew ~1k+ tokens since the last session, naming what grew. Runs in ~0.3 s.
- `limitcast saved` (Pro): how much the part of your starting context you control dropped since limitcast first measured it, times your interactive sessions since.
- `limitcast trim --share`: a summary with totals only (no project, file, skill, server or hook names), safe to post.
- `doctor` now checks that your latest Claude Code, Codex and Grok logs still contain the fields limitcast reads, and says so plainly when a tool changed its format.
- Log-format contract tests with fixtures mirroring the real field names of all three tools.

## 0.4.0

- `trim` measures your latest interactive session's starting context from its transcript: each SessionStart hook's output, MCP server instructions and tool names (per server), the agent list, the skill listing (per skill) and instruction files. "Measured savings" counts the MCP servers and skills you haven't used in the period (Skill calls, slash commands and MCP tool calls in your transcripts), with exact sizes.
- The subagent guard is now Pro. Without a license, `guard` allows everything and `install --guard` installs only the free features.
- Landing page: "stretch your plan" positioning and a comparison with ClaudeBar and ccusage.

## 0.3.0

- Codex subagent guard: `install --guard` appends it to `~/.codex/hooks.json` (existing hooks keep their positions and trust); it judges `spawn_agent` by Codex's own limits from the last two hours of session logs. `doctor` reports whether Codex has trusted it.
- The guard now judges each tool only by its own limits; Grok's `spawn_subagent` is never blocked (Grok keeps no limit readings on disk).
- `report` includes Grok, read from each session's per-turn `usage.json` ledger.
- Fix: Codex sessions were grouped into one row in `report`.
- Fix: readings recorded before 0.2's session tagging no longer mix into forecasts (caused a false AT_RISK).

## 0.2.0

- `install` / `uninstall` / `doctor`: one-command setup with settings backup, idempotent re-install, and exact restore of your original status line.
- Pro: `report` (tokens by tool, day, project, model and session; subagent share) and `trim` (fixed context per interactive session and what loads it).
- Offline Ed25519 license keys (`activate`, `license`).
- Each Claude session is forecast from its own readings, so parallel accounts never mix.
- The guard no longer blocks windows already at 100%, so extra usage keeps working.
- License changed to Elastic License 2.0.

## 0.1.0

- `status` runout forecast for Claude Code and Codex, `statusline` recorder, `guard` subagent hook.
