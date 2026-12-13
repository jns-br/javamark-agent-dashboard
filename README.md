# agent-replay

Lokales Dashboard, das sichtbar macht, was ein Coding Agent tut: Session auswählen,
Session-Infos (Tokens, Tool-Usage, Dauer, Modell) ansehen und die Session als Replay
abspielen. Quelle ist zunächst Claude Code, OpenCode folgt.

**Stand:** Dashboard mit Session-Auswahl, Kennzahlen und Timeline; animierter
Flow-Graph mit Replay; Diff-Ansicht für Datei-Änderungen; Live-Updates per SSE
(Transcript-Änderungen und Hook-Events), Hook-Events persistiert in SQLite.

## Oberfläche

- **Sidebar:** alle Sessions mit Titel, Projekt, Datum, Tokens, Tool-Calls, Dauer und
  LIVE-Badge für aktive Sessions.
- **Flow-Graph** ([React Flow](https://reactflow.dev) + [Motion](https://motion.dev)):
  Prompt → Agent → Tools (pro Turn nach Tool gruppiert, mit Zähler) → Dateien;
  Subagents als eigene Äste mit ihren Tools. **Replay**: Play/Pause, Slider,
  Geschwindigkeit 1–8×; Knoten erscheinen animiert, der gerade aktive leuchtet, die
  Kamera folgt der Aktivität (abschaltbar mit „folgen“).
  **Vollbild** per Button oben rechts oder Taste `F` (Fullscreen-API, sonst
  Overlay; `Esc` beendet). **Klick auf einen Knoten** öffnet rechts ein Detail-Panel
  (lazy über `/api/sessions/[id]/nodes/[nodeId]`): Prompt-Text, Antworten/Denkschritte
  und Tokens des Agent-Turns, alle Calls eines Tool-Knotens mit Input/Output/Dauer,
  Diffs eines Datei-Knotens, Auftrag und Ergebnis eines Subagents; „in Timeline ↗“
  springt zur Stelle in der Timeline.
- **Kennzahlen:** Tokens nach Art und Modell, Tool-Usage-Balken (Anzahl, Fehler,
  Gesamtdauer), Dauer/aktive Zeit, Kosten (falls im Transcript), geänderte Dateien.
- **Timeline:** alle Events chronologisch; Tool-Calls mit Input/Output aufklappbar,
  Datei-Änderungen mit syntax-hervorgehobenem Diff ([Shiki](https://shiki.style)).

Den Graph baut [`src/lib/graph.ts`](src/lib/graph.ts) serverseitig samt Layout und
Zeitstempeln; der Client bekommt nur Knoten/Kanten, nicht die kompletten Events.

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
| `GET /api/events?sessionId=…&since=<seq>` | Persistierte Live-Events (SQLite), inkrementell ab Sequenznummer |
| `GET /api/stream?sessionId=…` | Server-Sent Events: `live` (neues/aktualisiertes Hook-Event), `session-updated` (Transcript-Datei geändert), `ping` |

`/api/sessions/[id]` liefert die Transcript-Events zusammengeführt mit den Live-Events
(Duplikate werden über Tool-Use-ID bzw. Prompt-Text erkannt). Eine Session gilt als
**live**, wenn ihr Transcript oder ein Hook-Event in den letzten 2 Minuten aktiv war.

## Live-Updates und Persistenz

- Das Dashboard hält eine SSE-Verbindung zu `/api/stream` und lädt die Ansicht neu,
  sobald sich ein Transcript ändert oder ein Hook-Event ankommt. Das funktioniert auch
  **ohne** Hook, weil der Server die Transcript-Dateien beobachtet (Polling alle 1,5 s,
  nur solange ein Client verbunden ist). Der Hook macht es schneller und liefert
  laufende Tool-Calls, bevor sie im Transcript stehen.
- Hook-Events landen in SQLite (`node:sqlite`, kein natives Build nötig) unter
  `data/agent-replay.db` (per `AGENT_REPLAY_DB` änderbar, `data/` ist gitignored).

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
