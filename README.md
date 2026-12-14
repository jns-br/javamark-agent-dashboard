# javamark agent dashboard

**Ever wondered what your coding agent is actually doing?** This is a local dashboard
for [Claude Code](https://code.claude.com) sessions: pick a session, see its tokens,
tool calls, failures and changed files, and replay the whole run as an animated flow
graph (Prompt → Agent → Tools / Subagents → Files). Live sessions update while the
agent works.

![Dashboard mid-replay](docs/screenshots/01-hero.png)

Everything stays on your machine: the dashboard reads the transcripts Claude Code
already writes to `~/.claude/projects` and listens on `127.0.0.1` only.

## Quickstart

You need Node.js 22.13 or newer.

**1. Start the dashboard** (first run builds the app, takes about 30 s):

```bash
npx github:mgoericke/javamark-agent-dashboard
```

It opens <http://127.0.0.1:3737>. Your existing Claude Code sessions show up
right away.

**2. Optional: Agent Live via the Claude Code plugin.** Without the plugin the
dashboard still picks up transcript changes (every 1.5 s). With it, tool calls appear
the moment they start. In Claude Code:

```
/plugin marketplace add mgoericke/javamark-agent-dashboard
/plugin install javamark-agent-dashboard@javamark-agent-dashboard
```

The plugin registers hooks that forward each event to the dashboard. It never edits
your `settings.json`, never blocks the agent (1.5 s timeout, always exits 0) and
does nothing when the dashboard isn't running.

## The dashboard is built from named pieces

- **Agent Flow:** an animated graph of the session: prompts, agent turns, tools grouped
  per turn (with call counts and failures), subagents as their own branches, and the
  files they touched.
- **Agent Replay:** play the session back at 1–8×, pause, scrub or step turn by turn
  while the camera follows the activity.
- **Agent Inspector:** click (or focus and press Enter) any node to see what was
  processed there: prompt, replies and thinking, every tool call with input and
  output, colored diffs, a subagent's task and result.
- **Agent Ledger:** a one-sentence summary plus tiles for prompts, tool calls, failed
  calls, fresh vs. cached tokens and duration, tool usage and changed files.
- **Agent Timeline:** every event in order, grouped by turn, filterable (prompts,
  replies, tool calls, file changes, failures), with a jump back into the graph.
- **Agent Live:** the Claude Code plugin streams hook events, so running sessions
  update while the agent works (transcript polling works without it, just slower).
- **Agent Pulse** *(preview, early version)*: particles along the edges and pulsing
  active nodes while a replay runs or in fullscreen; toggle with `W`. A second-screen
  mode is coming next.

The sessions sidebar lists every session with project, date, tokens, tool calls,
duration, failed calls and a LIVE badge; `J` / `K` switch sessions.

## Keyboard

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `←` `→` | Previous / next step |
| `Shift` + `←` `→` | Previous / next turn |
| `1`–`4` | Speed 1× / 2× / 4× / 8× |
| `C` | Camera follows the activity |
| `W` | Agent Pulse on / off |
| `F` | Fullscreen |
| `Esc` | Close details, leave fullscreen |
| `J` `K` | Next / previous session |
| `?` | Legend and shortcuts |

## Options

```bash
npx github:mgoericke/javamark-agent-dashboard --port 4000 --no-open
```

| Option / variable | Default | Meaning |
| --- | --- | --- |
| `--port`, `PORT` | `3737` | Port on 127.0.0.1 |
| `--no-open` | | Don't open the browser |
| `--rebuild` | | Rebuild the app before starting |
| `AGENT_DASHBOARD_HOME` | `~/.javamark-agent-dashboard` | Where live hook events are stored (SQLite) |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | Where Claude Code transcripts are read from |
| `AGENT_DASHBOARD_URL` | `http://127.0.0.1:3737/api/events` | Hook target, if the dashboard runs on another port |

Without the plugin you can register the hook yourself: add
`node /path/to/javamark-agent-dashboard/scripts/hook.mjs` as a `command` hook for
`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`,
`Notification`, `SubagentStop` and `Stop` (see [`hooks/hooks.json`](hooks/hooks.json)).

## Privacy

- Transcripts and hook payloads contain your prompts, tool inputs and outputs
  (file contents, command output). They never leave your machine: the server binds to
  127.0.0.1 and makes no outbound requests. Next.js telemetry is disabled by the CLI.
- Hook events are stored in `~/.javamark-agent-dashboard/events.db`. Delete the folder
  to wipe them.

## How it works

```
Claude Code ──writes──▶ ~/.claude/projects/*/*.jsonl ──parse──┐
     │                                                         ▼
     └─hooks (plugin)─▶ POST /api/events ─▶ SQLite ─▶ merge ─▶ Next.js page ◀─SSE─ /api/stream
```

- [`src/lib/claude/parser.ts`](src/lib/claude/parser.ts) turns Claude Code transcripts
  into a small event schema ([`src/lib/schema.ts`](src/lib/schema.ts)): prompts,
  replies, thinking, tool calls, file changes with diffs, subagents, token usage.
  Format quirks are documented at the top of the file.
- [`src/lib/graph.ts`](src/lib/graph.ts) builds and lays out the flow graph on the
  server; the browser gets nodes, edges and timestamps, not the full events.
- Live hook events are stored with `node:sqlite` (no native build), merged with the
  transcript (deduplicated by tool-use id) and pushed to the page via Server-Sent
  Events.

Built with [Next.js](https://nextjs.org), [React Flow](https://reactflow.dev),
[Motion](https://motion.dev) and [Shiki](https://shiki.style).

### API

| Route | Description |
| --- | --- |
| `GET /api/sessions` | All sessions with summaries, newest first |
| `GET /api/sessions/[id]` | `{ summary, events }` of one session |
| `GET /api/sessions/[id]/nodes/[nodeId]` | What was processed in one graph node |
| `POST /api/events` | Receives Claude Code hook payloads |
| `GET /api/events?sessionId=…&since=<seq>` | Stored live events, incrementally |
| `GET /api/stream` | Server-Sent Events: `live`, `session-updated`, `ping` |
| `GET /api/health` | `{ app, ok }` |

## Development

```bash
npm install
npm run dev        # http://127.0.0.1:3737
npm test
npm run lint
npm run typecheck
```

## License

[MIT](LICENSE)
