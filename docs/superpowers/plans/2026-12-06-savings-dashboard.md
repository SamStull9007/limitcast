# Local effect dashboard: plan

Date: 2026-12-06. Status: approved the same day and implemented on branch `savings-dashboard`. Design: `docs/superpowers/specs/2026-12-06-savings-dashboard-design.md`.

The live checkout is what the installed hooks run. Do not merge onto that checkout, push, or publish from this plan.

## Outcome

`limitcast results --html` writes the same single file it writes today. The top is an overview titled "What Limitcast measured". The current Markdown report stays under it. Charts are inline SVG. The file has no script and makes no network request.

## Files

| File | Change |
|---|---|
| `src/dashboard.mjs` | New. Pure functions: model in, HTML fragment out. No disk, no transcripts. |
| `src/html.mjs` | `htmlPage` takes an optional `overview` string and inserts it before the Markdown. Add card and strip CSS. Escape path stays as it is. |
| `bin/limitcast.mjs` | Only the `results --html` branch. Pass data it already has, plus 84 days of blocks for the strip. |
| `test/dashboard.test.mjs` | New unit tests. |
| `test/act.test.mjs` | The existing `--html --no-open` test also reads the written file and expects the overview title. |
| `README.md` | One sentence under Capacity report: the page opens with the measured overview, then the report. |
| `docs/usage.md` | The `results --html` row names the overview. |
| `CHANGELOG.md` | An `## Unreleased` section with one bullet. Not added to 0.21.1. |

`package.json` `"files"` stays `bin`, `src`, `CHANGELOG.md`. These docs are not in the npm tarball. No dependency is added.

## Data flow

```mermaid
flowchart LR
  value[value.json totals and periods]
  insight[periodInsights for the results window]
  blocks[guard blocks for 84 local days]
  value --> model[overviewModel]
  insight --> model
  blocks --> model
  model --> fragment[overviewHtml]
  report[existing Markdown report]
  fragment --> page[htmlPage]
  report --> page
```

`overviewModel` and `overviewHtml` do not call `loadValue`, `loadBlocks`, or `readUsage`. The CLI does.

## Task 1: Model

In `src/dashboard.mjs`, export `overviewModel` and `overviewHtml`.

Inputs to `overviewModel`:

- `now` epoch ms
- `days` the results window (`--days`, default 7)
- `value` the value record
- `totals` from `valueTotals(value)`
- `start` `{first, last}` character counts, or null
- `insight` the object `periodInsights` already returns for `[since, now)`
- `stripBlocks` blocks with `t >=` the first strip day, already passed through `loadBlocks`
- `hasReadings` true when `totals.since` is set or the results command loaded any sample

Local days use the calendar, not `n * 86400000`:

- day start: `new Date(y, m, d).getTime()`
- next day: `new Date(y, m, d + 1).getTime()`

The strip is 84 local days ending today. Each full day is `[start, next start)`. Today is `[today start, now)`.

For each day call `valuePeriod(value, start, end)`. That is the estimated not-re-sent figure. Do not add a second formula.

Legacy count is one number: sessions in `value.sessions` whose `calls` field is not an array. Do not sum `valuePeriod(...).legacy` across days. A legacy session would be counted on every day that ends after it started.

Strip event count for a day: applied blocks only (`shadow` is false) whose `t` is in the day and whose kind is one of `hold` (missing kind), `budget`, `today`, `switch`, `default`, `cold`. `loadBlocks` already de-duplicates. Historical preview stays off the strip. Card 4 still shows applied and preview for the results window, from `insight.actions`.

Card windows, matching the design table:

- Context not re-sent, all-time: `totals`
- Context not re-sent, this period and the previous one: `insight.context` and `insight.previousContext`
- Controllable start: `start`, characters / 4, same rounding as `valueSection`
- Forecast: `totals.hits`, `totals.watched`, `totals.leads` (since watching began)
- Guard table: `insight.actions` for the results window
- Recorded use: `insight.providers`

`windowPct` on the all-time card only when `totals.windowPct` is already a number.

## Task 2: HTML fragment

`overviewHtml` returns a string. Every interpolated value goes through the same escaping `html.mjs` uses for text (`&`, `<`, `>`, `"`).

When `hasReadings` is false, return one paragraph: install the status line and run `limitcast doctor`. No cards and no strip.

Otherwise a heading "What Limitcast measured" and five cards. Each card has a visible mark on the number:

| Card | Mark |
|---|---|
| Context not re-sent | Estimated |
| Starting context you control | Measured |
| Forecast before the limit | Measured |
| What the guard did | Counted only |
| Recorded use | Measured |

Copy the caveat sentences from the design onto the card, not into a footer only:

- Characters / 4, most of it would have been cached input, how many sessions started smaller, and that this is not a causal measurement.
- The controllable start can rise while the estimate stays positive.
- Forecast figures are replayed from recorded readings, not proof a notification was delivered.
- Holds and warnings are not measured saved tokens or proven prevented interruptions.
- Recorded use is consumption. Point at `limitcast report --why` for where new Claude tokens went.

