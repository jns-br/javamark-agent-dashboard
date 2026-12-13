"use client";

import { useEffect, useState } from "react";
import type { NodeDetails, DetailEvent } from "@/lib/node-details";
import { formatDuration, formatTokens, toolInputSummary } from "@/lib/format";

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; data: NodeDetails };

const KIND_TITLE = { prompt: "Prompt", agent: "Agent", tool: "Tool", subagent: "Subagent", file: "Datei", turn: "Turn" } as const;

function Block({ label, children, tone = "zinc" }: { label: string; children: React.ReactNode; tone?: string }) {
  return (
    <div className="space-y-1">
      <div className={`text-[10px] font-semibold uppercase tracking-wide text-${tone}-400`}>{label}</div>
      {children}
    </div>
  );
}

const Pre = ({ children, error }: { children: React.ReactNode; error?: boolean }) => (
  <pre
    className={`max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg p-2.5 font-mono text-[11px] ${
      error ? "bg-red-950/40 text-red-200" : "bg-black/40 text-zinc-300"
    }`}
  >
    {children}
  </pre>
);

function EventItem({ e, onJump }: { e: DetailEvent; onJump: (id: string) => void }) {
  const jump = (
    <button onClick={() => onJump(e.id)} className="text-[10px] text-zinc-500 hover:text-violet-300">
      in Timeline ↗
    </button>
  );
  switch (e.kind) {
    case "user_prompt":
      return (
        <Block label="Prompt" tone="sky">
          <Pre>{e.text}</Pre>
          {jump}
        </Block>
      );
    case "assistant_message":
      return (
        <Block label="Antwort" tone="violet">
          <p className="whitespace-pre-wrap text-sm text-zinc-200">{e.text}</p>
          {jump}
        </Block>
      );
    case "thinking":
      return (
        <details className="text-sm text-zinc-500">
          <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-wide">Denkschritt</summary>
          <p className="mt-1 whitespace-pre-wrap italic">{e.text}</p>
        </details>
      );
    case "tool_call":
      return (
        <details className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5" open={false}>
          <summary className="flex cursor-pointer items-baseline gap-2 text-xs">
            <span className="font-mono font-semibold text-amber-200">{e.name}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-zinc-400">{toolInputSummary(e.input)}</span>
            <span className="shrink-0 font-mono text-zinc-500">
              {e.isError && <span className="mr-1 text-red-400">Fehler</span>}
              {e.output === undefined ? "läuft…" : formatDuration(e.durationMs)}
            </span>
          </summary>
          <div className="mt-2 space-y-2">
            <Block label="Input">
              <Pre>{JSON.stringify(e.input, null, 2)}</Pre>
            </Block>
            {e.output !== undefined && (
              <Block label="Output">
                <Pre error={e.isError}>{e.output || "(keine Ausgabe)"}</Pre>
              </Block>
            )}
            {jump}
          </div>
        </details>
      );
    case "subagent":
      return (
        <Block label={`Auftrag · ${e.subagentType ?? "Subagent"}`} tone="pink">
          {e.description && <p className="text-sm text-pink-100">{e.description}</p>}
          {e.prompt && <Pre>{e.prompt}</Pre>}
        </Block>
      );
    case "file_change":
      return (
        <Block label={`${e.operation} · +${e.linesAdded ?? 0} −${e.linesRemoved ?? 0}`} tone="emerald">
          {e.diffHtml ? (
            <div
              className="max-h-[28rem] overflow-auto rounded-lg border border-zinc-800 text-[11px] [&_pre]:!bg-black/40 [&_pre]:p-2.5"
              dangerouslySetInnerHTML={{ __html: e.diffHtml }}
            />
          ) : (
            <p className="text-xs text-zinc-500">Kein Diff verfügbar.</p>
          )}
          {jump}
        </Block>
      );
    default:
      return null;
  }
}

export function NodeDetailPanel({
  sessionId,
  nodeId,
  onClose,
  onJump,
}: {
  sessionId: string;
  nodeId: string;
  onClose: () => void;
  onJump: (eventId: string) => void;
}) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [prevKey, setPrevKey] = useState(`${sessionId}/${nodeId}`);
  if (prevKey !== `${sessionId}/${nodeId}`) {
    setPrevKey(`${sessionId}/${nodeId}`);
    setState({ status: "loading" });
  }

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/sessions/${sessionId}/nodes/${encodeURIComponent(nodeId)}`, { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText);
        return r.json() as Promise<NodeDetails>;
      })
      .then((data) => setState({ status: "ok", data }))
      .catch((err: Error) => {
        if (err.name !== "AbortError") setState({ status: "error", message: err.message });
      });
    return () => ctrl.abort();
  }, [sessionId, nodeId]);

  const data = state.status === "ok" ? state.data : undefined;
  const calls = data?.events.filter((e) => e.kind === "tool_call") ?? [];
  // Subagents: the Task call's output is the subagent's result.
  const isSub = data?.node.kind === "subagent";

  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[min(440px,90%)] flex-col border-l border-zinc-800 bg-zinc-950/95 shadow-2xl backdrop-blur">
      <header className="flex items-start gap-2 border-b border-zinc-800 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            {data ? KIND_TITLE[data.node.kind] : "…"}
            {data && data.node.hits.length > 1 && ` · ${data.node.hits.length}×`}
            {data && data.node.errors > 0 && <span className="text-red-400"> · {data.node.errors} Fehler</span>}
          </div>
          <h4 className="truncate text-sm font-semibold text-zinc-100" title={data?.node.sublabel ?? data?.node.label}>
            {data?.node.kind === "file" ? data.node.sublabel : (data?.node.label ?? nodeId)}
          </h4>
        </div>
        <button
          onClick={onClose}
          className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          aria-label="Details schließen"
          title="Schließen (Esc)"
        >
          ✕
        </button>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {state.status === "loading" && <p className="animate-pulse text-sm text-zinc-500">Lade Details…</p>}
        {state.status === "error" && <p className="text-sm text-red-400">Fehler: {state.message}</p>}
        {data?.tokens && (
          <div className="grid grid-cols-4 gap-2 text-center font-mono text-[11px]">
            {(
              [
                ["Input", data.tokens.input],
                ["Output", data.tokens.output],
                ["Cache r", data.tokens.cacheRead],
                ["Cache w", data.tokens.cacheCreation],
              ] as const
            ).map(([l, v]) => (
              <div key={l} className="rounded-md bg-zinc-900 px-1 py-1.5">
                <div className="text-zinc-100">{formatTokens(v)}</div>
                <div className="text-[9px] text-zinc-500">{l}</div>
              </div>
            ))}
          </div>
        )}
        {data && !isSub && calls.length > 1 && (
          <p className="text-xs text-zinc-500">
            {calls.length} Aufrufe · {formatDuration(calls.reduce((a, c) => a + (c.kind === "tool_call" ? c.durationMs ?? 0 : 0), 0))} gesamt
          </p>
        )}
        {data?.events.map((e) =>
          isSub && e.kind === "tool_call" ? (
            <Block key={e.id} label="Ergebnis" tone="pink">
              <Pre error={e.isError}>{e.output ?? "läuft…"}</Pre>
            </Block>
          ) : (
            <EventItem key={`${e.kind}:${e.id}`} e={e} onJump={onJump} />
          ),
        )}
        {data && data.events.length === 0 && <p className="text-sm text-zinc-500">Keine Details.</p>}
      </div>
    </aside>
  );
}
