import { beforeEach, describe, expect, it } from "vitest";
import { clearLiveEvents, ingestHook, liveEvents } from "@/lib/live/store";

describe("live hook events", () => {
  beforeEach(() => clearLiveEvents());

  it("rejects payloads without session id or event name", () => {
    expect(ingestHook({ hook_event_name: "Stop" })).toBeUndefined();
    expect(ingestHook({ session_id: "s" })).toBeUndefined();
  });

  it("merges PostToolUse into the matching PreToolUse", () => {
    const base = { session_id: "s1", tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "ls" } };
    ingestHook({ ...base, hook_event_name: "PreToolUse" }, new Date("2026-01-01T00:00:00Z"));
    ingestHook(
      { ...base, hook_event_name: "PostToolUse", tool_response: { stdout: "a" } },
      new Date("2026-01-01T00:00:02Z"),
    );
    const events = liveEvents("s1");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "tool_call", name: "Bash", durationMs: 2000, isError: false });
  });

  it("maps prompts and other hooks, and filters by session", () => {
    ingestHook({ session_id: "a", hook_event_name: "UserPromptSubmit", prompt: "hi" });
    ingestHook({ session_id: "b", hook_event_name: "Notification", message: "waiting" });
    expect(liveEvents("a")).toEqual([expect.objectContaining({ kind: "user_prompt", text: "hi" })]);
    expect(liveEvents("b")).toEqual([
      expect.objectContaining({ kind: "system", subtype: "hook:Notification", text: "waiting" }),
    ]);
    expect(liveEvents()).toHaveLength(2);
  });
});
