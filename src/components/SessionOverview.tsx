import type { SessionSummary } from "@/lib/schema";
import { formatDate, formatDuration, formatTokens, totalTokens } from "@/lib/format";

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-1 whitespace-nowrap font-mono text-2xl text-zinc-50">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">{title}</h3>
      {children}
    </section>
  );
}

const TOKEN_PARTS = [
  { key: "cacheRead", label: "Cache read", color: "bg-sky-500" },
  { key: "cacheCreation", label: "Cache write", color: "bg-indigo-500" },
  { key: "input", label: "Input", color: "bg-emerald-500" },
  { key: "output", label: "Output", color: "bg-amber-500" },
] as const;

export function SessionOverview({ s }: { s: SessionSummary }) {
  const total = totalTokens(s.tokens);
  const tools = Object.entries(s.toolUsage).sort((a, b) => b[1].count - a[1].count);
  const maxTool = Math.max(1, ...tools.map(([, t]) => t.count));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Tokens" value={formatTokens(total)} hint={`${formatTokens(s.tokens.output)} Output`} />
        <Stat label="Tool-Calls" value={String(s.toolCallCount)} hint={`${tools.length} verschiedene Tools`} />
        <Stat
          label="Dauer"
          value={formatDuration(s.durationMs)}
          hint={s.activeDurationMs ? `${formatDuration(s.activeDurationMs)} aktiv` : formatDate(s.startedAt)}
        />
        <Stat label="Prompts" value={String(s.userPromptCount)} hint={`${s.assistantMessageCount} Antworten`} />
        <Stat
          label="Kosten"
          value={s.costUsd !== undefined ? `$${s.costUsd.toFixed(2)}` : "–"}
          hint={s.costUsd !== undefined ? "laut Claude Code" : "nicht im Transcript"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Tokens">
          <div className="flex h-3 overflow-hidden rounded-full bg-zinc-800">
            {TOKEN_PARTS.map((p) => (
              <div
                key={p.key}
                className={p.color}
                style={{ width: `${total ? (s.tokens[p.key] / total) * 100 : 0}%` }}
                title={`${p.label}: ${s.tokens[p.key].toLocaleString("de-DE")}`}
              />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
            {TOKEN_PARTS.map((p) => (
              <span key={p.key} className="flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-sm ${p.color}`} />
                {p.label} <span className="font-mono text-zinc-200">{formatTokens(s.tokens[p.key])}</span>
              </span>
            ))}
          </div>
          <table className="mt-4 w-full text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr>
                <th className="font-normal">Modell</th>
                <th className="text-right font-normal">Input</th>
                <th className="text-right font-normal">Output</th>
                <th className="text-right font-normal">Cache</th>
              </tr>
            </thead>
            <tbody className="font-mono text-zinc-300">
              {Object.entries(s.tokensByModel).map(([model, u]) => (
                <tr key={model} className="border-t border-zinc-800">
                  <td className="py-1.5 text-zinc-200">{model}</td>
                  <td className="text-right">{formatTokens(u.input)}</td>
                  <td className="text-right">{formatTokens(u.output)}</td>
                  <td className="text-right">{formatTokens(u.cacheRead + u.cacheCreation)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <Panel title="Tool-Usage">
          <div className="space-y-1.5">
            {tools.map(([name, t]) => (
              <div key={name} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm">
                <span className="truncate font-mono text-zinc-300" title={name}>
                  {name}
                </span>
                <div className="h-2 rounded-full bg-zinc-800">
                  <div
                    className="h-2 rounded-full bg-gradient-to-r from-amber-500 to-orange-400"
                    style={{ width: `${(t.count / maxTool) * 100}%` }}
                  />
                </div>
                <span className="w-28 text-right font-mono text-xs text-zinc-400">
                  {t.count}× {t.errors > 0 && <span className="text-red-400">{t.errors}✕ </span>}
                  {formatDuration(t.totalDurationMs)}
                </span>
              </div>
            ))}
            {tools.length === 0 && <p className="text-sm text-zinc-500">Keine Tool-Calls.</p>}
          </div>
        </Panel>
      </div>

      {s.filesChanged.length > 0 && (
        <Panel title={`Geänderte Dateien (${s.filesChanged.length})`}>
          <ul className="grid gap-1 font-mono text-xs text-emerald-300 md:grid-cols-2">
            {s.filesChanged.map((f) => (
              <li key={f} className="truncate" title={f}>
                {s.cwd && f.startsWith(s.cwd) ? f.slice(s.cwd.length + 1) : f}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
