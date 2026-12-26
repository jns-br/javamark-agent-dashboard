import type { FullTextRequest, FullTextResult } from "../claude/fulltext";
import { byteAt, readLines } from "../claude/lines";
import { fieldOf } from "../fulltext-ref";
import { limits } from "../limits";
import { CodexParser, codexOffset } from "./parser";
import { findCodexTranscript } from "./store";

/** Replay only the requested line and, for tool output, its matching result. */
export async function codexText(req: FullTextRequest): Promise<FullTextResult> {
  const missing = { status: "not_found" } as const;
  const start = codexOffset(req.eventId, req.agentId);
  if (start === undefined) return missing;
  const t = await findCodexTranscript(req.sessionId);
  const file = req.agentId ? t?.subs.find((s) => s.agentId === req.agentId)?.file : t?.file;
  if (!file) return missing;

  const parser = new CodexParser({ sessionId: req.sessionId, agentId: req.agentId, textLimit: Infinity });
  let callId: string | undefined;
  try {
    // The caller supplies the offset. Only seek to the beginning of a record.
    if (start && await byteAt(file, start - 1) !== 0x0a) return missing;
    for await (const line of readLines(file, limits().maxLineBytes, start)) {
      if (!callId && line.offset !== start) return missing;
      if (callId) {
        const raw = line.oversized ? line.head + line.tail : line.text;
        if (!raw.includes("_call_output") || !raw.includes(callId)) continue;
      }
      if (line.oversized) parser.addOversized(line.head, line.tail, line.bytes, line.offset);
      else parser.addLine(line.text, line.offset);
      const event = parser.result().events.find((e) => e.id === req.eventId);
      if (!event) return missing;
      if (event.kind === "tool_call" && event.omittedField === req.field && line.oversized) {
        return { status: "oversized", file, offset: line.offset, bytes: line.bytes };
      }
      if (event.kind === "tool_call" && req.field === "output" && event.output === undefined) {
        callId = event.toolUseId;
        continue;
      }
      const text = fieldOf(event, req.field);
      return text === undefined ? missing : { status: "ok", text };
    }
  } catch {
    // Removed or archived since the list was read.
  }
  return missing;
}
