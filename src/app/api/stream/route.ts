import type { NextRequest } from "next/server";
import { subscribe, type BusMessage } from "@/lib/live/bus";
import { transcriptFingerprints } from "@/lib/claude/store";

/**
 * Server-Sent Events: `live` (new/updated hook event) and `session-updated`
 * (a transcript file changed). Optional ?sessionId= narrows `live` events.
 */
export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? undefined;
  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const unsubscribe = subscribe((msg: BusMessage) => {
        if (msg.type === "live" && sessionId && msg.event.sessionId !== sessionId) return;
        send(msg.type, msg);
      }, transcriptFingerprints);
      const ping = setInterval(() => send("ping", { t: Date.now() }), 15_000);
      send("hello", { t: Date.now() });
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      req.signal.addEventListener("abort", () => cleanup());
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}