Empty card states:

- No baseline (`start` is null): cards 1 and 2 say to run `limitcast trim` once. Cards 3–5 still render.
- `insight.previousContext === null`: omit the comparison and say it is unavailable. Do not print zero.
- No watched limit in `totals`: card 3 says no limit has been reached.
- No guard events: card 4 shows zeros and the counted-only sentence.

The strip:

- Inline SVG. Bar height is that day's estimated tokens. A thinner mark is the applied-event count.
- A day with 0 tokens and 0 events is a gap. No zero-height bar.
- A day with events and 0 tokens shows the mark only.
- Visually hidden table of the same 84 days (date, estimated tokens, applied events) so the SVG is not the only copy.
- When the legacy count is greater than zero, the caption says those records have no per-call timestamps, so they are left out of the strip and included in the all-time total.
- A legacy-only value record still shows the all-time total. The strip is empty gaps plus that caption, not 84 zero bars.

The fragment contains no `script`, no `http://`, and no `https://`. The existing footer URL stays in `htmlPage`.

The fragment must not contain the stat name "tokens saved" or the phrase "you saved". The words "not a causal measurement" are required on card 1 when the estimate is shown.

## Task 3: Page shell

`htmlPage(md, { title, generated, overview })`. When `overview` is a non-empty string, insert it before `mdToHtml(md)`.

Add CSS next to the existing rules, using the same variables:

- Cards wrap in a row and stack below about 700px.
- Marks are uppercase, the existing muted color.
- Numbers use tabular figures.
- The strip scrolls horizontally inside the page if 84 bars need it.
- The day table uses a clip class (position absolute, 1px, overflow hidden) and stays in the document.

When an overview is present, `main` max-width is 960px. Without one, it stays 860px.

The CLI passes `title: 'What Limitcast measured'`.

## Task 4: CLI branch

In the `results --html` branch only, after `insight` exists:

- `stripStart` = local start of the day 83 days before today.
- `stripBlocks = loadBlocks(stripStart)`. The `blocks` value already loaded for the results window stays the one passed to `resultsReport` and `periodInsights`.
- Build the fragment and pass it to `htmlPage`.
- Do not change `--share`, the text `results` path, or `refreshValue`.

`loadBlocks` is already imported via `results.mjs` in this file. Confirm the import before adding a second one.

## Task 5: Tests

`test/dashboard.test.mjs` calls the functions with fixtures. It sets nothing under the real home. No `~/.claude` read.

Cases:

1. Five marks, the causal-measurement sentence, the counted-only sentence, and the legacy caption when one session has no `calls` array.
2. Fragment has no `script`, no `http`, and no "tokens saved".
3. A value record whose only session is legacy: all-time total is that session's `turns * savedPerTurn`, and the strip SVG has no bar rects.
4. `previousContext: null` does not render a previous-period zero.
5. `hasReadings: false` is the doctor paragraph only.
6. A day with one call renders one bar; a neighboring empty day does not.

`test/act.test.mjs`: after `--html --no-open`, the written file matches `/What Limitcast measured/` and does not match `/tokens saved/`. The existing `Wrote` assertion stays. The test already sets `LIMITCAST_STATE`.

Run, from the worktree, with the repo's Node:

- `node --test test/dashboard.test.mjs test/act.test.mjs`
- then the full `node --test`
- `biome ci` at the version pinned in the repo (2.6.3)
- coverage floors in `CONSTRAINTS.md` (95 lines, 82 branches, 91 functions) on Node 24 when that cell is the one this machine is using

If a floor fails because new lines are untested, add the missing case. Do not lower a floor.

## Task 6: Docs

- `README.md` Capacity report sentence: `results --html` opens a local page whose top is what Limitcast measured, followed by the report. Nothing is uploaded.
- `docs/usage.md` row for `results --html`: overview, then results, current windows, and the burn report.
- `CHANGELOG.md` top:

```markdown
## Unreleased

- `limitcast results --html` opens with a local overview of context not re-sent, forecast lead time, and protection counts. Each figure is marked estimated, measured, or counted only. The page is still one file on this computer, with no network request.
```

No version bump. No `npm publish`.

## Task 7: Land it

1. From `~/Projects/limitcast`, create a worktree branch `savings-dashboard` with worktrunk. Move this plan and the approved spec into that worktree if they are still untracked on the live checkout (they are not on HEAD).
2. Implement tasks 1–6 there.
3. Commit only the files in the table above, plus the spec status line. Author: `Sam Stull <support@limitcast.dev>`.
4. Stop. Do not merge into the live checkout, do not push, and do not publish. Those wait for a separate yes.

## Out of this plan

- Menu-bar or native app.
- A `limitcast dashboard` command.
- Changes to `value.json`.
- Running `report --why` while building the page.
- Any upload, ping, or account.
