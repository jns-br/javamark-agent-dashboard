import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { liveActivity, liveEvents } from "../live/store";
import { mergeLiveEvents } from "../merge";
import type { ParsedSession, SessionActivity, SessionSummary } from "../schema";
import { buildSession, sortEvents, summarize } from "./parser";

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

async function readSubagents(t: TranscriptFile) {
  const dir = path.join(path.dirname(t.file), t.sessionId, "subagents");
  let names: string[];
  try {
    names = await fs.readdir(/*turbopackIgnore: true*/ dir);
  } catch {
    return [];
  }
  const subs: { agentId: string; text: string }[] = [];
  for (const name of names.filter((n) => n.endsWith(".jsonl")).sort()) {
    const agentId = name.slice(0, -".jsonl".length).replace(/^agent-/, "");
    subs.push({ agentId, text: await fs.readFile(/*turbopackIgnore: true*/ path.join(dir, name), "utf8") });
  }
  return subs;
}

// Parsed sessions are cached per file and re-parsed when the file changes.
const cache = new Map<string, { key: string; session: ParsedSession }>();

async function load(t: TranscriptFile): Promise<ParsedSession> {
  const key = `${t.mtimeMs}:${t.size}`;
  const hit = cache.get(t.file);
  if (hit?.key === key) return hit.session;
  const [text, subs] = await Promise.all([fs.readFile(/*turbopackIgnore: true*/ t.file, "utf8"), readSubagents(t)]);
  const session = buildSession(t.sessionId, text, subs);
  cache.set(t.file, { key, session });
  return session;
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
  const items: SessionListItem[] = await Promise.all(
    files.map(async (t) => ({
      ...(await load(t)).summary,
      ...activity([t.mtimeMs, Date.parse(live.get(t.sessionId) ?? "")]),
      projectDir: t.projectDir,
      transcriptPath: t.file,
    })),
  );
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
