"use client";

import "@xyflow/react/dist/style.css";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  useReactFlow,
} from "@xyflow/react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { layoutFlow, type FlowGraph, type FlowNode, type FlowNodeKind } from "@/lib/graph";
import { formatOffset } from "@/lib/format";
import { NodeDetailPanel } from "./NodeDetailPanel";
import { ParticleLayer, type ParticleEdge } from "./ParticleLayer";

type NodeData = Record<string, unknown> & FlowNode & { visible: boolean; active: boolean; count: number; picked: boolean; wow: boolean; onCollapse?: () => void };
type FlowRFNode = Node<NodeData, "agentNode">;

const KIND_STYLE: Record<FlowNodeKind, { ring: string; bg: string; text: string; icon: string; glow: string }> = {
  prompt: { ring: "border-sky-500/60", bg: "bg-sky-950/70", text: "text-sky-200", icon: "❯", glow: "rgba(56,189,248,.55)" },
  agent: { ring: "border-violet-500/60", bg: "bg-violet-950/70", text: "text-violet-200", icon: "✦", glow: "rgba(167,139,250,.55)" },
  tool: { ring: "border-amber-500/60", bg: "bg-amber-950/60", text: "text-amber-200", icon: "⚙", glow: "rgba(251,191,36,.55)" },
  subagent: { ring: "border-pink-500/60", bg: "bg-pink-950/60", text: "text-pink-200", icon: "⑂", glow: "rgba(244,114,182,.55)" },
  file: { ring: "border-emerald-500/60", bg: "bg-emerald-950/60", text: "text-emerald-200", icon: "▤", glow: "rgba(52,211,153,.55)" },
  turn: { ring: "border-zinc-600 border-dashed", bg: "bg-zinc-900/80", text: "text-zinc-200", icon: "⊞", glow: "rgba(167,139,250,.45)" },
};

