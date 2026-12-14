import type { SessionEvent } from "./schema";

/**
 * Just the fields FullText needs, so the client props don't carry a second copy
 * of the event's texts. `omittedBytes` only applies to the side of a tool call
 * whose transcript line was skipped.
 */
export function fullTextRef(e: SessionEvent, field: "input" | "output" | "text" | "prompt") {
  const omitted = e.kind === "tool_call" && e.omittedField === field ? e.omittedBytes : undefined;
  return { id: e.id, agentId: e.agentId, origin: e.origin, truncated: e.truncated, omittedBytes: omitted };
}

/**
 * What the timeline sends to the browser for one text: at most `limit`
 * characters; the rest is fetched on demand ("Show all" / "Load full text").
 */
export function clipText(text: string, limit: number) {
  const capped = text.includes("more characters not loaded)") || text.endsWith("… (truncated)");
  if (text.length <= limit) return { text, hiddenChars: 0, capped };
  return { text: text.slice(0, limit), hiddenChars: text.length - limit, capped };
}
