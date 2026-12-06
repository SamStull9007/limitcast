# Local effect dashboard: design

Date: 2026-12-06. Status: approved the same day. Audience: one machine, one person, nothing uploaded. The implementation plan is `docs/superpowers/plans/2026-12-06-savings-dashboard.md`. Code waits on that plan.

## Intent and why

People need a clear view of what Limitcast has measured on their own computer, in the shape of an overview rather than a long text report. The model is a local app that reads session files and never asks for an account. Limitcast already has the readings. It does not yet have the overview.

The page must stay honest. The only token figure Limitcast estimates is Claude starting context that was not re-sent. Holds, warnings, and model changes are counts. A headline that adds those into "tokens saved" would overclaim.

## Goals

1. `limitcast results --html` opens one self-contained file, still written under the state directory (or `--out`), still opened from disk.
2. The top of that page is an overview of this machine: context not re-sent, the controllable starting context, forecast lead time, protection counts, and recorded use by tool.
3. Every number is visibly marked Estimated, Measured, or Counted only, on the number itself.
4. The current Markdown report stays underneath as the evidence.
5. Zero dependencies. No network request. No script tag. Charts are inline SVG generated in Node.

## Non-goals

- A total across users, an upload, an opt-in ping, a postinstall hook, a fingerprint, or an email capture. `limitcast results --share` stays a line of text the person may post themselves.
- A menu-bar app, a native app, or a new package.
- A second command. The README already calls `results --html` the dashboard.
- Codex or Grok context-token savings. Those sources do not have this measurement.
- A new `value.json` field. Daily bars come from the call timestamps already stored.
- Running `report --why` inside this command. That scan stays a separate command. The overview points at it.
- npm or Homebrew publish. That waits for a later, separate request.

## Anti-goals (failure even if the page renders)

- One summed "tokens saved" figure, or any stat whose name is "saved".
- A hold, a warning, a cold-cache notice, or a model change presented as tokens or as a prevented interruption.
- The estimate presented as proof that Limitcast caused the drop. Project and manual configuration changes move the same baseline.
- A project path, prompt, session id, or account name added to the overview. The detail section may keep what the reports already print, because that file never leaves the machine.
- Client JavaScript, a remote font, an image URL, or any other network use.

## What is true today

- `src/html.mjs` turns the report Markdown into one page. Comment at the top: no scripts, no network. `bin/limitcast.mjs` writes it on `--html` from insights, `results`, the current windows, and the burn report.
- `src/value.mjs` keeps `value.json` past the eight days of raw readings. `valueTotals` multiplies each session's main-thread calls by `savedPerTurn` (characters / 4 versus the first recorded Claude start). `valuePeriod` places those calls in a time range. Sessions whose records have no `calls` array are counted as legacy and left out of the period.
- `src/insights.mjs` already separates recorded consumption from the context estimate, compares the previous equal period when both are complete, and says holds and warnings are not measured saved tokens.
- `src/report.mjs` is the burn report: tokens and API-equivalent dollars by tool, day, project, and model. Dollars are list price, not the subscription bill.
- Tests set `XDG_CONFIG_HOME` and `LIMITCAST_STATE`. `test/act.test.mjs` checks that `--html --no-open` writes a file. `mdToHtml` has a small unit check there. There is no overview yet.

## Approaches

- **A. Overview on top of `results --html` (chosen, pending approval).** One command, one file. New overview from data the command already loads. Existing report underneath. Inline SVG, no script.
- **B. A new `limitcast dashboard` command beside the prose page.** Clearer name, two pages that will drift.
- **C. A richer terminal view of `results`.** Cheap, and not the overview that was asked for.
- **D. A menu-bar or native app.** A new toolchain and a new release channel. Not the first version.

## The page

Title: "What Limitcast measured". Generated time and the existing footer ("from data on this computer"). No efficiency score and no projected monthly spend. Those are usage-dashboard ideas, and the burn report below already shows recorded use.

Five cards, in this order:

