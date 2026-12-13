import type { TokenUsage } from "./schema";

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

export const totalTokens = (u: TokenUsage) => u.input + u.output + u.cacheRead + u.cacheCreation;

export function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return "–";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** "+mm:ss" / "+h:mm:ss" offset from session start. */
export function formatOffset(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `+${h}:${mm}:${ss}` : `+${mm}:${ss}`;
}

export function formatDate(iso?: string): string {
  if (!iso) return "–";
  return new Date(iso).toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function projectName(cwd?: string): string {
  if (!cwd) return "unbekannt";
  return cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;
}

/** One-line description of a tool call's input. */
export function toolInputSummary(input: unknown): string {
  if (input == null || typeof input !== "object") return String(input ?? "");
  const i = input as Record<string, unknown>;
  for (const key of ["command", "file_path", "notebook_path", "pattern", "description", "query", "url", "skill", "prompt"]) {
    if (typeof i[key] === "string") return i[key] as string;
  }
  return JSON.stringify(input);
}

export function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} Zeichen gekürzt)` : s;
}
