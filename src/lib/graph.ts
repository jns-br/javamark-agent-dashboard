/**
 * Turns a session's events into a flow graph: Prompt → Agent → Tools → Files,
 * with subagents as branches. Positions are precomputed; every node and edge
 * carries `appearAt` (ms since session start) so the UI can replay the build-up.
 */
import type { SessionEvent } from "./schema";

export type FlowNodeKind = "prompt" | "agent" | "tool" | "subagent" | "file";

export interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  appearAt: number;
  /** Updated while replaying: how many calls/messages happened up to a point in time. */
  hits: number[];
  errors: number;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  appearAt: number;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** Sorted distinct appearance times, the replay steps. */
  steps: number[];
  durationMs: number;
}

const COL = { prompt: 0, agent: 300, tool: 600, subTool: 900, file: 1200 };
const ROW = 74;
const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);

function shortPath(p: string, cwd?: string): string {
  const rel = cwd && p.startsWith(cwd + "/") ? p.slice(cwd.length + 1) : p;
  const parts = rel.split("/");
  return parts.length > 3 ? `…/${parts.slice(-2).join("/")}` : rel;
}

export function buildFlowGraph(events: SessionEvent[], cwd?: string): FlowGraph {
  return buildFlow(events, cwd).graph;
}

/** The events that make up each node (used for the node detail panel). */
export function flowNodeEvents(events: SessionEvent[], cwd?: string): Map<string, SessionEvent[]> {
  return buildFlow(events, cwd).members;
}

