/**
 * Live hook events: normalized, persisted in SQLite and broadcast on the bus.
 */
import type { SessionEvent, ToolCallEvent } from "../schema";
import { publish } from "./bus";
import { openLiveDb, type LiveDb } from "./db";
import { hookPayloadToEvent, type HookPayload } from "./hooks";

const g = globalThis as typeof globalThis & { __agentReplayDb?: LiveDb; __agentReplaySeq?: number };
const db = (): LiveDb => (g.__agentReplayDb ??= openLiveDb());

export function ingestHook(payload: HookPayload, now = new Date()): SessionEvent | undefined {
  g.__agentReplaySeq = (g.__agentReplaySeq ?? 0) + 1;
  const ev = hookPayloadToEvent(payload, now.toISOString(), `${now.getTime()}-${g.__agentReplaySeq}`);
  if (!ev) return undefined;

  let stored: SessionEvent = ev;
  // A PostToolUse completes the matching PreToolUse instead of adding a second entry.
  if (ev.kind === "tool_call" && ev.completedAt) {
    const pending = db().find(ev.sessionId, ev.id);
    if (pending?.kind === "tool_call") {
      stored = {
        ...pending,
        output: ev.output,
        isError: ev.isError,
        completedAt: ev.completedAt,
        durationMs: Date.parse(ev.completedAt) - Date.parse(pending.timestamp),
      } satisfies ToolCallEvent;
    }
  }
  const seq = db().upsert(stored);
  publish({ type: "live", seq, event: stored });
  return stored;
}

export function liveEvents(sessionId?: string, sinceSeq?: number) {
  return db().list({ sessionId, sinceSeq });
}

export const liveActivity = () => db().lastActivity();

export function clearLiveEvents() {
  db().clear();
}
