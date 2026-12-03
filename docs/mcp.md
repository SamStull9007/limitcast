# Limitcast MCP server

`limitcast mcp` is a small, read-only [MCP](https://modelcontextprotocol.io) server. It lets an agent check its own usage limits before it spawns subagents or starts a long task, instead of finding out when a window runs out.

It is off by default. Limitcast does not register it for you, and the plugins do not include it: every tool an MCP server lists is added to the starting context of each session, and yours should not pay that unless you want the tools. The two definitions here come to about 250 tokens.

## Add it

Claude Code:

```bash
claude mcp add limitcast -- limitcast mcp
```

Codex:

```bash
codex mcp add limitcast -- limitcast mcp
```

Remove it the same way you added it (`claude mcp remove limitcast`, `codex mcp remove limitcast`). If your tool cannot find `limitcast`, use the full path from `command -v limitcast` or `npx -y limitcast mcp`.

## Tools

Both tools are read-only. They never change settings, start a process or make a network request, and they read the same local logs and recorded readings as `limitcast status` and `limitcast report`.

| Tool | Arguments | Returns |
|---|---|---|
| `limitcast_status` | none | `summary` (the `status --line` text), `advice` (which window binds first and where there is room), `claudeSubagents` (`advisable` and, when not, the guard's reason), and `windows`: per tool and window, `usedPercent`, `burnPercentPerHour`, `status`, `runsOutAt`, `resetsAt`, `today` |
| `limitcast_report` | `days` (1 to 365, default 7) | The same data as `limitcast report --json`: totals and rows per day, tool, project and model, with API-equivalent dollars |

`status` is `OK`, `NEAR` (close to the limit), `AT_RISK` (on pace to hit it before the reset), `HIT` or `RESET`. `claudeSubagents.advisable` is false when the guard would hold a new Claude Code subagent right now, which is when a Claude window is on pace to run out within 30 minutes.

An agent that calls `limitcast_status` before a fan-out can read `claudeSubagents` and `advice`, and run fewer agents or wait. This is advice to the agent. The enforcement stays in the guard hook (`limitcast install --guard`), which holds the spawn whether or not the agent asked.

## Protocol

Newline-delimited JSON-RPC 2.0 over stdin and stdout (protocol versions 2025-06-18, 2025-03-26 and 2024-11-05). Only protocol messages go to stdout. Tool failures come back as a result with `isError: true`.
