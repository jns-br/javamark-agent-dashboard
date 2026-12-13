import { sortEvents } from "./claude/parser";
import type { SessionEvent } from "./schema";

/**
 * Merges live hook events into transcript events. The transcript wins whenever it
 * already knows an event: tool calls match by tool_use id, prompts by text, and a
 * live session_start is dropped once the transcript has one.
 */
export function mergeLiveEvents(transcript: SessionEvent[], live: SessionEvent[]): SessionEvent[] {
  if (!live.length) return transcript;
  const toolIds = new Set<string>();
  const prompts = new Set<string>();
  let hasStart = false;
  for (const e of transcript) {
    if (e.kind === "tool_call") toolIds.add(e.toolUseId);
    else if (e.kind === "user_prompt") prompts.add(e.text.trim());
    else if (e.kind === "session_start") hasStart = true;
  }
  const extra = live.filter((e) => {
    if (e.kind === "tool_call") return !toolIds.has(e.toolUseId);
    if (e.kind === "user_prompt") return !prompts.has(e.text.trim());
    if (e.kind === "session_start") return !hasStart;
    return true;
  });
  if (!extra.length) return transcript;
  const start = transcript[0]?.kind === "session_start" ? transcript[0] : undefined;
  const rest = start ? transcript.slice(1) : transcript;
  const merged = sortEvents([...rest, ...extra]);
  return start ? [start, ...merged] : merged;
}
