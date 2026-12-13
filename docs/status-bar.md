# Keep the forecast in view

`limitcast panel` opens a compact summary under the menu-bar L. Open dashboard expands that window to the full page. Click L again to hide it, or click outside the compact summary. The expanded page stays up until you close it or press Escape. It reads the same files as `results --html` and makes no network request. A refresh that does not finish leaves the last page on screen. A page that will not open says so. The sidebar stays on screen and switches Overview, Limits, Context, Forecast, Guard, New tokens, and the full report. Limits leads with Claude's 5-hour window, the Claude extra spending cap, and the weekly window for Claude, Codex and Grok: percent used, percent left, reset and pace. A window or extra-usage reading that is missing says so. Used figures and the estimated context not re-sent are labeled apart.

`limitcast status` is a snapshot. These ways keep the one-line forecast on screen, without anything leaving your machine.

| You want | Run |
|---|---|
| A live table in a spare terminal pane | `limitcast status --watch` (redraws every 10 seconds; `--interval 30` to slow it) |
| One short line for a bar or prompt | `limitcast status --line` |
| The full table once | `limitcast status` |

`--line` prints one line, for example `5h 42% · 7d 18%`. A window on pace to run out adds `⚠ out Thu 14:00`, a window near its limit adds `⚠ near limit`, and one that has hit it adds `⛔ limit hit`. When more than one tool has readings, each window names its tool: `claude 5h 8% · codex 7d 1% · grok 5h 22%`. With no readings yet it prints `waiting for data`.

`--line` reads your local logs and the readings limitcast recorded. It makes no network request, so it is safe to run on a timer. A run takes from a fraction of a second to about a second on a large history, so refresh every 30 seconds or more, not on every keystroke.

Readings come from your tools, so the line only moves while you use them: Claude Code updates it on every status-line refresh, and Codex and Grok from their session logs.

## tmux

```tmux
# ~/.tmux.conf
set -g status-interval 30
set -g status-right '#(limitcast status --line) | %H:%M'
```

tmux runs commands with a short `PATH`. If the bar shows nothing, use the full path from `command -v limitcast`.

## zsh prompt

This refreshes the line at most once a minute, when the prompt is drawn. That one prompt waits for the command; the others do not.

```zsh
# ~/.zshrc
zmodload zsh/datetime
_limitcast_refresh() {
  (( EPOCHSECONDS - ${_lc_at:-0} < 60 )) && return
  _lc_at=$EPOCHSECONDS
  _lc_line=$(limitcast status --line 2>/dev/null)
  _lc_line=${_lc_line//\%/%%}   # a literal % must be doubled in a prompt
}
setopt prompt_subst
precmd_functions+=(_limitcast_refresh)
RPROMPT='${_lc_line}'
```

## Raycast

Save this as a Raycast script command (Raycast, Extensions, Script Commands, add the folder that holds it). It shows in Raycast's root search and refreshes every five minutes:

```bash
#!/bin/bash

# @raycast.schemaVersion 1
# @raycast.title Limitcast
# @raycast.mode inline
# @raycast.refreshTime 5m
# @raycast.icon ⏱

export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
limitcast status --line
```

## SwiftBar or xbar

```bash
#!/bin/bash
# limitcast.30s.sh   (the 30s in the name is the refresh interval)
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
limitcast status --line
echo "---"
limitcast status | sed 's/^/| font=Menlo /'
```

These are plain commands in your own shell and launchers. Limitcast does not install or change any of them.
