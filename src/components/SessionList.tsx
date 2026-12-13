import Link from "next/link";
import { LiveBadge } from "./LiveUpdates";
import type { SessionListItem } from "@/lib/claude/store";
import { formatDate, formatDuration, formatTokens, projectName, totalTokens } from "@/lib/format";

export function SessionList({ sessions, selectedId }: { sessions: SessionListItem[]; selectedId?: string }) {
  return (
    <nav className="flex flex-col gap-1 p-2">
      {sessions.map((s) => {
        const active = s.id === selectedId;
        return (
          <Link
            key={s.id}
            href={`/?s=${s.id}`}
            className={`group rounded-lg border px-3 py-2.5 transition-colors ${
              active
                ? "border-violet-500/50 bg-violet-500/10"
                : "border-transparent hover:border-zinc-800 hover:bg-zinc-900"
            }`}
          >
            <div className="flex items-start gap-2">
              <div className="line-clamp-2 flex-1 text-sm font-medium text-zinc-100">{s.title}</div>
              {s.live && <LiveBadge />}
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-zinc-500">
              <span className="truncate rounded bg-zinc-800/80 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
                {projectName(s.cwd)}
              </span>
              <span className="shrink-0">{formatDate(s.startedAt)}</span>
            </div>
            <div className="mt-1.5 flex gap-3 font-mono text-[11px] text-zinc-500">
              <span title="Tokens gesamt">◆ {formatTokens(totalTokens(s.tokens))}</span>
              <span title="Tool-Calls">⚙ {s.toolCallCount}</span>
              <span title="Dauer">◷ {formatDuration(s.durationMs)}</span>
            </div>
          </Link>
        );
      })}
      {sessions.length === 0 && (
        <p className="p-4 text-sm text-zinc-500">Keine Transcripts in ~/.claude/projects gefunden.</p>
      )}
    </nav>
  );
}
