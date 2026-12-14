import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findInFile, isValidRequest, targetFor } from "@/lib/claude/fulltext";

const big = "B".repeat(100_000);
const lines = [
  { type: "user", uuid: "u1", sessionId: "s1", timestamp: "2026-01-01T10:00:00Z", message: { role: "user", content: `please <system-reminder>x</system-reminder>${big}` } },
  { type: "assistant", uuid: "a1", sessionId: "s1", timestamp: "2026-01-01T10:00:01Z", message: { id: "m1", content: [{ type: "text", text: "reply " + big }] } },
  { type: "assistant", uuid: "a2", sessionId: "s1", timestamp: "2026-01-01T10:00:02Z", message: { id: "m2", content: [{ type: "tool_use", id: "toolu_1", name: "Task", input: { prompt: "task " + big, description: "d" } }] } },
  { type: "user", uuid: "u2", sessionId: "s1", timestamp: "2026-01-01T10:00:03Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "out " + big }] } },
];
const giant = JSON.stringify({ type: "user", uuid: "u3", sessionId: "s1", timestamp: "2026-01-01T10:00:05Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_2", content: "G".repeat(2_000_000) }] } });

const dir = mkdtempSync(path.join(os.tmpdir(), "agent-dashboard-fulltext-"));
const file = path.join(dir, "s1.jsonl");
writeFileSync(file, [...lines.map((l) => JSON.stringify(l)), giant].join("\n") + "\n");

const find = (eventId: string, field: Parameters<typeof targetFor>[1]) => findInFile(file, targetFor(eventId, field)!, 1 << 20);

describe("full text from the transcript", () => {
  it("loads a tool output, a Task prompt and a tool input", async () => {
    expect(await find("toolu_1", "output")).toEqual({ status: "ok", text: "out " + big });
    expect(await find("toolu_1:subagent", "prompt")).toEqual({ status: "ok", text: "task " + big });
    const input = await find("toolu_1", "input");
    expect(input.status === "ok" && JSON.parse(input.text).prompt).toBe("task " + big);
  });

  it("loads prompts (without system reminders) and reply blocks", async () => {
    expect(await find("u1", "text")).toEqual({ status: "ok", text: "please " + big });
    expect(await find("a1:0", "text")).toEqual({ status: "ok", text: "reply " + big });
  });

  it("reports lines above the limit with their byte range", async () => {
    const r = await find("toolu_2", "output");
    expect(r.status).toBe("oversized");
    if (r.status !== "oversized") return;
    expect(r.bytes).toBe(giant.length);
    expect(r.offset).toBe(lines.reduce((n, l) => n + JSON.stringify(l).length + 1, 0));
  });

  it("answers not_found for unknown ids", async () => {
    expect(await find("toolu_9", "output")).toEqual({ status: "not_found" });
  });

  it("rejects ids that could escape the transcript folder", () => {
    expect(isValidRequest({ sessionId: "s1", eventId: "toolu_1", field: "output" })).toBe(true);
    expect(isValidRequest({ sessionId: "../etc", eventId: "toolu_1", field: "output" })).toBe(false);
    expect(isValidRequest({ sessionId: "s1", eventId: "toolu_1", field: "output", agentId: "../../x" })).toBe(false);
    expect(isValidRequest({ sessionId: "s1", eventId: "a/b", field: "output" })).toBe(false);
    expect(isValidRequest({ sessionId: "s1", eventId: "toolu_1", field: "secret" as never })).toBe(false);
  });
});
