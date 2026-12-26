import type { SessionEvent, SubagentEvent } from "./schema";

export interface SubagentRef {
  name: string;
  /** Id of the parent's subagent event, which the flow graph knows as the subagent node. */
  startEventId: string;
}

/** Only suppress a tool call when a subagent event actually represents it. */
export function subagentCalls(events: SessionEvent[]) {
  return new Set(events.filter((e) => e.kind === "subagent").map((e) => e.toolUseId));
}

/** Match explicit thread IDs first. Older logs only provide spawn order. */
export function subagentStarts(events: SessionEvent[]) {
  const starts = new Map<string, SubagentEvent>();
  const open: SubagentEvent[] = [];
  for (const e of events) {
    if (e.kind === "subagent" && e.childId) starts.set(e.childId, e);
  }
  for (const e of events) {
    if (e.agentId && !starts.has(e.agentId) && open.length) starts.set(e.agentId, open.shift()!);
    if (e.kind === "subagent" && !e.childId) open.push(e);
  }
  return starts;
}

export function subagentNames(events: SessionEvent[]): Map<string, SubagentRef> {
  const names = new Map<string, SubagentRef>();
  for (const [agentId, e] of subagentStarts(events)) {
    names.set(agentId, { name: e.subagentType ?? "subagent", startEventId: e.id });
  }
  return names;
}
