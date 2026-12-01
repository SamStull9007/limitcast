# Limitcast

Limitcast forecasts usage limits for **Claude Code, Codex, and Grok**. See how much allowance you have left and whether it will last until your next reset.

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

The plugin adds commands like `/limitcast:status` and `/limitcast:trim`. Run `limitcast install` for the status-line recorder.

**Windows**

Use PowerShell, Command Prompt, or Git Bash. If PowerShell blocks `npm.ps1`, use `npm.cmd`. Git Bash launches the hooks and WSL is optional. See the [Windows setup and troubleshooting notes](docs/usage.md#install).

</details>

<a id="forecast-guard-and-trim"></a>

## See it in action

![Example Limitcast status output. Claude’s five-hour window is 71% used and is projected to run out at 16:40, twenty minutes before its reset.](docs/assets/forecast-preview.png)

In this example, Claude Code is on pace to reach its five-hour limit **20 minutes before it resets**. You could finish the current work, wait to start a parallel job, or use a provider with room left. Once your own readings are available, run `limitcast status` to see the forecast.

[Watch the terminal demo](https://limitcast.dev/#demo-title) · [See the illustrated tour](docs/tour.md) · [Visit limitcast.dev](https://limitcast.dev/)

<a id="pick-your-next-move"></a>
<a id="commands"></a>
<a id="find-the-context-you-carry-into-every-session"></a>

## Commands for everyday use

| To do this | Run |
| --- | --- |
| Check usage, estimated runout, and reset times | `limitcast status` |
| See where your new tokens went | `limitcast report --why` |
| Protect the end of a usage window | `limitcast install --guard` |
| Inspect unused skills and MCP servers | `limitcast trim` |
| Review recent usage and guard decisions | `limitcast results` |

The [optional guard](docs/usage.md#subagent-guard) can hold new subagents when a limit is approaching. Agents already running continue. Restart your coding tool after enabling it and approve the new hook in Codex if prompted.

`limitcast trim` previews changes. Use `limitcast trim keep <name>` to protect items you need, `limitcast trim --apply` to make changes, and `limitcast trim --undo` to reverse them. See the [command reference](docs/usage.md#commands) for provider flags and options.

<a id="three-tools-one-place-to-understand-usage"></a>
<a id="subagent-guard"></a>
<a id="how-the-forecast-works"></a>
<a id="measuring-recurring-value"></a>
<a id="upgrading-to-0150"></a>

## Documentation

- **Check your provider’s reset times** in the [Claude Code usage limits guide](https://limitcast.dev/blog/claude-code-usage-limits/) or the [Codex usage limits guide](https://limitcast.dev/blog/codex-usage-limits/).
- **Understand forecasts and reports** with the [forecast method](docs/usage.md#how-the-forecast-works) and [measurement guide](docs/usage.md#measuring-recurring-value).
- **Explore advanced controls** in the [optimizer guide](docs/optimizer.md), or see the [upgrade notes](docs/usage.md#upgrading-to-0150) for versions before 0.15.0.
- **Check or remove the integration** with `limitcast doctor` or `limitcast uninstall`. Uninstall restores the previous setup.

<a id="free-and-open-source"></a>
<a id="your-data-stays-yours"></a>

## Privacy and license

Limitcast reads available usage and session data on your machine. All features are free under the [MIT License](LICENSE).

Three optional features make network requests and are off by default. Phone and webhook alerts send notification text to your chosen service. Grok weekly usage sends your existing Grok login only to grok.com to retrieve readings. Optimizer model calls use your authenticated Codex CLI and send allowlisted check commands, counts, and hashed identities. See the [privacy FAQ](https://limitcast.dev/#faq) and [optimizer data controls](docs/optimizer.md#optional-model-learning-and-judging).

<a id="build-with-us"></a>
<a id="license"></a>

## Community

[Ask a question](https://github.com/SamStull9007/limitcast/discussions) · [Report an issue](https://github.com/SamStull9007/limitcast/issues/new/choose) · [Contribute](CONTRIBUTING.md) · [Get release emails](docs/community.md#get-release-emails)

Created by **Sam Stull**. [Changelog](CHANGELOG.md) · [Build status](https://github.com/SamStull9007/limitcast/actions/workflows/ci.yml)
