import type { SessionEvent } from "@/lib/schema";
import { formatDuration, formatOffset, toolInputSummary, truncate } from "@/lib/format";
import { DiffView } from "./DiffView";

const STYLE: Record<string, { label: string; dot: string; text: string }> = {
  session_start: { label: "Start", dot: "bg-zinc-500", text: "text-zinc-400" },
  user_prompt: { label: "Prompt", dot: "bg-sky-400", text: "text-sky-300" },
  assistant_message: { label: "Agent", dot: "bg-violet-400", text: "text-violet-300" },
  thinking: { label: "Denkt", dot: "bg-zinc-600", text: "text-zinc-500" },
  tool_call: { label: "Tool", dot: "bg-amber-400", text: "text-amber-300" },
  file_change: { label: "Datei", dot: "bg-emerald-400", text: "text-emerald-300" },
  subagent: { label: "Subagent", dot: "bg-pink-400", text: "text-pink-300" },
  system: { label: "System", dot: "bg-zinc-600", text: "text-zinc-500" },
};

/** Long texts start collapsed so the timeline stays scannable. */
function LongText({ text, className }: { text: string; className: string }) {
  if (text.length <= 600) return <p className={`whitespace-pre-wrap ${className}`}>{text}</p>;
  return (
    <details className={className}>
      <summary className="cursor-pointer whitespace-pre-wrap">
        {text.slice(0, 400)}… <span className="text-xs text-zinc-500">({text.length} Zeichen, aufklappen)</span>
      </summary>
      <p className="mt-1 whitespace-pre-wrap">{truncate(text.slice(400), 8000)}</p>
    </details>
  );
}

function Body({ e }: { e: SessionEvent }) {
  switch (e.kind) {
    case "session_start":
      return <span className="font-mono text-xs text-zinc-500">{e.cwd} {e.gitBranch && `· ${e.gitBranch}`}</span>;
    case "user_prompt":
      return <LongText text={e.text} className="text-sm text-zinc-100" />;
    case "assistant_message":
      return <LongText text={e.text} className="text-sm text-zinc-300" />;
    case "thinking":
      return (
        <details className="text-sm text-zinc-500">
          <summary className="cursor-pointer italic">{e.text.slice(0, 120)}…</summary>
          <p className="mt-1 whitespace-pre-wrap">{truncate(e.text, 6000)}</p>
        </details>
      );
    case "tool_call":
      return (
        <details className="group text-sm">
          <summary className="flex cursor-pointer items-baseline gap-2">
            <span className="font-mono font-semibold text-amber-200">{e.name}</span>
            <span className="truncate font-mono text-xs text-zinc-400">{toolInputSummary(e.input).slice(0, 160)}</span>
            <span className="ml-auto shrink-0 font-mono text-xs text-zinc-500">
              {e.isError && <span className="mr-2 text-red-400">Fehler</span>}
              {e.output === undefined ? "läuft…" : formatDuration(e.durationMs)}
            </span>
          </summary>
          <div className="mt-2 grid gap-2">
            <pre className="max-h-64 overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-300">
              {truncate(JSON.stringify(e.input, null, 2), 4000)}
            </pre>
            {e.output !== undefined && (
              <pre
                className={`max-h-80 overflow-auto rounded-lg p-3 font-mono text-xs ${
                  e.isError ? "bg-red-950/40 text-red-200" : "bg-zinc-950 text-zinc-400"
                }`}
              >
                {truncate(e.output, 6000) || "(keine Ausgabe)"}
              </pre>
            )}
          </div>
        </details>
      );
    case "file_change": {
      const head = (
        <span className="font-mono text-sm text-emerald-200">
          {e.operation} {e.path}{" "}
          {e.linesAdded !== undefined && (
            <>
              <span className="text-emerald-400">+{e.linesAdded}</span>{" "}
              <span className="text-red-400">−{e.linesRemoved}</span>
            </>
          )}
        </span>
      );
      if (!e.diff) return head;
      return (
        <details>
          <summary className="cursor-pointer">{head}</summary>
          <div className="mt-2">
            <DiffView diff={e.diff} />
          </div>
        </details>
      );
    }
    case "subagent":
      return (
        <span className="text-sm text-pink-200">
          <span className="font-mono">{e.subagentType ?? "agent"}</span> · {e.description}
        </span>
      );
    case "system":
      return (
        <span className="text-xs text-zinc-500">
          {e.subtype}
          {e.durationMs !== undefined && ` · ${formatDuration(e.durationMs)}`}
          {e.text && ` · ${e.text.slice(0, 200)}`}
        </span>
      );
    default:
      return null;
  }
}

export function Timeline({ events }: { events: SessionEvent[] }) {
  const visible = events.filter((e) => e.kind !== "token_usage");
  const start = visible.length ? Date.parse(visible[0].timestamp) : 0;
  return (
    <ol className="relative border-l border-zinc-800 pl-6">
      {visible.map((e) => {
        const st = STYLE[e.kind];
        return (
          <li key={`${e.kind}:${e.id}`} id={`ev-${e.id}`} className="relative scroll-mt-6 py-2 transition-colors">
            <span className={`absolute -left-[29px] top-3.5 h-2.5 w-2.5 rounded-full ring-4 ring-zinc-950 ${st.dot}`} />
            <div className="flex items-baseline gap-3">
              <span className="w-16 shrink-0 font-mono text-[11px] text-zinc-600">
                {formatOffset(Date.parse(e.timestamp) - start)}
              </span>
              <span className={`w-16 shrink-0 text-[11px] font-semibold uppercase tracking-wide ${st.text}`}>
                {st.label}
              </span>
              <div className="min-w-0 flex-1">
                {e.origin === "hook" && (
                  <span className="mr-2 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                    hook
                  </span>
                )}
                {e.agentId && (
                  <span className="mr-2 rounded bg-pink-500/15 px-1.5 py-0.5 font-mono text-[10px] text-pink-300">
                    {e.agentId}
                  </span>
                )}
                <Body e={e} />
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
