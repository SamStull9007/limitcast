<p align="center">
  <a href="https://limitcast.dev/"><img src="https://limitcast.dev/og.png" alt="Limitcast usage forecasts for Claude Code, Codex, and Grok, with example terminal readings. Free and open source." width="760"></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/limitcast"><code>npm · limitcast</code></a>
  <a href="https://github.com/SamStull9007/limitcast/actions/workflows/ci.yml"><img src="https://github.com/SamStull9007/limitcast/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><code>MIT license</code></a>
  <a href="https://nodejs.org"><code>Node.js 22+</code></a>
</p>

<p align="center">
  <strong>Know when your AI coding limits run out.</strong><br>
  Forecast usage limits, guard new subagents, and trim unused starting context<br>
  in Claude Code, Codex, and Grok.
</p>

<p align="center"><code>npm install -g limitcast</code></p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#see-it-in-action">Demo</a> ·
  <a href="docs/tour.md">Visual tour</a> ·
  <a href="docs/usage.md">Full guide</a> ·
  <a href="https://limitcast.dev">Website</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

Check your quota and reset times with the [Claude Code usage limits guide](https://limitcast.dev/blog/claude-code-usage-limits/) or the [Codex usage limits guide](https://limitcast.dev/blog/codex-usage-limits/).

> **Follow Limitcast:** select **Watch → Custom → Releases** for updates. Enable email delivery in your GitHub notification settings to get release emails. [How to subscribe](docs/community.md#get-release-emails) · [Join Discussions](https://github.com/SamStull9007/limitcast/discussions)

---

## Forecast, guard, and trim

- **Forecast your windows.** See what's likely to run out first and pace your weekly allowance. `limitcast status`

- **Keep agents in check.** Hold new subagents when capacity is tight, with receipts and optional budgets. The guard also holds a second subagent of the same type and prompt while the first is still running. `limitcast install --guard`

- **Start lighter.** Inspect unused skills and MCP servers, then trim with backups and undo. Apply turns off only MCP servers quiet for 30 days. `limitcast trim`

- **Learn from repository evidence.** Opt into repeated-failure detection, safe check-command learning, reversible built-in capability pruning and a bounded source map. `limitcast install --optimize` — see [the optimizer guide](docs/optimizer.md) for scope, safeguards and verification limits. Optional model-backed judging/learning and Copilot/Pi adapters are available; model calls consume your Codex plan.

<a id="free-and-open-source"></a>

**Free and open source.** All features are included. No Limitcast account, license key, or subscription required. Runs locally on **macOS, Linux and Windows** with **Node.js 22+**. Native Windows hooks require [Git for Windows](https://git-scm.com/downloads/win); WSL is optional.

<a id="install"></a>

## Quick start

```sh
npm install -g limitcast
limitcast onboard              # Read-only setup checks and a first useful result
limitcast install              # Add the status-line recorder
limitcast doctor               # Check the integration
```

Restart Claude Code after installing. Your existing status line stays in place, with the Limitcast line underneath. Installation backs up your settings; `limitcast uninstall` restores them.

On **Windows**, install Node.js 22+ and Git for Windows first, then run the same commands in PowerShell, Command Prompt or Git Bash. Use `npm.cmd` if PowerShell blocks `npm.ps1`. Limitcast uses Git Bash for its hook launcher and preserves Windows paths containing spaces. If Git Bash is installed in a custom location, set `CLAUDE_CODE_GIT_BASH_PATH` to its `bash.exe` before installing and starting Claude Code. Configure an existing status-line command to run in Git Bash (for a PowerShell script, invoke `powershell -NoProfile -File C:/path/script.ps1`). Desktop alerts use Windows PowerShell notifications; `limitcast notify test` checks whether Windows permits them.

Want protection as well as visibility? Enable the optional guard:

```sh
limitcast install --guard
```

The guard holds **new** subagents when a usage window is on pace to run out; existing agents continue. `LIMITCAST_ALLOW=1` overrides a hold. [Guard behavior and thresholds →](docs/usage.md#subagent-guard)

<details>
<summary><strong>Homebrew or Claude Code plugin</strong></summary>

Install with Homebrew:

```sh
brew trust samstull9007/limitcast
brew install samstull9007/limitcast/limitcast
```

Or add the Claude Code plugin for `/limitcast:status`, `/limitcast:results`, `/limitcast:trim`, `/limitcast:memory-audit`, and `/limitcast:memory-split`:

```text
/plugin marketplace add SamStull9007/limitcast
/plugin install limitcast@limitcast
```

The status-line recorder still comes from `limitcast install`.

</details>

## See it in action

**[Take the illustrated tour →](docs/tour.md)** Forecast your windows, give subagents a budget, and inspect what you load.

![Actual Limitcast CLI output in a framed terminal: usage forecasts, project and model reports, and a capacity summary. Synthetic demo data.](docs/assets/showcase.png)

<p align="center"><sub>Actual CLI output, arranged for readability · synthetic demo data · estimates are not measured financial savings</sub></p>

<details>
<summary><strong>Watch the recorded terminal walkthrough</strong></summary>

![Limitcast status, trim, and results running in a terminal](https://limitcast.dev/demo.gif)

</details>

### Find the context you carry into every session

Run `limitcast trim` to inspect what your sessions load. It names unused skills and servers and estimates their starting-context cost.

Your findings depend on your local sessions. `trim` inspects first. Use `trim keep <name>` to protect essentials, `trim --apply` to make the changes, and `trim --undo` to reverse them.

## Three tools. One place to understand usage.

| Capability | Claude Code | Codex | Grok |
| --- | --- | --- | --- |
| Usage forecast | Status-line readings | Session logs | Dollar budget or opt-in weekly readings |
| Subagent guard | `Task` / `Agent` | `spawn_agent` | `spawn_subagent` |
| Token report | Supported | Supported | Per-turn ledger |
| Context trim | `trim` | `trim --codex` | `trim --grok` |

**Codex:** forecasts and reports read your existing logs without setup. `install --guard` adds the hook; approve it in Codex before it runs.

**Grok:** reports read local spend. Set a dollar cap with `limitcast budget grok <usd>` for forecasts and guarding, or opt into real weekly usage with `limitcast grok-usage on`. [Provider setup and qualifications →](docs/usage.md#install)

<a id="commands"></a>

## Pick your next move

| I want to… | Run |
| --- | --- |
| See usage, burn rate, and reset times | `limitcast status` |
| Find what's consuming tokens | `limitcast report --why` (add `--src codex` or `--src grok`) |
| Limit subagent spend to 15% of a window | `limitcast budget subagents 15` |
| Cap one subagent type per session | `limitcast budget type general-purpose 1` |
| Pace the weekly allowance day by day | `limitcast budget today on` |
| Get a desktop alert | `limitcast notify on` |
| Review activity and protection decisions | `limitcast results` |
| Check the project's memory index | `limitcast memory` |

[All commands, notification options, model controls, and setup details →](docs/usage.md#commands)

## Your data stays yours

Limitcast reads usage readings and session logs already on your machine. Reports remain local, sharing totals is voluntary, and no billing-service connection is required.

Three optional features make network requests, all **off by default**:

- **Phone or webhook notifications** send notification text to the service you choose.
- **Grok weekly usage** reads Grok's existing login and sends it only to grok.com to retrieve your usage. Redirects are refused; the login is never stored or logged by Limitcast.
- **Optimizer model learning/judging** uses your authenticated Codex CLI and its configured model service. It sends allowlisted check commands, counts and hashed identities; it excludes raw prompts, source text, transcripts and tool output. Calls consume your Codex allowance. [Scope and controls →](docs/optimizer.md#optional-model-learning-and-judging)

Context reductions are estimates against a recorded baseline, not measured causal savings or a lower subscription bill. Forecasts depend on observed usage. [How forecasting and measurement work →](docs/usage.md#how-the-forecast-works)

<details>
<summary><strong>Technical reference and upgrade notes</strong></summary>

<a id="subagent-guard"></a>

**Subagent guard:** [Thresholds, overrides, receipts, and cold-cache behavior](docs/usage.md#subagent-guard).

<a id="how-the-forecast-works"></a>

**How the forecast works:** [Sampling, burn rates, weekly pacing, and account separation](docs/usage.md#how-the-forecast-works).

<a id="measuring-recurring-value"></a>

**Measuring recurring value:** [Baselines, time windows, and what the evidence can establish](docs/usage.md#measuring-recurring-value).

<a id="upgrading-to-0150"></a>

**Upgrading from before 0.15.0:** All features are free. Previously preview-only guards enforce after upgrading. [Behavior changes and opt-out](docs/usage.md#upgrading-to-0150).

</details>

## Build with us

Found a rough edge? [Report a bug](https://github.com/SamStull9007/limitcast/issues/new/choose). Ask questions in [Q&A](https://github.com/SamStull9007/limitcast/discussions/categories/q-a), propose improvements in [Ideas](https://github.com/SamStull9007/limitcast/discussions/categories/ideas), or [try it for a week](docs/community.md#try-it-for-a-week) and share a reviewed check-in. [Contributions are welcome](CONTRIBUTING.md).

```sh
git clone https://github.com/SamStull9007/limitcast.git
cd limitcast
npm test
```

<a id="license"></a>

Created by **Sam Stull** · [MIT License](LICENSE) · [Release history](CHANGELOG.md)
