/**
 * Parser for Claude Code transcripts (~/.claude/projects/<project>/<sessionId>.jsonl).
 *
 * Format notes (verified against real transcripts, Claude Code 2.x):
 * - One JSON object per line. Besides `user` / `assistant` / `system` there are many
 *   bookkeeping line types (`attachment`, `file-history-snapshot`, `ai-title`,
 *   `custom-title`, `cost-state`, `queue-operation`, `api-request*`, ...). Unknown
 *   types are ignored.
 * - Each `assistant` line carries exactly ONE content block. A single API message
 *   (`message.id`) is spread over several lines, and every one of them repeats the
 *   message's `usage`. Usage must therefore be de-duplicated per `message.id`.
 * - Tool results come back as `user` lines whose content holds `tool_result` blocks;
 *   the structured result (e.g. `structuredPatch` for edits) is in `toolUseResult`.
 * - Timestamps are not strictly monotonic in file order, so events are sorted.
 * - `isMeta` user lines are injected context, not something the user typed.
 */
import {
  addUsage,
  emptyUsage,
  type FileChangeEvent,
  type FileOperation,
  type ParsedSession,
  type SessionEvent,
  type SessionSummary,
  type SubagentEvent,
  type TokenUsage,
  type TokenUsageEvent,
  type ToolCallEvent,
} from "../schema";

const SOURCE = "claude-code" as const;

const FILE_TOOLS: Record<string, FileOperation> = {
  Write: "write",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
};
const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);
const KEPT_SYSTEM_SUBTYPES = new Set([
  "turn_duration",
  "compact_boundary",
  "informational",
  "local_command",
  "api_error",
]);

/* Loose shapes of the raw lines; everything is optional because the format drifts. */
interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  output_tokens_details?: { thinking_tokens?: number } | null;
}
interface RawBlock {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}
interface RawLine {
  type?: string;
  subtype?: string;
  uuid?: string;
  sessionId?: string;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  version?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  agentId?: string;
  isApiErrorMessage?: boolean;
  content?: unknown;
  durationMs?: number;
  aiTitle?: string;
  customTitle?: string;
  totalCostUSD?: number;
  toolUseResult?: unknown;
  message?: {
    id?: string;
    role?: string;
    model?: string;
    content?: string | RawBlock[];
    usage?: RawUsage;
  };
}

export interface TranscriptMeta {
  sessionId?: string;
  aiTitle?: string;
  customTitle?: string;
  costUsd?: number;
  cwd?: string;
  gitBranch?: string;
  agentVersion?: string;
}

export interface ParsedTranscript {
  events: SessionEvent[];
  meta: TranscriptMeta;
  /** Lines that were not valid JSON. */
  invalidLines: number;
}

export interface ParseOptions {
  /** Fallback session id if the lines carry none (e.g. derived from the filename). */
  sessionId?: string;
  /** Marks every event as coming from this subagent. */
  agentId?: string;
}

function toUsage(u: RawUsage): TokenUsage {
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheCreation: u.cache_creation_input_tokens ?? 0,
    thinking: u.output_tokens_details?.thinking_tokens ?? 0,
  };
}

/** Flattens a tool_result `content` (string or block array) into text. */
export function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content
    .map((b: RawBlock) => {
      if (b?.type === "text") return b.text ?? "";
      if (b?.type === "image") return "[image]";
      return JSON.stringify(b);
    })
    .join("\n");
}

function countPatchLines(toolUseResult: unknown): { added: number; removed: number } | undefined {
  const patch = (toolUseResult as { structuredPatch?: { lines?: string[] }[] } | null)
    ?.structuredPatch;
  if (!Array.isArray(patch)) return undefined;
  let added = 0;
  let removed = 0;
  for (const hunk of patch) {
    for (const line of hunk.lines ?? []) {
      if (line.startsWith("+")) added++;
      else if (line.startsWith("-")) removed++;
    }
  }
  return { added, removed };
}

const MAX_DIFF_LINES = 400;

