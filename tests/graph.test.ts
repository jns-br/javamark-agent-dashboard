import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSession } from "@/lib/claude/parser";
import { buildFlowGraph } from "@/lib/graph";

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
