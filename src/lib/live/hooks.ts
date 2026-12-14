/**
 * Translates Claude Code hook payloads (what a hook command receives on stdin)
 * into the shared event schema.
 * See https://code.claude.com/docs/en/hooks for the payload fields.
 */
import type { SessionEvent } from "../schema";

export interface HookPayload {
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_response?: unknown;
  tool_use_id?: string;
  message?: string;
  source?: string;
  agent_id?: string;
  agent_type?: string;
  [key: string]: unknown;
}

const MAX_OUTPUT = 20_000;

function stringify(v: unknown): string {
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? "";
  return s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n… (truncated)` : s;
}

/** Tool inputs can be huge too (the content of a Write); keep each string short. */
function capInput(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return v.length > MAX_OUTPUT ? `${v.slice(0, MAX_OUTPUT)}\n… (truncated)` : v;
  if (depth > 6 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.slice(0, 500).map((x) => capInput(x, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, capInput(x, depth + 1)]));
}

export function hookPayloadToEvent(
  p: HookPayload,
  receivedAt: string,
  seq: number | string,
): SessionEvent | undefined {
  const sessionId = p.session_id;
  const kind = p.hook_event_name;
  if (!sessionId || !kind) return undefined;
  const base = {
    sessionId,
    timestamp: receivedAt,
    source: "claude-code" as const,
    agentId: p.agent_id,
    origin: "hook" as const,
  };
  const fallbackId = `live:${seq}`;

  switch (kind) {
    case "SessionStart":
      return { ...base, id: fallbackId, kind: "session_start", cwd: p.cwd };
    case "UserPromptSubmit":
      return { ...base, id: fallbackId, kind: "user_prompt", text: p.prompt ?? "" };
    case "PreToolUse":
    case "PostToolUse":
    case "PostToolUseFailure": {
      const toolUseId = p.tool_use_id ?? fallbackId;
      const done = kind !== "PreToolUse";
      return {
        ...base,
        id: toolUseId,
        kind: "tool_call",
        toolUseId,
        name: p.tool_name ?? "unknown",
        input: capInput(p.tool_input),
        ...(done
          ? {
              output: stringify(p.tool_response ?? p.error ?? ""),
              ...(stringify(p.tool_response ?? p.error ?? "").endsWith("… (truncated)") ? { truncated: true } : {}),
              isError: kind === "PostToolUseFailure",
              completedAt: receivedAt,
            }
          : {}),
      };
    }
    default:
      return {
        ...base,
        id: fallbackId,
        kind: "system",
        subtype: `hook:${kind}`,
        text: p.message ?? p.agent_type ?? p.source,
      };
  }
}
