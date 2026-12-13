"use client";

import { useViewportStore } from "@xyflow/react";
import { useEffect, useRef } from "react";

export interface ParticleEdge {
  id: string;
  /** Relative activity, ~1 (quiet) .. 8 (busy): controls particle count. */
  weight: number;
  active: boolean;
  color: string;
}

interface CachedPath {
  el: SVGPathElement;
  len: number;
}

const SPRITE_SIZE = 32;

function makeSprite(color: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = SPRITE_SIZE;
  const g = c.getContext("2d")!;
  const r = SPRITE_SIZE / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, color);
  grad.addColorStop(0.55, color.replace(/[\d.]+\)$/, "0.35)"));
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return c;
}

/**
 * Canvas layer that streams glowing particles along the rendered React Flow edges.
 * One canvas + requestAnimationFrame, no per-particle DOM. Positions come from the
 * real SVG edge paths (getPointAtLength), mapped through the current viewport.
 */
export function ParticleLayer({ edges }: { edges: ParticleEdge[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const transform = useViewportStore((s) => s.transform);
  const transformRef = useRef(transform);
  const edgesRef = useRef(edges);

  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);
  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const sprites = new Map<string, HTMLCanvasElement>();
    const paths = new Map<string, CachedPath | null>();
    let raf = 0;
    let lastPathScan = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const root = canvas.closest(".react-flow");
    const pathFor = (id: string, now: number): CachedPath | null => {
      // Re-resolve DOM paths periodically: edges appear/disappear during replay.
      if (now - lastPathScan > 500) {
        paths.clear();
        lastPathScan = now;
      }
      if (paths.has(id)) return paths.get(id)!;
      const el = root?.querySelector<SVGPathElement>(
        `.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`,
      );
      const cached = el ? { el, len: el.getTotalLength() } : null;
      paths.set(id, cached);
      return cached;
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const { width, height } = canvas.getBoundingClientRect();
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = "lighter";
      const [tx, ty, zoom] = transformRef.current;
      const t = now / 1000;

      for (const e of edgesRef.current) {
        const p = pathFor(e.id, now);
        if (!p || p.len < 1) continue;
        let sprite = sprites.get(e.color);
        if (!sprite) sprites.set(e.color, (sprite = makeSprite(e.color)));
        const count = Math.max(1, Math.min(8, Math.round(e.weight * (e.active ? 1.5 : 1))));
        const speed = (e.active ? 0.9 : 0.22) * (220 / Math.max(120, p.len));
        const size = (e.active ? 26 : 16) * Math.max(0.6, Math.min(1.3, zoom));
        ctx.globalAlpha = e.active ? 1 : 0.8;
        for (let i = 0; i < count; i++) {
          const phase = (t * speed + i / count + (e.id.length % 7) * 0.13) % 1;
          const pt = p.el.getPointAtLength(phase * p.len);
          const x = pt.x * zoom + tx;
          const y = pt.y * zoom + ty;
          if (x < -20 || y < -20 || x > width + 20 || y > height + 20) continue;
          ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 z-[4] h-full w-full" aria-hidden />;
}
