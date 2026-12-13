/**
 * In-memory store for live hook events. Lives only as long as the server process;
 * the transcripts remain the durable source of truth.
 */
import type { SessionEvent, ToolCallEvent } from "../schema";
import { hookPayloadToEvent, type HookPayload } from "./hooks";

const MAX_EVENTS = 5_000;

interface LiveStore {
  seq: number;
  events: SessionEvent[];
}

const g = globalThis as typeof globalThis & { __agentReplayLive?: LiveStore };
const store: LiveStore = (g.__agentReplayLive ??= { seq: 0, events: [] });

export function ingestHook(payload: HookPayload, now = new Date()): SessionEvent | undefined {
  const ev = hookPayloadToEvent(payload, now.toISOString(), ++store.seq);
  if (!ev) return undefined;

  // A PostToolUse completes the matching PreToolUse instead of adding a second entry.
  if (ev.kind === "tool_call" && ev.completedAt) {
    const pending = store.events.find(
      (e): e is ToolCallEvent =>
        e.kind === "tool_call" && e.sessionId === ev.sessionId && e.toolUseId === ev.toolUseId,
    );
    if (pending) {
      Object.assign(pending, {
        output: ev.output,
        isError: ev.isError,
        completedAt: ev.completedAt,
        durationMs: Date.parse(ev.completedAt) - Date.parse(pending.timestamp),
      });
      return pending;
    }
  }

  store.events.push(ev);
  if (store.events.length > MAX_EVENTS) store.events.splice(0, store.events.length - MAX_EVENTS);
  return ev;
}

export function liveEvents(sessionId?: string, since?: string): SessionEvent[] {
  return store.events.filter(
    (e) =>
      (!sessionId || e.sessionId === sessionId) &&
      (!since || e.timestamp > since || (e.kind === "tool_call" && (e.completedAt ?? "") > since)),
  );
}

export function clearLiveEvents() {
  store.events.length = 0;
  store.seq = 0;
}
