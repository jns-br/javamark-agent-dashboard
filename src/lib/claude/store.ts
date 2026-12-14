import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { limits, SUMMARY_TEXT_CHARS } from "../limits";
import { liveActivity, liveEvents, summaryIndex } from "../live/store";
import { mergeLiveEvents } from "../merge";
import type { ParsedSession, SessionActivity, SessionEvent, SessionSummary } from "../schema";
import { readLines } from "./lines";
import {
  assembleSession,
  sortEvents,
  summarize,
  TranscriptParser,
  type ParseOptions,
  type ParsedTranscript,
} from "./parser";

/** A session counts as live if it showed activity within this window. */
export const LIVE_WINDOW_MS = 120_000;

export function projectsDir(): string {
  return process.env.CLAUDE_PROJECTS_DIR ?? path.join(os.homedir(), ".claude", "projects");
}

/** Session ids are file names; anything else is rejected to keep lookups inside projectsDir. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const isValidSessionId = (id: string) => SESSION_ID.test(id);

interface TranscriptFile {
  sessionId: string;
  file: string;
  projectDir: string;
  mtimeMs: number;
  size: number;
}

export async function listTranscriptFiles(root = projectsDir()): Promise<TranscriptFile[]> {
  let projects: string[];
  try {
    projects = await fs.readdir(/*turbopackIgnore: true*/ root);
  } catch {
    return [];
  }
  const out: TranscriptFile[] = [];
  for (const project of projects) {
    const dir = path.join(root, project);
    let entries: string[];
    try {
      entries = await fs.readdir(/*turbopackIgnore: true*/ dir);
    } catch {
      continue; // not a directory
    }
    for (const name of entries) {
      if (!name.endsWith(".jsonl")) continue;
      const sessionId = name.slice(0, -".jsonl".length);
      if (!isValidSessionId(sessionId)) continue;
      const file = path.join(dir, name);
      const st = await fs.stat(/*turbopackIgnore: true*/ file);
      out.push({ sessionId, file, projectDir: project, mtimeMs: st.mtimeMs, size: st.size });
    }
  }
  return out;
}

interface SubagentFile {
  agentId: string;
  file: string;
  fingerprint: string;
}

async function subagentFiles(t: TranscriptFile): Promise<SubagentFile[]> {
  const dir = path.join(path.dirname(t.file), t.sessionId, "subagents");
  let names: string[];
  try {
    names = await fs.readdir(/*turbopackIgnore: true*/ dir);
  } catch {
    return [];
  }
  const out: SubagentFile[] = [];
  for (const name of names.filter((n) => n.endsWith(".jsonl")).sort()) {
    const file = path.join(dir, name);
    try {
      const st = await fs.stat(/*turbopackIgnore: true*/ file);
      out.push({ agentId: name.slice(0, -".jsonl".length).replace(/^agent-/, ""), file, fingerprint: `${st.mtimeMs}:${st.size}` });
    } catch {
      // removed meanwhile
    }
  }
  return out;
}

/** Streams one transcript file through the parser; never reads it whole. */
async function parseFile(file: string, opts: ParseOptions): Promise<ParsedTranscript> {
  const parser = new TranscriptParser(opts);
  const maxLineBytes = opts.maxLineBytes ?? limits().maxLineBytes;
  for await (const line of readLines(file, maxLineBytes)) {
    if (line.oversized) parser.addOversized(line.head, line.tail, line.bytes);
    else parser.addLine(line.text);
  }
  return parser.result();
}

async function parseSession(t: TranscriptFile, subs: SubagentFile[], textLimit: number) {
  const { maxLineBytes } = limits();
  const main = await parseFile(t.file, { sessionId: t.sessionId, textLimit, maxLineBytes });
  const parsedSubs: ParsedTranscript[] = [];
  for (const sub of subs) {
    parsedSubs.push(await parseFile(sub.file, { sessionId: t.sessionId, agentId: sub.agentId, textLimit, maxLineBytes }));
  }
  const session = assembleSession(t.sessionId, main, parsedSubs);
  const approxBytes = session.events.reduce((n, e) => n + approxSize(e), 0);
  return { session, approxBytes };
}

/** Rough in-memory size of an event (strings count twice: UTF-16). */
function approxSize(e: SessionEvent): number {
  let n = 300;
  for (const v of Object.values(e)) {
    if (typeof v === "string") n += v.length * 2;
    else if (v && typeof v === "object") n += Math.min(JSON.stringify(v).length * 2, 1 << 20);
  }
  return n;
}

const fingerprintOf = (t: TranscriptFile, subs: SubagentFile[]) =>
  [`${t.mtimeMs}:${t.size}`, ...subs.map((s) => `${s.agentId}=${s.fingerprint}`)].join("|");

/**
 * Fully parsed sessions, least recently used first. Bounded by a memory budget
 * (AGENT_DASHBOARD_CACHE_MB); the session being viewed is always kept.
 */
const g = globalThis as typeof globalThis & {
  __agentDashboardSessions?: Map<string, { key: string; session: ParsedSession; bytes: number }>;
  __agentDashboardSummaries?: Map<string, { key: string; summary: SessionSummary }>;
};
const cache = (g.__agentDashboardSessions ??= new Map());
const summaries = (g.__agentDashboardSummaries ??= new Map());

