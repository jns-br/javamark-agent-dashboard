# agent-replay

Lokales Dashboard, das sichtbar macht, was ein Coding Agent tut: Session auswählen,
Session-Infos (Tokens, Tool-Usage, Dauer, Modell) ansehen und die Session als Replay
abspielen. Quelle ist zunächst Claude Code, OpenCode folgt.

**Stand: Schritt 1** – Event-Schema, Transcript-Parser, API und Hook für Live-Events.
Eine Oberfläche gibt es noch nicht.

## Start

```bash
npm install
npm run dev        # http://127.0.0.1:3000 (bindet bewusst nur an localhost)
npm test           # Vitest
npm run lint
npm run typecheck
```

Die Transcripts werden aus `~/.claude/projects/*/*.jsonl` gelesen. Mit
`CLAUDE_PROJECTS_DIR=/anderer/pfad` lässt sich ein anderes Verzeichnis angeben.

## API

| Route | Beschreibung |
| --- | --- |
| `GET /api/sessions` | Alle Sessions mit Zusammenfassung (Titel, Projekt, Start/Ende, Dauer, Modelle, Token-Summen, Tool-Statistik, geänderte Dateien), neueste zuerst |
| `GET /api/sessions/[id]` | `{ summary, events }` – alle Events einer Session chronologisch |
| `POST /api/events` | Nimmt Claude-Code-Hook-Payloads entgegen (siehe unten) |
| `GET /api/events?sessionId=…&since=<ISO>` | Live-Events aus dem Speicher (gehen beim Neustart verloren) |

## Event-Schema

Definiert in [`src/lib/schema.ts`](src/lib/schema.ts). Jede Quelle wird in diese
Event-Typen übersetzt:

- `session_start` – cwd, Git-Branch, Agent-Version
- `user_prompt` – was der User eingegeben hat
- `assistant_message` / `thinking` – Antworttext bzw. Denkschritte
- `tool_call` – Name, Input, Output, Fehlerstatus, Dauer (Request → Result)
- `file_change` – Pfad, Operation (`create`/`edit`/`write`), +/- Zeilen
- `subagent` – gestarteter Subagent (Typ, Beschreibung, Prompt); Events *innerhalb*
  eines Subagents tragen dessen `agentId`
- `token_usage` – Input/Output/Cache-Read/Cache-Creation/Thinking-Tokens pro API-Nachricht
- `system` – z. B. Turn-Dauer, API-Fehler, Hook-Ereignisse

Der Parser liegt in [`src/lib/claude/parser.ts`](src/lib/claude/parser.ts); die
Formatbesonderheiten stehen oben in der Datei.

## Live-Events per Hook

[`scripts/hook.ts`](scripts/hook.ts) liest den Hook-Payload von stdin und schickt ihn
per POST an `/api/events`. Es läuft direkt mit Node ≥ 23.6 (ohne Build), hat ein
Timeout von 1,5 s und beendet sich immer mit Exit-Code 0 – ein nicht laufendes
Dashboard bremst oder blockiert Claude Code also nicht.

Zum Aktivieren in `~/.claude/settings.json` (oder projektbezogen in
`.claude/settings.json`) unter `hooks` eintragen und `/ABSOLUTER/PFAD` ersetzen.
Bereits vorhandene Hooks bleiben erhalten; die Einträge werden nur ergänzt:

```json
{
  "hooks": {
    "SessionStart":     [{ "hooks": [{ "type": "command", "command": "node /ABSOLUTER/PFAD/agent-replay/scripts/hook.ts" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node /ABSOLUTER/PFAD/agent-replay/scripts/hook.ts" }] }],
    "PreToolUse":       [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node /ABSOLUTER/PFAD/agent-replay/scripts/hook.ts" }] }],
    "PostToolUse":      [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node /ABSOLUTER/PFAD/agent-replay/scripts/hook.ts" }] }],
    "Notification":     [{ "hooks": [{ "type": "command", "command": "node /ABSOLUTER/PFAD/agent-replay/scripts/hook.ts" }] }],
    "SubagentStop":     [{ "hooks": [{ "type": "command", "command": "node /ABSOLUTER/PFAD/agent-replay/scripts/hook.ts" }] }],
    "Stop":             [{ "hooks": [{ "type": "command", "command": "node /ABSOLUTER/PFAD/agent-replay/scripts/hook.ts" }] }]
  }
}
```

Läuft das Dashboard auf einem anderen Port, `AGENT_REPLAY_URL` setzen, z. B.
`"command": "AGENT_REPLAY_URL=http://127.0.0.1:4000/api/events node …/scripts/hook.ts"`.

Testen ohne Claude Code:

```bash
echo '{"hook_event_name":"UserPromptSubmit","session_id":"demo","prompt":"hallo"}' | node scripts/hook.ts
curl 'http://127.0.0.1:3000/api/events?sessionId=demo'
```

> Hinweis: Hook-Payloads enthalten Tool-Inputs und -Outputs (also ggf. Dateiinhalte
> und Befehlsausgaben). Sie bleiben im Speicher des lokalen Servers, der nur an
> 127.0.0.1 gebunden ist.
