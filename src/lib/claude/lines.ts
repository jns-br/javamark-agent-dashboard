/**
 * Streams a JSONL file line by line without ever holding the whole file, and
 * without building strings for lines above `maxLineBytes` (a single line can be
 * longer than V8's maximum string length). For such lines only a head and a tail
 * are kept, so the caller can still tell what the line was.
 */
import { createReadStream } from "node:fs";

/** `offset` is the byte position of the line in the file. */
export type Line =
  | { text: string; offset: number; oversized?: undefined }
  | { oversized: true; head: string; tail: string; bytes: number; offset: number };

const HEAD = 64 * 1024;
const TAIL = 8 * 1024;
const NL = 0x0a;

export async function* readLines(file: string, maxLineBytes: number): AsyncGenerator<Line> {
  let parts: Buffer[] = [];
  let size = 0;
  // Oversized line state
  let over = false;
  let head: Buffer | undefined;
  let tail = Buffer.alloc(0);
  let pos = 0; // bytes consumed so far
  let lineStart = 0;

  const finishLine = (): Line | undefined => {
    if (over) {
      const line: Line = { oversized: true, head: head!.toString("utf8"), tail: tail.toString("utf8"), bytes: size, offset: lineStart };
      over = false;
      head = undefined;
      tail = Buffer.alloc(0);
      parts = [];
      size = 0;
      return line;
    }
    if (!size) return undefined;
    const text = (parts.length === 1 ? parts[0] : Buffer.concat(parts)).toString("utf8");
    parts = [];
    size = 0;
    return { text, offset: lineStart };
  };

  const append = (chunk: Buffer) => {
    if (!chunk.length) return;
    size += chunk.length;
    if (over) {
      tail = chunk.length >= TAIL ? Buffer.from(chunk.subarray(chunk.length - TAIL)) : Buffer.concat([tail, chunk]).subarray(-TAIL);
      return;
    }
    parts.push(chunk);
    if (size > maxLineBytes) {
      const all = Buffer.concat(parts);
      head = Buffer.from(all.subarray(0, HEAD));
      tail = Buffer.from(all.subarray(Math.max(HEAD, all.length - TAIL)));
      parts = [];
      over = true;
    }
  };

  for await (const chunk of createReadStream(/*turbopackIgnore: true*/ file, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
    let start = 0;
    let nl: number;
    while ((nl = chunk.indexOf(NL, start)) !== -1) {
      append(chunk.subarray(start, nl));
      const line = finishLine();
      if (line) yield line;
      start = nl + 1;
      lineStart = pos + start;
    }
    // Copy: the stream may reuse its buffer.
    if (start < chunk.length) append(Buffer.from(chunk.subarray(start)));
    pos += chunk.length;
  }
  const last = finishLine();
  if (last) yield last;
}
