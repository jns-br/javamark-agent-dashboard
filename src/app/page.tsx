import { Suspense } from "react";
import { getSession, listSessions } from "@/lib/claude/store";
import { formatDate, projectName } from "@/lib/format";
import { SessionList } from "@/components/SessionList";
import { SessionOverview } from "@/components/SessionOverview";
import { Timeline } from "@/components/Timeline";
import { LiveBadge, LiveUpdates } from "@/components/LiveUpdates";
import { FlowReplay } from "@/components/FlowReplay";
import { buildFlowGraph } from "@/lib/graph";

type SearchParams = PageProps<"/">["searchParams"];

async function selectedFrom(searchParams: SearchParams) {
  const sp = await searchParams;
  const sessions = await listSessions();
  const selectedId = (typeof sp.s === "string" ? sp.s : undefined) ?? sessions[0]?.id;
  return { sessions, selectedId };
}

async function Sidebar({ searchParams }: { searchParams: SearchParams }) {
  const { sessions, selectedId } = await selectedFrom(searchParams);
  return (
    <>
      <p className="px-4 pt-2 text-xs text-zinc-500">{sessions.length} Claude Code Sessions</p>
      <SessionList sessions={sessions} selectedId={selectedId} />
    </>
  );
}

async function Detail({ searchParams }: { searchParams: SearchParams }) {
  const { selectedId } = await selectedFrom(searchParams);
  const session = selectedId ? await getSession(selectedId) : undefined;
  if (!session) {
    return <div className="grid h-full place-items-center text-zinc-500">Keine Session ausgewählt.</div>;
  }
  const s = session.summary;
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-8 py-6">
      <header>
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          {session.live && <LiveBadge />}
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-300">{projectName(s.cwd)}</span>
          {s.gitBranch && <span className="font-mono">⎇ {s.gitBranch}</span>}
          <span>{formatDate(s.startedAt)}</span>
          {s.models.length > 0 && <span>· {s.models.join(", ")}</span>}
          {s.agentVersion && <span>· Claude Code {s.agentVersion}</span>}
        </div>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-50">{s.title}</h2>
        <p className="mt-1 font-mono text-xs text-zinc-600">{s.id}</p>
      </header>
      <section>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">
          Flow · Prompt → Agent → Tools → Dateien
        </h3>
        <FlowReplay key={s.id} sessionId={s.id} graph={buildFlowGraph(session.events, s.cwd)} />
      </section>
      <SessionOverview s={s} />
      <section>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">Timeline</h3>
        <Timeline events={session.events} />
      </section>
    </div>
  );
}

const Loading = ({ label }: { label: string }) => (
  <div className="animate-pulse p-6 text-sm text-zinc-600">{label}</div>
);

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <div className="flex h-screen">
      <aside className="flex w-80 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950">
        <header className="border-b border-zinc-800 px-4 py-4">
          <h1 className="text-lg font-semibold tracking-tight">
            <span className="text-zinc-500">javamark</span> agent<span className="text-violet-400">·</span>dashboard
          </h1>
          <p className="text-xs text-zinc-500">Was macht mein Coding Agent?</p>
          <div className="mt-2">
            <LiveUpdates />
          </div>
        </header>
        <div className="flex-1 overflow-y-auto">
          <Suspense fallback={<Loading label="Sessions werden geladen…" />}>
            <Sidebar searchParams={searchParams} />
          </Suspense>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto">
        <Suspense fallback={<Loading label="Session wird geladen…" />}>
          <Detail searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  );
}