function AgentNode({ data }: NodeProps<FlowRFNode>) {
  const st = KIND_STYLE[data.kind];
  return (
    <AnimatePresence>
      {data.visible && (
        <motion.div
          initial={{ opacity: 0, scale: 0.6, y: 8 }}
          animate={{
            opacity: 1,
            scale: data.active && data.wow ? [1, 1.06, 1] : 1,
            y: 0,
            boxShadow: data.active ? `0 0 28px 4px ${st.glow}` : "0 0 0 0 rgba(0,0,0,0)",
          }}
          exit={{ opacity: 0, scale: 0.6 }}
          transition={
            data.active && data.wow
              ? { scale: { duration: 1.1, repeat: Infinity, ease: "easeInOut" }, default: { type: "spring", stiffness: 320, damping: 24 } }
              : { type: "spring", stiffness: 320, damping: 24 }
          }
          className={`w-56 cursor-pointer rounded-xl border ${st.ring} ${st.bg} px-3 py-2 backdrop-blur transition-[outline] ${
            data.picked ? "outline outline-2 outline-offset-2 outline-white/80" : "hover:outline hover:outline-1 hover:outline-white/30"
          }`}
          title={data.sublabel ?? data.label}
        >
          <Handle type="target" position={Position.Left} className="!h-1.5 !w-1.5 !border-0 !bg-zinc-500" />
          <div className="flex items-center gap-2">
            <span className={`${st.text} text-sm`}>{st.icon}</span>
            <span className={`truncate text-xs font-semibold ${st.text}`}>{data.label}</span>
            {data.count > 1 && (
              <motion.span
                key={data.count}
                initial={{ scale: 1.6 }}
                animate={{ scale: 1 }}
                className="ml-auto rounded-full bg-black/40 px-1.5 font-mono text-[10px] text-zinc-200"
              >
                ×{data.count}
              </motion.span>
            )}
            {data.errors > 0 && <span className="font-mono text-[10px] text-red-400">{data.errors}✕</span>}
            {data.onCollapse && (
              <button
                onClick={(ev) => {
                  ev.stopPropagation();
                  data.onCollapse?.();
                }}
                className="nodrag ml-auto rounded px-1 text-[11px] leading-none text-zinc-400 hover:bg-black/40 hover:text-zinc-100"
                title="Turn einklappen"
                aria-label="Turn einklappen"
              >
                ⊟
              </button>
            )}
          </div>
          {data.sublabel && data.kind !== "file" && (
            <div className="mt-0.5 truncate text-[10px] text-zinc-400">{data.sublabel}</div>
          )}
          <Handle type="source" position={Position.Right} className="!h-1.5 !w-1.5 !border-0 !bg-zinc-500" />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const nodeTypes = { agentNode: AgentNode };

const GLOW_COLOR: Record<FlowNodeKind, string> = {
  prompt: "rgba(56,189,248,0.9)",
  agent: "rgba(167,139,250,0.9)",
  tool: "rgba(251,191,36,0.9)",
  subagent: "rgba(244,114,182,0.9)",
  file: "rgba(52,211,153,0.9)",
  turn: "rgba(167,139,250,0.9)",
};

/** Wow mode (particles, pulsing): remembered per browser, off for prefers-reduced-motion. */
function useWowMode(): [boolean, (v: boolean) => void, boolean] {
  const [state, setState] = useState<{ wow: boolean; reduced: boolean }>({ wow: false, reduced: false });
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const read = () => {
      const stored = window.localStorage.getItem("wow-mode");
      setState({ reduced: mq.matches, wow: !mq.matches && stored !== "off" });
    };
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, []);
  const set = useCallback((v: boolean) => {
    window.localStorage.setItem("wow-mode", v ? "on" : "off");
    setState((s) => ({ ...s, wow: v && !s.reduced }));
  }, []);
  return [state.wow, set, state.reduced];
}

/** Keeps the most recently touched node in view (follows the replay). */
function FollowCamera({
  target,
  enabled,
  fullscreen,
}: {
  target?: { x: number; y: number };
  enabled: boolean;
  fullscreen: boolean;
}) {
  const { setCenter, fitView } = useReactFlow();
  const x = target?.x;
  const y = target?.y;
  useEffect(() => {
    if (!enabled || x === undefined || y === undefined) return;
    void setCenter(Math.max(x, 450) + 112, y + 24, { zoom: fullscreen ? 0.9 : 0.75, duration: 450 });
  }, [enabled, x, y, setCenter, fullscreen]);
  // Entering/leaving fullscreen without follow: show the whole graph in the new size.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (enabled) return;
    const id = setTimeout(() => void fitView({ padding: 0.1, duration: 350 }), 60);
    return () => clearTimeout(id);
  }, [fullscreen, enabled, fitView]);
  return null;
}

/** Fullscreen via the Fullscreen API, falling back to a fixed overlay. */
function useFullscreen() {
  const ref = useRef<HTMLDivElement>(null);
  const [native, setNative] = useState(false);
  const [overlay, setOverlay] = useState(false);

  useEffect(() => {
    const onChange = () => setNative(document.fullscreenElement === ref.current && ref.current !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggle = useCallback(async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (overlay) {
      setOverlay(false);
      return;
    }
    const el = ref.current;
    if (el?.requestFullscreen && document.fullscreenEnabled) {
      // Some embedded browsers accept the request but never enter fullscreen
      // (or never settle the promise): wait briefly, then fall back to the overlay.
      await Promise.race([el.requestFullscreen().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
      if (document.fullscreenElement === el) return;
    }
    setOverlay(true);
  }, [overlay]);

  const exitOverlay = useCallback(() => setOverlay(false), []);
  return { ref, active: native || overlay, overlay, toggle, exitOverlay };
}
const SPEEDS = [1, 2, 4, 8];

/** Long sessions start with all but the last few turns collapsed. */
const KEEP_OPEN = 3;
const COLLAPSE_FROM = 6;
const defaultCollapsed = (turns: number) =>
  new Set(turns > COLLAPSE_FROM ? Array.from({ length: turns - KEEP_OPEN }, (_, i) => i) : []);

export function FlowReplay({ graph: rawGraph, sessionId }: { graph: FlowGraph; sessionId: string }) {
  const [collapsed, setCollapsed] = useState<Set<number>>(() => defaultCollapsed(rawGraph.turns));
  // New turns arriving live: keep older ones collapsed when the session gets long.
  const [prevTurns, setPrevTurns] = useState(rawGraph.turns);
  if (prevTurns !== rawGraph.turns) {
    setPrevTurns(rawGraph.turns);
    if (rawGraph.turns > COLLAPSE_FROM) {
      setCollapsed((c) => new Set([...c, ...Array.from({ length: Math.max(0, rawGraph.turns - KEEP_OPEN) }, (_, i) => i).filter((t) => t >= prevTurns - KEEP_OPEN)]));
    }
  }
  const graph = useMemo(() => layoutFlow(rawGraph, collapsed), [rawGraph, collapsed]);
  const toggleTurn = useCallback(
    (turn: number) =>
      setCollapsed((c) => {
        const next = new Set(c);
        if (next.has(turn)) next.delete(turn);
        else next.add(turn);
        return next;
      }),
    [],
  );
  const last = graph.steps.length - 1;
  const [step, setStep] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [picked, setPicked] = useState<string>();
  const [wow, setWow, reducedMotion] = useWowMode();

  // Keep showing the newest state when live updates add steps, unless replaying.
  const [prevLast, setPrevLast] = useState(last);
  if (prevLast !== last) {
    setPrevLast(last);
    if (!playing && step === prevLast) setStep(last);
  }

  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => {
      setStep(Math.min(last, step + 1));
      if (step + 1 >= last) setPlaying(false);
    }, 450 / speed);
    return () => clearTimeout(id);
  }, [playing, step, last, speed]);

  const cursor = graph.steps[Math.max(0, step)] ?? 0;
  const prevCursor = graph.steps[Math.max(0, step - 1)] ?? -1;

  const nodes: FlowRFNode[] = useMemo(
    () =>
      graph.nodes.map((n) => {
        const count = n.hits.filter((h) => h <= cursor).length;
        const active = playing || step < last ? n.appearAt === cursor || n.hits.some((h) => h > prevCursor && h <= cursor) : false;
        return {
          id: n.id,
          type: "agentNode",
          position: { x: n.x, y: n.y },
          data: {
            ...n,
            visible: n.appearAt <= cursor,
            active,
            count,
            picked: n.id === picked,
            wow,
            onCollapse: n.kind === "prompt" && n.turn !== undefined ? () => toggleTurn(n.turn!) : undefined,
          },
          draggable: false,
          selectable: false,
        };
      }),
    [graph.nodes, cursor, prevCursor, playing, step, last, picked, wow, toggleTurn],
  );

  // Node touched last at the current cursor: camera focus.
  const focus = useMemo(() => {
    let best: FlowNode | undefined;
    let bestT = -1;
    for (const n of graph.nodes) {
      const t = Math.max(n.appearAt <= cursor ? n.appearAt : -1, ...n.hits.filter((h) => h <= cursor));
      if (t > bestT || (t === bestT && best && n.x > best.x)) {
        best = n;
        bestT = t;
      }
    }
    return best;
  }, [graph.nodes, cursor]);
  const [follow, setFollow] = useState(true);
  const { ref: fsRef, active: isFull, overlay, toggle: toggleFullscreen, exitOverlay } = useFullscreen();

  // F toggles fullscreen, Esc leaves the overlay fallback (native fullscreen handles Esc itself).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.isContentEditable || ["TEXTAREA", "SELECT"].includes(t.tagName) ||
        (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range"));
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === "Escape") {
        // Esc closes the detail panel first, then the overlay fallback.
        if (picked) setPicked(undefined);
        else if (overlay) exitOverlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleFullscreen, exitOverlay, overlay, picked]);

  const jumpToTimeline = useCallback(
    async (eventId: string) => {
      if (isFull) await toggleFullscreen();
      setTimeout(() => {
        const el = document.getElementById(`ev-${eventId}`);
        if (!el) return;
        el.closest("details")?.setAttribute("open", "");
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        el.classList.add("bg-violet-500/10");
        setTimeout(() => el.classList.remove("bg-violet-500/10"), 2000);
      }, 80);
    },
    [isFull, toggleFullscreen],
  );

  const edges: Edge[] = useMemo(() => {
    const visible = new Set(nodes.filter((n) => n.data.visible).map((n) => n.id));
    const active = new Set(nodes.filter((n) => n.data.active).map((n) => n.id));
    return graph.edges
      .filter((e) => e.appearAt <= cursor && visible.has(e.source) && visible.has(e.target))
      .map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        animated: active.has(e.target),
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: active.has(e.target) ? "#a78bfa" : "#52525b" },
        style: { stroke: active.has(e.target) ? "#a78bfa" : "#3f3f46", strokeWidth: active.has(e.target) ? 2 : 1.25 },
      }));
  }, [graph.edges, nodes, cursor]);

  const particleEdges: ParticleEdge[] = useMemo(() => {
    if (!wow) return [];
    const byId = new Map(nodes.map((n) => [n.id, n.data]));
    return edges.map((e) => {
      const target = byId.get(e.target);
      return {
        id: e.id,
        weight: 1 + Math.log2(1 + (target?.count ?? 0)),
        active: !!target?.active,
        color: GLOW_COLOR[target?.kind ?? "agent"],
      };
    });
  }, [wow, nodes, edges]);

  if (!graph.nodes.length) return <p className="text-sm text-zinc-500">Noch keine Aktivität.</p>;

  return (
    <div
      ref={fsRef}
      className={`flex flex-col overflow-hidden bg-zinc-950 ${
        isFull ? "h-full w-full" : "rounded-xl border border-zinc-800"
      } ${overlay ? "fixed inset-0 z-50 h-screen w-screen" : ""}`}
    >
      <div className={`relative ${isFull ? "min-h-0 flex-1" : "h-[520px]"}`}>
        <button
          onClick={() => void toggleFullscreen()}
          className="absolute right-3 top-3 z-10 rounded-md border border-zinc-700 bg-zinc-900/80 px-2 py-1 text-xs text-zinc-300 backdrop-blur hover:bg-zinc-800 hover:text-zinc-100"
          title={isFull ? "Vollbild beenden (F / Esc)" : "Vollbild (F)"}
          aria-label={isFull ? "Vollbild beenden" : "Vollbild"}
        >
          {isFull ? "⤡ Beenden" : "⤢ Vollbild"}
        </button>
        <ReactFlow<FlowRFNode, Edge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          minZoom={0.1}
          panOnScroll
          onMoveStart={(e) => {
            if (e) setFollow(false); // user interaction (not programmatic)
          }}
          forceColorMode="dark"
          nodesConnectable={false}
          onNodeClick={(_, n) => {
            if (n.data.kind === "turn" && n.data.turn !== undefined) {
              toggleTurn(n.data.turn);
              return;
            }
            setPicked((p) => (p === n.id ? undefined : n.id));
          }}
          onPaneClick={() => setPicked(undefined)}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#27272a" />
          <Controls showInteractive={false} />
          <MiniMap
            position="bottom-right"
            pannable
            zoomable
            bgColor="#09090b"
            maskColor="rgba(9,9,11,0.7)"
            nodeColor={(n) => GLOW_COLOR[(n.data as NodeData).kind]}
            nodeStrokeWidth={0}
            style={{ width: 150, height: 100, borderRadius: 8, border: "1px solid #27272a", marginBottom: 28 }}
          />
          <FollowCamera target={focus} enabled={follow} fullscreen={isFull} />
          {wow && <ParticleLayer edges={particleEdges} />}
        </ReactFlow>
        {picked && (
          <NodeDetailPanel
            sessionId={sessionId}
            nodeId={picked}
            onClose={() => setPicked(undefined)}
            onJump={jumpToTimeline}
          />
        )}
      </div>
      <div className="flex items-center gap-3 border-t border-zinc-800 px-4 py-2.5">
        <button
          onClick={() => {
            if (playing) setPlaying(false);
            else {
              if (step >= last) setStep(0);
              setFollow(true);
              setPlaying(true);
            }
          }}
          className="rounded-md bg-violet-500/20 px-3 py-1 text-xs font-semibold text-violet-200 hover:bg-violet-500/30"
        >
          {playing ? "❚❚ Pause" : step >= last ? "▶ Replay" : "▶ Weiter"}
        </button>
        <input
          type="range"
          min={0}
          max={last}
          value={step}
          onChange={(e) => {
            setPlaying(false);
            setStep(Number(e.target.value));
          }}
          className="flex-1 accent-violet-500"
          aria-label="Replay-Position"
        />
        {graph.turns > 1 && (
          <button
            onClick={() =>
              setCollapsed((c) =>
                c.size >= graph.turns ? new Set() : new Set(Array.from({ length: graph.turns }, (_, i) => i)),
              )
            }
            className="rounded px-2 py-0.5 text-[10px] text-zinc-400 hover:text-zinc-200"
            title="Alle Turns ein- oder ausklappen"
          >
            {collapsed.size >= graph.turns ? "⊞ alle" : "⊟ alle"}
          </button>
        )}
        <button
          onClick={() => setWow(!wow)}
          disabled={reducedMotion}
          className={`rounded px-2 py-0.5 text-[10px] disabled:opacity-40 ${wow ? "bg-violet-500/30 text-violet-100" : "text-zinc-500 hover:text-zinc-300"}`}
          title={reducedMotion ? "Deaktiviert: System bevorzugt reduzierte Bewegung" : "Wow-Modus: Partikel und Puls"}
        >
          ✦ wow
        </button>
        <button
          onClick={() => setFollow((f) => !f)}
          className={`rounded px-2 py-0.5 text-[10px] ${follow ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}
          title="Kamera folgt der Aktivität"
        >
          ◎ folgen
        </button>
        <span className="w-28 text-right font-mono text-[11px] text-zinc-400">
          {formatOffset(cursor)} / {formatOffset(graph.durationMs)}
        </span>
        <div className="flex gap-1">
          {SPEEDS.map((s) => (
            <button
              key={s}
              onClick={() => setSpeed(s)}
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                s === speed ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
