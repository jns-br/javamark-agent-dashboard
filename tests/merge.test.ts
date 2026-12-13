import { describe, expect, it } from "vitest";
import { mergeLiveEvents } from "@/lib/merge";
import type { SessionEvent } from "@/lib/schema";

const base = { sessionId: "s", source: "claude-code" as const };
const transcript: SessionEvent[] = [
  { ...base, id: "start", kind: "session_start", timestamp: "2026-01-01T00:00:00Z" },
  { ...base, id: "p1", kind: "user_prompt", text: "Fix it", timestamp: "2026-01-01T00:00:01Z" },
  { ...base, id: "t1", kind: "tool_call", toolUseId: "t1", name: "Read", input: {}, timestamp: "2026-01-01T00:00:02Z" },
];
const live = (e: Partial<SessionEvent> & Pick<SessionEvent, "kind" | "id" | "timestamp">) =>
  ({ ...base, origin: "hook", ...e }) as SessionEvent;

describe("mergeLiveEvents", () => {
  it("drops live events the transcript already contains", () => {
    const merged = mergeLiveEvents(transcript, [
      live({ id: "x1", kind: "session_start", timestamp: "2026-01-01T00:00:00Z" }),
      live({ id: "x2", kind: "user_prompt", text: " Fix it ", timestamp: "2026-01-01T00:00:01Z" } as never),
      live({ id: "t1", kind: "tool_call", toolUseId: "t1", name: "Read", input: {}, timestamp: "2026-01-01T00:00:02Z" } as never),
    ]);
    expect(merged).toBe(transcript);
  });

  it("adds new live events in chronological order after session_start", () => {
    const merged = mergeLiveEvents(transcript, [
      live({ id: "t2", kind: "tool_call", toolUseId: "t2", name: "Bash", input: {}, timestamp: "2026-01-01T00:00:03Z" } as never),
      live({ id: "n", kind: "system", subtype: "hook:Notification", timestamp: "2026-01-01T00:00:01.5Z" } as never),
    ]);
    expect(merged.map((e) => e.id)).toEqual(["start", "p1", "n", "t1", "t2"]);
  });
});
