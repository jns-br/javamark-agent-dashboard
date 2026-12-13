import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSession } from "@/lib/claude/parser";
import { buildFlowGraph, flowNodeEvents, layoutFlow } from "@/lib/graph";
import { nodeDetails } from "@/lib/node-details";

const fixture = (n: string) => readFileSync(path.join(__dirname, "fixtures", n), "utf8");
const session = buildSession("sess-basic", fixture("basic-session.jsonl"), [
  { agentId: "explore1", text: fixture("subagent-explore.jsonl") },
]);
const graph = buildFlowGraph(session.events, "/tmp/demo");
const node = (id: string) => graph.nodes.find((n) => n.id === id);

describe("buildFlowGraph", () => {
  it("creates prompt → agent nodes per turn", () => {
    expect(graph.nodes.filter((n) => n.kind === "prompt")).toHaveLength(2);
    expect(graph.edges.some((e) => e.source === "prompt:1" && e.target === "agent:1")).toBe(true);
  });

  it("groups tool calls per turn and tool name", () => {
    const tools = graph.nodes.filter((n) => n.kind === "tool" && !n.id.startsWith("subagent"));
    expect(tools.map((t) => t.label).sort()).toEqual(["Bash", "Edit", "Read", "Write"]);
    expect(node("tool:1:Bash")?.errors).toBe(1);
  });

  it("represents Task calls as subagent nodes with their own tools", () => {
    const sub = node("subagent:toolu_task");
    expect(sub).toMatchObject({ kind: "subagent", label: "Explore", sublabel: "Find tests" });
    expect(node("subagent:toolu_task:tool:Glob")?.hits).toHaveLength(1);
    expect(node("tool:1:Task")).toBeUndefined();
  });

  it("links file nodes to the tool that changed them", () => {
    expect(node("file:/tmp/demo/hello.ts")?.label).toBe("hello.ts");
    expect(graph.edges.some((e) => e.source === "tool:1:Edit" && e.target === "file:/tmp/demo/hello.ts")).toBe(
      true,
    );
  });

  it("provides sorted replay steps and node positions without overlap per column", () => {
    expect(graph.steps).toEqual([...graph.steps].sort((a, b) => a - b));
    const seen = new Set(graph.nodes.map((n) => `${n.x}:${n.y}`));
    expect(seen.size).toBe(graph.nodes.length);
  });
});

describe("flowNodeEvents / nodeDetails", () => {
  const members = flowNodeEvents(session.events, "/tmp/demo");

  it("collects the events behind each node", () => {
    expect(members.get("prompt:1")?.map((e) => e.kind)).toEqual(["user_prompt"]);
    expect(members.get("tool:1:Bash")?.map((e) => e.kind)).toEqual(["tool_call"]);
    expect(members.get("agent:1")?.some((e) => e.kind === "token_usage")).toBe(true);
    expect(members.get("subagent:toolu_task")?.map((e) => e.kind)).toEqual(
      expect.arrayContaining(["subagent", "tool_call", "assistant_message"]),
    );
  });

  it("returns highlighted diffs and token sums", async () => {
    const file = await nodeDetails(session.events, "file:/tmp/demo/hello.ts", "/tmp/demo");
    expect(file?.events[0]).toMatchObject({ kind: "file_change" });
    expect((file?.events[0] as { diffHtml?: string }).diffHtml).toContain("shiki");
    const agent = await nodeDetails(session.events, "agent:1", "/tmp/demo");
    expect(agent?.tokens?.output).toBeGreaterThan(0);
    expect(await nodeDetails(session.events, "nope")).toBeUndefined();
  });
});

describe("layoutFlow", () => {
  it("collapses a turn into one summary node and reroutes its edges", () => {
    const collapsed = layoutFlow(graph, new Set([1]));
    const sum = collapsed.nodes.find((n) => n.id === "turn:1");
    expect(sum).toMatchObject({ kind: "turn", label: "Add a greeting to hello.ts" });
    expect(sum?.sublabel).toContain("tool calls");
    expect(collapsed.nodes.some((n) => n.id === "tool:1:Bash")).toBe(false);
    expect(collapsed.edges.some((e) => e.source === "turn:1" && e.target === "file:/tmp/demo/hello.ts")).toBe(true);
    expect(collapsed.edges.every((e) => e.source !== e.target)).toBe(true);
  });

  it("makes collapsed graphs shorter", () => {
    const height = (g: typeof graph) => Math.max(...g.nodes.filter((n) => n.kind !== "file").map((n) => n.y));
    expect(height(layoutFlow(graph, new Set([0, 1])))).toBeLessThan(height(graph));
  });
});