/** Builds a unified diff from `structuredPatch`, or an all-added diff for created files. */
export function buildDiff(toolUseResult: unknown, input: unknown): string | undefined {
  const r = toolUseResult as {
    type?: string;
    content?: unknown;
    structuredPatch?: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines?: string[] }[];
  } | null;
  const out: string[] = [];
  if (Array.isArray(r?.structuredPatch) && r.structuredPatch.length) {
    for (const h of r.structuredPatch) {
      out.push(`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...(h.lines ?? []));
    }
  } else {
    const content = r?.type === "create" ? r.content : (input as { content?: unknown } | null)?.content;
    if (typeof content !== "string") return undefined;
    const lines = content.split("\n");
    out.push(`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`));
  }
  if (out.length > MAX_DIFF_LINES) {
    return [...out.slice(0, MAX_DIFF_LINES), `… ${out.length - MAX_DIFF_LINES} weitere Zeilen`].join("\n");
  }
  return out.join("\n");
}

function filePathOf(input: unknown): string | undefined {
  const i = input as { file_path?: unknown; notebook_path?: unknown } | null;
  const p = i?.file_path ?? i?.notebook_path;
  return typeof p === "string" ? p : undefined;
}

/** Parses one transcript file (main session or a single subagent). */
export function parseTranscript(text: string, opts: ParseOptions = {}): ParsedTranscript {
  const events: SessionEvent[] = [];
  const meta: TranscriptMeta = {};
  const pendingTools = new Map<string, ToolCallEvent>();
  const usageByMessage = new Map<string, TokenUsageEvent>();
  let invalidLines = 0;

  for (const rawLine of text.split("\n")) {
    if (!rawLine.trim()) continue;
    let line: RawLine;
    try {
      line = JSON.parse(rawLine);
    } catch {
      invalidLines++;
      continue;
    }

    if (line.sessionId && !meta.sessionId) meta.sessionId = line.sessionId;
    if (line.type === "ai-title" && line.aiTitle) meta.aiTitle = line.aiTitle;
    if (line.type === "custom-title" && line.customTitle) meta.customTitle = line.customTitle;
    if (line.type === "cost-state" && typeof line.totalCostUSD === "number") {
      meta.costUsd = line.totalCostUSD;
    }
    if (line.type !== "user" && line.type !== "assistant" && line.type !== "system") continue;
    if (!line.timestamp) continue;

    if (!meta.cwd && line.cwd) meta.cwd = line.cwd;
    if (!meta.gitBranch && line.gitBranch) meta.gitBranch = line.gitBranch;
    if (!meta.agentVersion && line.version) meta.agentVersion = line.version;

    const sessionId = line.sessionId ?? opts.sessionId ?? "unknown";
    const agentId = opts.agentId ?? (line.isSidechain ? line.agentId ?? "sidechain" : undefined);
    const base = { sessionId, timestamp: line.timestamp, source: SOURCE, agentId };
    const lineId = line.uuid ?? `${line.timestamp}-${events.length}`;

    if (line.type === "system") {
      if (line.subtype && KEPT_SYSTEM_SUBTYPES.has(line.subtype)) {
        events.push({
          ...base,
          id: lineId,
          kind: "system",
          subtype: line.subtype,
          text: typeof line.content === "string" ? line.content : undefined,
          durationMs: line.durationMs,
        });
      }
      continue;
    }

    const content = line.message?.content;

    if (line.type === "user") {
      if (line.isMeta) continue;
      if (typeof content === "string") {
        const ev = userTextEvent(base, lineId, content);
        if (ev) events.push(ev);
        continue;
      }
      const texts: string[] = [];
      for (const block of content ?? []) {
        if (block.type === "text" && block.text) texts.push(block.text);
        if (block.type !== "tool_result" || !block.tool_use_id) continue;
        const call = pendingTools.get(block.tool_use_id);
        if (!call) continue; // result without a known request (e.g. after compaction)
        pendingTools.delete(block.tool_use_id);
        call.output = toolResultText(block.content);
        call.isError = block.is_error === true;
        call.completedAt = line.timestamp;
        const d = Date.parse(line.timestamp) - Date.parse(call.timestamp);
        if (Number.isFinite(d) && d >= 0) call.durationMs = d;

        const op = FILE_TOOLS[call.name];
        const path = filePathOf(call.input);
        if (op && path && !call.isError) {
          const r = line.toolUseResult as { type?: string } | undefined;
          const lines = countPatchLines(line.toolUseResult);
          const change: FileChangeEvent = {
            ...base,
            agentId: call.agentId,
            id: `${call.toolUseId}:file`,
            kind: "file_change",
            toolUseId: call.toolUseId,
            path,
            operation: r?.type === "create" ? "create" : op,
            linesAdded: lines?.added,
            linesRemoved: lines?.removed,
            diff: buildDiff(line.toolUseResult, call.input),
          };
          if (change.operation === "create") {
            const content = (r as { content?: unknown } | undefined)?.content ??
              (call.input as { content?: unknown } | null)?.content;
            if (typeof content === "string") {
              change.linesAdded = content.split("\n").length;
              change.linesRemoved = 0;
            }
          }
          events.push(change);
        }
      }
      const ev = texts.length ? userTextEvent(base, lineId, texts.join("\n")) : undefined;
      if (ev) events.push(ev);
      continue;
    }

    // assistant
    const msg = line.message;
    if (line.isApiErrorMessage) {
      const errText = Array.isArray(content)
        ? content.map((b) => b.text ?? "").join("\n")
        : String(content ?? "");
      events.push({ ...base, id: lineId, kind: "system", subtype: "api_error", text: errText });
      continue;
    }
    if (msg?.usage && msg.id && msg.model !== "<synthetic>") {
      const existing = usageByMessage.get(msg.id);
      if (existing) {
        existing.usage = toUsage(msg.usage); // later lines carry the final numbers
      } else {
        const ev: TokenUsageEvent = {
          ...base,
          id: `${msg.id}:usage`,
          kind: "token_usage",
          messageId: msg.id,
          model: msg.model,
          usage: toUsage(msg.usage),
        };
        usageByMessage.set(msg.id, ev);
        events.push(ev);
      }
    }
    if (!Array.isArray(content)) continue;
    content.forEach((block, i) => {
      const id = `${lineId}:${i}`;
      if (block.type === "text" && block.text) {
        events.push({ ...base, id, kind: "assistant_message", text: block.text, model: msg?.model });
      } else if (block.type === "thinking" && block.thinking) {
        events.push({ ...base, id, kind: "thinking", text: block.thinking });
      } else if (block.type === "tool_use" && block.id && block.name) {
        const call: ToolCallEvent = {
          ...base,
          id: block.id,
          kind: "tool_call",
          toolUseId: block.id,
          name: block.name,
          input: block.input,
        };
        pendingTools.set(block.id, call);
        events.push(call);
        if (SUBAGENT_TOOLS.has(block.name)) {
          const input = (block.input ?? {}) as Record<string, unknown>;
          const sub: SubagentEvent = {
            ...base,
            id: `${block.id}:subagent`,
            kind: "subagent",
            toolUseId: block.id,
            subagentType: typeof input.subagent_type === "string" ? input.subagent_type : undefined,
            description: typeof input.description === "string" ? input.description : undefined,
            prompt: typeof input.prompt === "string" ? input.prompt : undefined,
          };
          events.push(sub);
        }
      }
    });
  }

  return { events, meta, invalidLines };
}

/** Stable chronological sort (file order breaks ties). */
export function sortEvents<T extends { timestamp: string }>(events: T[]): T[] {
  return events
    .map((e, i) => ({ e, i, t: Date.parse(e.timestamp) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.e);
}

/** Envelopes that Claude Code injects as user lines but that nobody typed. */
const MACHINE_ENVELOPES = /^<(task-notification|local-command-stdout|local-command-stderr|bash-stdout|bash-stderr)\b/;

export const stripSystemReminders = (text: string) =>
  text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();

/**
 * User-line text becomes a prompt only if a person wrote it: injected
 * system reminders are dropped, machine notifications become system events.
 */
function userTextEvent(
  base: { sessionId: string; timestamp: string; source: SessionEvent["source"]; agentId?: string },
  id: string,
  raw: string,
): SessionEvent | undefined {
  const text = stripSystemReminders(raw);
  if (!text) return undefined;
  const m = MACHINE_ENVELOPES.exec(text);
  if (m) return { ...base, id, kind: "system", subtype: m[1], text: promptTitle(text, 200) };
  return { ...base, id, kind: "user_prompt", text };
}

/**
 * Turns a raw prompt into a readable one-line title: drops injected
 * <system-reminder> blocks and strips XML-ish wrappers (e.g. remote-session envelopes).
 */
export function promptTitle(text: string, max = 80): string | undefined {
  const cleaned = text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, max) : undefined;
}

export function summarize(id: string, events: SessionEvent[], meta: TranscriptMeta): SessionSummary {
  let tokens = emptyUsage();
  const tokensByModel: Record<string, TokenUsage> = {};
  const toolUsage: SessionSummary["toolUsage"] = {};
  const files = new Set<string>();
  let toolCallCount = 0;
  let userPromptCount = 0;
  let assistantMessageCount = 0;
  let subagentCount = 0;
  let activeDurationMs: number | undefined;
  let firstPrompt: string | undefined;

  for (const e of events) {
    switch (e.kind) {
      case "token_usage": {
        tokens = addUsage(tokens, e.usage);
        const m = e.model ?? "unknown";
        tokensByModel[m] = addUsage(tokensByModel[m] ?? emptyUsage(), e.usage);
        break;
      }
      case "tool_call": {
        toolCallCount++;
        const s = (toolUsage[e.name] ??= { count: 0, errors: 0, totalDurationMs: 0 });
        s.count++;
        if (e.isError) s.errors++;
        if (e.durationMs !== undefined) s.totalDurationMs += e.durationMs;
        break;
      }
      case "file_change":
        files.add(e.path);
        break;
      case "user_prompt":
        if (!e.agentId) {
          userPromptCount++;
          firstPrompt ??= e.text;
        }
        break;
      case "assistant_message":
        assistantMessageCount++;
        break;
      case "subagent":
        subagentCount++;
        break;
      case "system":
        if (e.subtype === "turn_duration" && e.durationMs !== undefined) {
          activeDurationMs = (activeDurationMs ?? 0) + e.durationMs;
        }
        break;
    }
  }

  const times = events.map((e) => Date.parse(e.timestamp)).filter(Number.isFinite);
  const start = times.length ? Math.min(...times) : undefined;
  const end = times.length ? Math.max(...times) : undefined;
  const title =
    meta.customTitle ??
    meta.aiTitle ??
    (firstPrompt ? promptTitle(firstPrompt) : undefined) ??
    id;

  return {
    id,
    source: SOURCE,
    title,
    cwd: meta.cwd,
    gitBranch: meta.gitBranch,
    agentVersion: meta.agentVersion,
    startedAt: start !== undefined ? new Date(start).toISOString() : undefined,
    endedAt: end !== undefined ? new Date(end).toISOString() : undefined,
    durationMs: start !== undefined && end !== undefined ? end - start : undefined,
    activeDurationMs,
    models: Object.keys(tokensByModel).sort(),
    tokens,
    tokensByModel,
    costUsd: meta.costUsd,
    toolUsage,
    toolCallCount,
    userPromptCount,
    assistantMessageCount,
    subagentCount,
    filesChanged: [...files].sort(),
  };
}

/**
 * Builds a full session from the main transcript plus any subagent transcripts
 * (`<sessionId>/subagents/agent-<id>.jsonl`).
 */
export function buildSession(
  id: string,
  mainText: string,
  subagents: { agentId: string; text: string }[] = [],
): ParsedSession {
  const main = parseTranscript(mainText, { sessionId: id });
  const all = [...main.events];
  for (const sub of subagents) {
    all.push(...parseTranscript(sub.text, { sessionId: id, agentId: sub.agentId }).events);
  }
  const events = sortEvents(all);
  if (events.length) {
    events.unshift({
      id: `${id}:start`,
      kind: "session_start",
      sessionId: id,
      timestamp: events[0].timestamp,
      source: SOURCE,
      cwd: main.meta.cwd,
      gitBranch: main.meta.gitBranch,
      agentVersion: main.meta.agentVersion,
    });
  }
  return { summary: summarize(id, events, main.meta), events };
}