async function load(t: TranscriptFile): Promise<ParsedSession> {
  const subs = await subagentFiles(t);
  const key = fingerprintOf(t, subs);
  const hit = cache.get(t.file);
  if (hit?.key === key) {
    cache.delete(t.file); // re-insert as most recently used
    cache.set(t.file, hit);
    return hit.session;
  }
  cache.delete(t.file);
  const { session, approxBytes } = await parseSession(t, subs, limits().maxTextChars);
  cache.set(t.file, { key, session, bytes: approxBytes });
  let total = 0;
  for (const v of cache.values()) total += v.bytes;
  for (const [file, v] of cache) {
    if (total <= limits().cacheBytes || file === t.file) break;
    cache.delete(file);
    total -= v.bytes;
  }
  return session;
}

/**
 * Summary of one session for the list: from memory, then the SQLite index, and
 * only parsed (with tiny text limits, then dropped) when the file changed.
 */
async function summaryOf(t: TranscriptFile): Promise<SessionSummary> {
  const subs = await subagentFiles(t);
  const key = fingerprintOf(t, subs);
  const mem = summaries.get(t.file);
  if (mem?.key === key) return mem.summary;
  const full = cache.get(t.file);
  let summary: SessionSummary | undefined = full?.key === key ? full.session.summary : undefined;
  if (!summary) {
    const stored = summaryIndex.get(t.file, key);
    if (stored) summary = JSON.parse(stored) as SessionSummary;
  }
  if (!summary) {
    summary = (await parseSession(t, subs, SUMMARY_TEXT_CHARS)).session.summary;
    delete summary.truncatedEvents; // only meaningful with the full text limit
    summaryIndex.put(t.file, key, JSON.stringify(summary));
  }
  summaries.set(t.file, { key, summary });
  return summary;
}

/** Runs `fn` over `items` with at most `n` in flight. */
async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** Path of a session's main transcript, if there is one. */
export async function transcriptFile(sessionId: string): Promise<string | undefined> {
  if (!isValidSessionId(sessionId)) return undefined;
  return (await listTranscriptFiles()).find((f) => f.sessionId === sessionId)?.file;
}

/** mtime:size per session, used by the live watcher to detect transcript changes. */
export async function transcriptFingerprints(): Promise<Map<string, string>> {
  const files = await listTranscriptFiles();
  return new Map(files.map((t) => [t.sessionId, `${t.mtimeMs}:${t.size}`]));
}

function activity(lastMs: number[], now = Date.now()): SessionActivity {
  const last = Math.max(...lastMs.filter(Number.isFinite));
  if (!Number.isFinite(last)) return { live: false };
  return { lastActivityAt: new Date(last).toISOString(), live: now - last < LIVE_WINDOW_MS };
}

export type SessionListItem = SessionSummary &
  SessionActivity & { projectDir?: string; transcriptPath?: string };

export async function listSessions(): Promise<SessionListItem[]> {
  const files = await listTranscriptFiles();
  const live = liveActivity();
  // At most two transcripts are parsed at a time, each streamed with tiny text limits.
  const items: SessionListItem[] = await mapLimit(files, 2, async (t) => ({
      ...(await summaryOf(t)),
      ...activity([t.mtimeMs, Date.parse(live.get(t.sessionId) ?? "")]),
      projectDir: t.projectDir,
      transcriptPath: t.file,
    }));
  // Sessions only known from hooks so far (transcript not found).
  const known = new Set(files.map((t) => t.sessionId));
  for (const [id, last] of live) {
    if (known.has(id)) continue;
    const s = await getSession(id);
    if (s) items.push({ ...s.summary, ...activity([Date.parse(last)]) });
  }
  return items.sort((a, b) =>
    (b.lastActivityAt ?? b.endedAt ?? "").localeCompare(a.lastActivityAt ?? a.endedAt ?? ""),
  );
}

export async function getSession(id: string): Promise<(ParsedSession & SessionActivity) | undefined> {
  if (!isValidSessionId(id)) return undefined;
  const t = (await listTranscriptFiles()).find((f) => f.sessionId === id);
  const live = liveEvents(id).map((r) => r.event);
  const lastLive = Date.parse(liveActivity().get(id) ?? "");
  if (t) {
    const parsed = await load(t);
    if (!live.length) return { ...parsed, ...activity([t.mtimeMs]) };
    const events = mergeLiveEvents(parsed.events, live);
    return {
      events,
      summary: { ...summarize(id, events, metaOf(parsed.summary)) },
      ...activity([t.mtimeMs, lastLive]),
    };
  }
  if (!live.length) return undefined;
  const events = sortEvents(live);
  return { events, summary: summarize(id, events, {}), ...activity([lastLive]) };
}

/** Recovers the transcript metadata summarize() needs from an existing summary. */
function metaOf(s: SessionSummary) {
  return {
    customTitle: s.title,
    costUsd: s.costUsd,
    cwd: s.cwd,
    gitBranch: s.gitBranch,
    agentVersion: s.agentVersion,
  };
}