function buildFlow(events: SessionEvent[], cwd?: string) {
  const members = new Map<string, SessionEvent[]>();
  const member = (nodeId: string, e: SessionEvent) => {
    const list = members.get(nodeId);
    if (list) list.push(e);
    else members.set(nodeId, [e]);
  };
  const callById = new Map<string, SessionEvent>();
  const nodes = new Map<string, FlowNode>();
  const edges = new Map<string, FlowEdge>();
  const start = events.length ? Date.parse(events[0].timestamp) : 0;
  const colNext: Record<number, number> = {};

  const place = (x: number, desiredY: number) => {
    const y = Math.max(desiredY, colNext[x] ?? 0);
    colNext[x] = y + ROW;
    return y;
  };
  const addNode = (n: Omit<FlowNode, "hits" | "errors" | "y"> & { y?: number }, desiredY: number) => {
    const node: FlowNode = { ...n, y: n.y ?? place(n.x, desiredY), hits: [], errors: 0 };
    nodes.set(node.id, node);
    return node;
  };
  const addEdge = (source: string, target: string, t: number) => {
    const id = `${source}->${target}`;
    if (!edges.has(id)) edges.set(id, { id, source, target, appearAt: t });
  };

  let turn = -1;
  let agent: FlowNode | undefined;
  const toolNodeByCall = new Map<string, FlowNode>();
  const subagentByAgentId = new Map<string, FlowNode>();
  const unassignedSubagents: FlowNode[] = [];

  const ensureAgent = (t: number) => {
    if (agent) return agent;
    turn++;
    const y = Math.max(colNext[COL.prompt] ?? 0, colNext[COL.agent] ?? 0, colNext[COL.tool] ?? 0);
    agent = addNode({ id: `agent:${turn}`, kind: "agent", label: "Agent", x: COL.agent, appearAt: t }, y);
    return agent;
  };

  for (const e of events) {
    const t = Date.parse(e.timestamp) - start;
    if (e.kind === "tool_call") callById.set(e.toolUseId, e);

    if (!e.agentId) {
      if (e.kind === "user_prompt") {
        turn++;
        const y = Math.max(colNext[COL.prompt] ?? 0, colNext[COL.agent] ?? 0, colNext[COL.tool] ?? 0, colNext[COL.subTool] ?? 0);
        const prompt = addNode(
          { id: `prompt:${turn}`, kind: "prompt", label: e.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Prompt", x: COL.prompt, appearAt: t },
          y,
        );
        member(prompt.id, e);
        agent = addNode({ id: `agent:${turn}`, kind: "agent", label: "Agent", x: COL.agent, appearAt: t, y: prompt.y }, y);
        colNext[COL.agent] = prompt.y + ROW;
        addEdge(prompt.id, agent.id, t);
        continue;
      }
      if (e.kind === "assistant_message") {
        const a = ensureAgent(t);
        a.hits.push(t);
        member(a.id, e);
        continue;
      }
      if (e.kind === "thinking" || e.kind === "token_usage") {
        member(ensureAgent(t).id, e);
        continue;
      }
      if (e.kind === "subagent") {
        const a = ensureAgent(t);
        const sub = addNode(
          {
            id: `subagent:${e.toolUseId}`,
            kind: "subagent",
            label: e.subagentType ?? "Subagent",
            sublabel: e.description,
            x: COL.tool,
            appearAt: t,
          },
          a.y,
        );
        toolNodeByCall.set(e.toolUseId, sub);
        member(sub.id, e);
        const call = callById.get(e.toolUseId);
        if (call) member(sub.id, call);
        unassignedSubagents.push(sub);
        addEdge(a.id, sub.id, t);
        continue;
      }
      if (e.kind === "tool_call") {
        if (SUBAGENT_TOOLS.has(e.name)) continue; // represented by the subagent node
        const a = ensureAgent(t);
        const id = `tool:${turn}:${e.name}`;
        const node = nodes.get(id) ?? addNode({ id, kind: "tool", label: e.name, x: COL.tool, appearAt: t }, a.y);
        node.hits.push(t);
        if (e.isError) node.errors++;
        toolNodeByCall.set(e.toolUseId, node);
        member(node.id, e);
        addEdge(a.id, node.id, t);
        continue;
      }
    } else {
      // Inside a subagent: attach to the earliest unassigned subagent node started before.
      let sub = subagentByAgentId.get(e.agentId);
      if (!sub) {
        sub = unassignedSubagents.find((s) => s.appearAt <= t) ?? unassignedSubagents[0];
        if (sub) {
          unassignedSubagents.splice(unassignedSubagents.indexOf(sub), 1);
          subagentByAgentId.set(e.agentId, sub);
        }
      }
      if (sub && e.kind === "tool_call") {
        const id = `${sub.id}:tool:${e.name}`;
        const node =
          nodes.get(id) ?? addNode({ id, kind: "tool", label: e.name, x: COL.subTool, appearAt: t }, sub.y);
        node.hits.push(t);
        if (e.isError) node.errors++;
        toolNodeByCall.set(e.toolUseId, node);
        member(node.id, e);
        addEdge(sub.id, node.id, t);
        continue;
      }
      if (sub && e.kind === "assistant_message") sub.hits.push(t);
      if (sub && (e.kind === "assistant_message" || e.kind === "thinking" || e.kind === "token_usage" || e.kind === "user_prompt")) {
        member(sub.id, e);
      }
    }

    if (e.kind === "file_change") {
      const from = toolNodeByCall.get(e.toolUseId);
      const id = `file:${e.path}`;
      const node =
        nodes.get(id) ??
        addNode(
          { id, kind: "file", label: shortPath(e.path, cwd), sublabel: e.path, x: COL.file, appearAt: t },
          from?.y ?? 0,
        );
      node.hits.push(t);
      member(node.id, e);
      if (from) addEdge(from.id, node.id, t);
    }
  }

  for (const n of nodes.values()) {
    if (n.kind === "agent") n.sublabel = `${n.hits.length} Antwort${n.hits.length === 1 ? "" : "en"}`;
  }
  const all = [...nodes.values()];
  const steps = [...new Set([...all.flatMap((n) => [n.appearAt, ...n.hits])])].sort((a, b) => a - b);
  const end = events.length ? Date.parse(events.at(-1)!.timestamp) - start : 0;
  const graph: FlowGraph = { nodes: all, edges: [...edges.values()], steps, durationMs: end };
  return { graph, members };
}
