# Limitcast

[![npm version](https://img.shields.io/npm/v/limitcast.svg)](https://www.npmjs.com/package/limitcast) [![CI](https://github.com/SamStull9007/limitcast/actions/workflows/ci.yml/badge.svg)](https://github.com/SamStull9007/limitcast/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/npm/l/limitcast.svg)](LICENSE) ![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-3c873a.svg)

Limitcast forecasts usage limits for **Claude Code, Codex, and Grok**. See how much allowance you have left, whether it will last until your next reset, and what to do about it: hold new subagents, trim the context you load, and get warned in time. Free, MIT-licensed, and local-first.

<a id="install"></a>

## Quick start

Requires **Node.js 22+** on macOS, Linux, or Windows. Native Windows hooks require [Git for Windows](https://git-scm.com/downloads/win).

```sh
npm install -g limitcast
limitcast onboard
```

`onboard` checks your setup and tells you what to run next. Choose your tool below.

- **Claude Code.** Run `limitcast install`, restart Claude Code, and complete a normal turn so Limitcast can record the first readings. Your existing status line stays in place.
- **Codex.** Run `limitcast status` after a normal turn. Forecasts read your existing Codex session logs without a hook.
- **Grok.** Run `limitcast report --src grok` to see usage. To forecast a limit, set a dollar budget with `limitcast budget grok <usd>` or [opt into weekly usage readings](docs/usage.md#install).

<details>
<summary>Homebrew, Claude Code plugin, and Windows setup</summary>

**Homebrew**

```sh
brew trust samstull9007/limitcast
brew install samstull9007/limitcast/limitcast
```

**Claude Code plugin**

```text
/plugin marketplace add SamStull9007/limitcast
/plugin install limitcast@limitcast
```

The plugin adds `/limitcast:status`, `/limitcast:results`, `/limitcast:trim`, `/limitcast:memory-audit` and `/limitcast:memory-split`. Run `limitcast install` for the status-line recorder.

**Windows**

Use PowerShell, Command Prompt, or Git Bash. If PowerShell blocks `npm.ps1`, use `npm.cmd`. Git Bash launches the hooks and WSL is optional. See the [Windows setup and troubleshooting notes](docs/usage.md#install).

</details>

<a id="forecast-guard-and-trim"></a>

## See it in action

![The Limitcast menu-bar summary, then the dashboard it expands to, then the summary again.](https://limitcast.dev/blog/limitcast-0-24/demo.gif)

`limitcast app` builds and installs a Mac app with a window, a Settings screen and the same summary in the menu bar. `limitcast panel` drops just that summary from the macOS menu bar. Open dashboard expands the same window. [The 0.24.0 note](https://limitcast.dev/blog/limitcast-0-24/) explains the estimate: Claude context later calls did not send again. It is not a count of tokens saved.

![Example Limitcast status output. Claude’s five-hour window is 71% used and is projected to run out at 16:40, twenty minutes before its reset.](docs/assets/forecast-preview.png)

In this example, Claude Code is on pace to reach its five-hour limit **20 minutes before it resets**. You could finish the current work, wait to start a parallel job, or use a provider with room left. Once your own readings are available, run `limitcast status` to see the forecast.

[Watch the terminal demo](https://limitcast.dev/#demo-title) · [See the illustrated tour](docs/tour.md) · [Visit limitcast.dev](https://limitcast.dev/)

## What Limitcast does

### Know when you will run out

- **Runout forecast.** Burn rate and the clock time each 5-hour and weekly window runs out, with NEAR and AT_RISK tiers. When a window is on pace to run out, `status` names the one that binds first and where else you have room.
- **Status line.** Wraps your existing Claude Code status line and adds the forecast beneath it, such as `limitcast: 5h 14% · 7d 18% · today 9% left`. `uninstall` restores the original.
- **Daily allowance.** Today's even share of each weekly window, so you can pace the week.
- **Always in view.** `status --line` prints one short line for a tmux bar or shell prompt, and `status --watch` redraws live. Setups for tmux, zsh, Raycast and SwiftBar are in [docs/status-bar.md](docs/status-bar.md).
- **For agents (opt-in).** `limitcast mcp` is a read-only MCP server with `limitcast_status` and `limitcast_report`, so an agent can check its own window before it spawns subagents. Not installed by default. See [docs/mcp.md](docs/mcp.md).
- **Limit-change alert.** Re-measures how many tokens move your meter by 1% every day and tells you when that shifts by 15% or more.
- **Other accounts.** Lists your other Claude accounts, and points to one with room when this one is near its limit.
- **Plan fit.** `limitcast plan` says whether you reached your limits often enough to consider a larger plan, or used so little that a smaller one would have fit.

### Stop the run-out before it happens

- **Subagent guard** for Claude Code, Codex, and Grok. Holds a new subagent when that tool's own window is on pace to run out before it resets. Agents already running continue.
- **Subagent receipts and budgets.** See what each finished subagent cost, set `budget subagents` as a share of the window, or cap starts per type with `budget type`.
- **General-purpose starts.** The first `limitcast install --guard` sets a three-start cap per session on Claude Code, Codex, and Grok when no type budgets are saved. Existing installs keep their budgets. To adopt the same cap, run `limitcast budget type general-purpose 3`.
- **Per-run token cap.** In Claude Code, `limitcast budget run <tokens>` holds the next tool call once the subagent's own transcript reaches the cap. The denial asks the subagent to return partial findings and remaining checks. This is a tool gate.
- **Model pinning.** Run a subagent type on a model you choose, and move new Claude subagents to Sonnet while a window is tight.
- **Duplicate-spawn hold.** Holds a second spawn of the same type and prompt while the first is still running.
- **Cold-cache warning.** Tells you what the next message costs after 5 idle minutes, and holds the first message once after 60.
- **Daily budget.** `budget today on` holds new subagents once today's share of a weekly window is used.
- **Dollar cap per session.** For API-billed use, `budget session <usd>` gives a notice at 80% and then holds your next message once, and new subagents, at the cap. Cost is the API-equivalent list price of the session and its subagents. Claude Code.
- **After-reset jobs.** `limitcast after-reset -- <command>` waits for the window to reset, then runs your command.

### Trim what you carry into every session

- **Trim advisor.** Measures your latest session's starting context, names the skills and MCP servers you have not used, and shows what each costs. `trim --apply` makes the cuts, `trim --undo` reverses them exactly, and `trim keep <name>` protects what you need.
- **Codex and Grok.** `trim --codex` and `trim --grok` do the same for `AGENTS.md`, system prompt and tool definitions, and unused MCP servers.
- **Auto-memory audit.** `limitcast memory` checks how much of `MEMORY.md` Claude Code loads each session, finds broken links and unlinked notes, and `/limitcast:memory-split` splits oversized files.
- **Large tool-output notice.** With `install --alerts`, flags a single tool result of about 20k tokens or more and suggests what to ask for next time.

### See where your tokens went

- **Burn report.** `limitcast report` breaks Claude Code, Codex, Grok, and Gemini CLI tokens down by day, project, model, and session, with API-equivalent cost.
- **Export.** `report --json` and `report --csv` give the same usage as flat rows for scripts and spreadsheets.
- **Where new tokens went.** `report --why` splits subagents, session starts, cache rebuilds, tool results, and model output. `report --jobs` finds the scheduled jobs that spend the most just starting.
- **Capacity report.** `limitcast results` shows recorded consumption, applied protection decisions, forecast evidence, and an estimate of context tokens not re-sent. `results --html` opens a local page whose top is what Limitcast measured, followed by the report. `limitcast panel` drops a compact summary from the macOS menu bar. Open dashboard expands it to the full page. Nothing is uploaded.

### Get told in time

- **Notifications.** Desktop notifications when a window turns NEAR, AT_RISK, or HIT, and when it resets. Optionally send them to your phone with ntfy or to a Slack or Discord webhook.
- **Weekly summaries and drift alerts.** With `install --alerts`, starting-context drift and weekly summaries.

### Repository optimizer (opt-in)

- **Failure-loop detection** that redirects only after a sustained repeated-failure segment.
- **Check-command learning** that remembers a working replacement when a recognized check command's executable is missing.
- **Capability pruning** for built-in capabilities and MCP servers a repository never uses, with receipts and exact undo.
- **Source map** that gives agents a bounded view of the repository.

See the [optimizer guide](docs/optimizer.md).

### Stays out of your way

- **Local first.** Reads the readings Claude Code passes to your status line and the logs Claude Code, Codex, and Grok already write (and Gemini CLI's, for reports).
- **Safe to install.** `install` backs up settings and `uninstall` restores them. `doctor` checks the setup daily, and the guard allows the call if it ever fails.
- **Override anytime.** `LIMITCAST_ALLOW=1` bypasses the guard for a command or session.
- **Release notes without tracking.** `limitcast whatsnew` shows what changed since the version you last saw, from a file shipped in the package. An opt-in `limitcast update-check on` can also tell you when a newer version exists; it is off by default and sends nothing about you.

## Works with Claude Code, Codex, and Grok

| | Claude Code | Codex | Grok |
| --- | --- | --- | --- |
| Runout forecast | Status-line readings | Session logs, no hook needed | Dollar budget or opt-in weekly usage |
| Subagent guard | Yes | Yes, after you approve the hook | Yes, with a budget or weekly usage |
| Subagent receipts | Share of the 5-hour window | API-equivalent dollars | API-equivalent dollars where Grok records subagent usage |
| Model pinning | `subagent-model` | Not available | `subagent-model` with a Grok model id |
| Context trim | `trim` | `trim --codex` | `trim --grok` |
| Burn report | Yes | Yes | Yes |
| Repository optimizer | Yes | Yes | Yes |

The optimizer also has adapters for Copilot CLI and Pi.

**Gemini CLI** is read for reports only: `report` includes its token counts by day, project and model. Its API-equivalent dollars show `-` because limitcast has no price for its models, and there is no forecast or guard, because Gemini CLI records no usage-limit readings for limitcast to read.

<a id="pick-your-next-move"></a>
<a id="commands"></a>
<a id="find-the-context-you-carry-into-every-session"></a>

## Commands

| To do this | Run |
| --- | --- |
| Check your setup, read-only | `limitcast onboard` |
| Check usage, estimated runout, and reset times | `limitcast status` |
| Keep the forecast in view | `limitcast status --watch`, or `status --line` in tmux or your prompt |
| Install the status-line recorder | `limitcast install` |
| Protect the end of a usage window | `limitcast install --guard` |
| Add alerts and weekly summaries | `limitcast install --alerts` |
| Turn on the repository optimizer | `limitcast install --optimize` |
| See usage by day, project, model, and session | `limitcast report` |
| See where your new tokens went | `limitcast report --why` |
| Find costly scheduled jobs | `limitcast report --jobs` |
| Export usage for scripts or a spreadsheet | `limitcast report --json` or `limitcast report --csv` |
| Review recent usage and guard decisions | `limitcast results` (add `--html` for a dashboard) |
| Open the Mac app | `limitcast app` |
| Menu-bar summary only | `limitcast panel` |
| Budget subagents as a share of a window | `limitcast budget subagents 15` |
| Cap subagent starts per type | `limitcast budget type <type> <count>` |
| Cap new tokens inside one subagent run | `limitcast budget run <tokens>` |
| Launch lines for the heaviest scheduled jobs | `limitcast jobs lean` |
| Cap dollars per Claude Code session | `limitcast budget session 5` |
| Pin a model for a subagent type | `limitcast subagent-model explore sonnet` |
| Check whether your plan fits | `limitcast plan set max5`, then `limitcast plan` |
| Inspect unused skills and MCP servers | `limitcast trim` (add `--codex` or `--grok`) |
| Apply, undo, or protect trim cuts | `limitcast trim --apply`, `trim --undo`, `trim keep <name>` |
| Audit Claude Code's auto-memory | `limitcast memory` |
| Get desktop, phone, or webhook alerts | `limitcast notify on`, `notify ntfy <topic>`, `notify webhook <url>` |
| Run a job when a window resets | `limitcast after-reset -- <command>` |
| Read Grok's weekly usage | `limitcast grok-usage on` |
| Let an agent check its own limits | `claude mcp add limitcast -- limitcast mcp` |
| See what changed in a release | `limitcast whatsnew` |
| Hear about new versions (off by default) | `limitcast update-check on` |
| Check or repair the integration | `limitcast doctor` (add `--fix`) |
| Remove the integration | `limitcast uninstall` |

The [optional guard](docs/usage.md#subagent-guard) can hold new subagents when a limit is approaching. Agents already running continue. Restart your coding tool after enabling it and approve the new hook in Codex if prompted.

`limitcast trim` previews changes. Use `limitcast trim keep <name>` to protect items you need, `limitcast trim --apply` to make changes, and `limitcast trim --undo` to reverse them. See the [command reference](docs/usage.md#commands) for every flag and option.

## How it compares

[CodeBurn](https://github.com/getagentseal/codeburn) is a free, MIT-licensed tool that explains where AI spend went across 42 tools. Limitcast focuses on whether a usage window will last and on acting before it does. They suit different jobs and can run side by side.

| | Limitcast | CodeBurn |
| --- | --- | --- |
| Main question | Will my window last until reset? | Where did my AI spend go? |
| Tools covered | Claude Code, Codex, Grok | 42 tools |
| Runout forecast | Clock time from burn rate, per window, in the CLI and status line | Menu bar and Windows tray forecast the runout and alert before it; the CLI shows used percent and reset time |
| Subagent guard | Window-aware, on Claude Code, Codex, and Grok | Per-session dollar caps and loop stops on Claude Code |
| Subagent budgets and model pinning | Yes | No equivalent found; subagent cost is reported after the fact |
| Alerts | Desktop, plus ntfy and Slack or Discord webhooks | Threshold and forecast alerts in the menu bar and tray; no phone or webhook delivery found |
| Context trimming | `trim`, with apply, undo, and a keep-list | `optimize`, with grades, apply, undo, and a follow-up report |
| Interfaces | Terminal, status line, local HTML report, macOS menu bar panel | Desktop app, menu bar, VS Code extension, web dashboard, MCP server |
| Spend analytics | Burn report and capacity report | Drill-down by session, branch, and task, model comparison, PR yield, export |
| Telemetry | None. The menu bar panel does not send a report | None in the CLI; the desktop app, menu bar, and Windows tray send an anonymous report, on by default |

Checked on 3 December 2026 against CodeBurn's README, docs, changelog, and source. Its README FAQ still says it does not predict the runout, but its 0.9.28 changelog says the menu bar and Windows tray do, so this table follows the changelog. "No equivalent found" means we searched its docs and source and found nothing. Limitcast is independent and not affiliated with CodeBurn. For the full, sourced comparison, including where CodeBurn is stronger, read [Limitcast vs CodeBurn](https://limitcast.dev/compare/codeburn/).

<a id="three-tools-one-place-to-understand-usage"></a>
<a id="subagent-guard"></a>
<a id="how-the-forecast-works"></a>
<a id="measuring-recurring-value"></a>
<a id="upgrading-to-0150"></a>

## Documentation

- **Set up and explore** with the [usage guide](docs/usage.md), the [illustrated tour](docs/tour.md), and the [feature guide](https://limitcast.dev/guide/).
- **Keep it in view or give it to an agent** with the [status bar and prompt setups](docs/status-bar.md) and the [MCP server](docs/mcp.md).
- **Check your provider’s reset times** in the [Claude Code usage limits guide](https://limitcast.dev/blog/claude-code-usage-limits/) or the [Codex usage limits guide](https://limitcast.dev/blog/codex-usage-limits/).
- **Understand forecasts and reports** with the [forecast method](docs/usage.md#how-the-forecast-works) and [measurement guide](docs/usage.md#measuring-recurring-value).
- **Explore advanced controls** in the [subagent guard notes](docs/usage.md#subagent-guard) and the [optimizer guide](docs/optimizer.md), or see the [upgrade notes](docs/usage.md#upgrading-to-0150) for versions before 0.15.0.
- **See what changed** in the [changelog](CHANGELOG.md) and the [Limitcast blog](https://limitcast.dev/blog/).
- **Check or remove the integration** with `limitcast doctor` or `limitcast uninstall`. Uninstall restores the previous setup.

<a id="free-and-open-source"></a>
<a id="your-data-stays-yours"></a>

## Privacy and license

Limitcast reads available usage and session data on your machine. All features are free under the [MIT License](LICENSE), with no account, subscription, or license key.

Four optional features make network requests and are off by default. Phone and webhook alerts send notification text to your chosen service. Grok weekly usage sends a Cursor login only to api2.cursor.sh, or an xAI login only to grok.com, to retrieve readings. Optimizer model calls use your authenticated Codex CLI, consume your Codex allowance, and send allowlisted check commands, counts, and hashed identities. The update check (`limitcast update-check on`) asks registry.npmjs.org once a day for the latest published version and sends nothing about you or your usage. `limitcast whatsnew` reads the release notes shipped with the package and uses no network. See the [privacy FAQ](https://limitcast.dev/#faq) and [optimizer data controls](docs/optimizer.md#optional-model-learning-and-judging).

<a id="build-with-us"></a>
<a id="license"></a>

## Community

[Ask a question](https://github.com/SamStull9007/limitcast/discussions) · [Report an issue](https://github.com/SamStull9007/limitcast/issues/new/choose) · [Contribute](CONTRIBUTING.md) · [Get release emails](docs/community.md#get-release-emails)

Created by **Sam Stull**. [Changelog](CHANGELOG.md) · [Build status](https://github.com/SamStull9007/limitcast/actions/workflows/ci.yml)