1. **Context not re-sent.** Estimated. All-time total from `valueTotals`, plus the current period and the previous equal period from `periodInsights` when that comparison exists. A caption states the characters/4 method, that most of it would have been cached input, how many sessions started smaller, and that this is not a causal measurement. When calibration exists, show the existing "share of a 5-hour window" figure with the existing explanation that cached context is cheap.
2. **Starting context you control.** Measured. First recorded size and latest size, in tokens (characters / 4), and the delta. Caption: this series can rise while card 1 stays positive.
3. **Forecast before the limit.** Measured. How many watched limits had a warning, out of how many were watched, and the average lead in minutes. Caption: replayed from recorded readings, not proof a notification was delivered. Limits reached before watching started stay out, as they do today.
4. **What the guard did.** Counted only. The protection table already built in `periodInsights`: forecast holds, subagent-budget holds, daily-share holds, tight-window model changes, per-type model choices, cold-cache holds. Applied and historical preview, side by side. One sentence, visible without scrolling inside the card: holds and warnings are not measured saved tokens or proven prevented interruptions.
5. **Recorded use.** Measured usage, not an effect of Limitcast. Claude, Codex, and Grok: new input plus cache writes, cached reads, output, active days. The existing sentence that this is consumption. A line pointing at `limitcast report --why` for where new Claude tokens went.

Under the cards, a 12-week daily strip (84 local days, ending today):

- Bar height is estimated context tokens not re-sent that day (`valuePeriod` on each day).
- A second, thinner mark is the count of applied protection events that day.
- Days with no calls are empty, not zero-filled in a way that looks like a measurement.
- Caption includes the legacy-session count when it is not zero: those records have no per-call timestamps, so they are left out of the strip and still included in the all-time total.

The existing Markdown report follows, unchanged in content: insights, results, current windows, burn report.

Layout uses the colors and type already in `htmlPage`. Cards stack in one column on a narrow window and sit in a wrapping row on a wide window. Numbers are tabular. The strip has a text alternative: a table of the same 84 days, visually hidden or shown under the chart, so the figure is not the only copy of the data.

## Data and labels

| Card | Mark | Source | Unit |
|---|---|---|---|
| Context not re-sent | Estimated | `valueTotals`, `valuePeriod`, `periodInsights` | tokens, plus window share when calibrated |
| Controllable start | Measured | the same first/latest character counts `results` already prints | tokens |
| Forecast lead | Measured | `valueTotals` hits and leads | counts and minutes |
| Guard actions | Counted only | `periodInsights.actions` for the page's period (the same window as `results`, default 7 days unless `--days` is set) | counts |
| Recorded use | Measured | `periodInsights.providers` | tokens |

The all-time context total and the 12-week strip can disagree when legacy sessions contribute only to the total. The caption says so. No other reconciliation is invented.

`src/dashboard.mjs` builds a plain data object and the overview HTML. `html.mjs` keeps Markdown rendering and accepts the overview fragment in front of the report. The CLI passes objects it has already computed. The dashboard module does not read transcripts or the state directory itself, so tests can call it with fixtures.

## Empty states

- No readings yet: the page says to install the status line and run `limitcast doctor`. Cards that need readings are omitted.
- No starting-context baseline: cards 1 and 2 say to run `limitcast trim` once. The other cards still render.
- No limit reached: card 3 says so.
- No guard events: card 4 shows zeros and the counted-only sentence.
- Previous period not yet complete: card 1 omits the comparison and says it is unavailable. It does not show zero.

## Privacy

The overview uses totals only. Generating the page does not open a socket. The file stays where `--out` or the state directory puts it. `--share` is unchanged and is not embedded as an upload button.

## Tests

- Unit: a fixture value record and a fixture insight object render the five labels, the causal-measurement caveat, the counted-only sentence, and the legacy-session caption when legacy count is non-zero.
- Unit: the overview HTML contains no `script`, no `http://`, no `https://` except the existing limitcast.dev footer when the full page is assembled, and no stat named "tokens saved".
- Unit: a legacy-only record produces an all-time total and an empty strip caption, not a strip of invented daily zeros.
- Command: the existing `--html --no-open` test still expects a written file, and the file contains the overview title.
- Tests set `XDG_CONFIG_HOME` and `LIMITCAST_STATE` and never read the real `~/.claude`.
- Gates stay the ones in `CONSTRAINTS.md`: `node --test`, coverage floors 95/82/91 on the Node 24/macOS cell, `biome ci` at the pinned version, and `scripts/package-smoke.mjs` when the change is otherwise ready.

## Build constraints (when this is approved)

- Implement in a scratch worktree. The live checkout is what installed hooks run.
- Commit only the files this change touches. Author identity stays the repository's existing public one.
- Do not publish.

## Approval

Approved 2026-12-06. The next artifact is the implementation plan. Code follows that plan, in a scratch worktree.
