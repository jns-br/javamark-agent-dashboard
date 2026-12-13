import type { NextRequest } from "next/server";
import { ingestHook, liveEvents } from "@/lib/live/store";
import type { HookPayload } from "@/lib/live/hooks";

/** Receives Claude Code hook payloads (see scripts/hook.ts). */
export async function POST(req: NextRequest) {
  let payload: HookPayload;
  try {
    payload = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const event = ingestHook(payload);
  if (!event) {
    return Response.json({ error: "session_id and hook_event_name are required" }, { status: 400 });
  }
  return Response.json({ ok: true, event });
}

/** Lists live events, optionally filtered: ?sessionId=…&since=<ISO timestamp> */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const events = liveEvents(sp.get("sessionId") ?? undefined, sp.get("since") ?? undefined);
  return Response.json({ events });
}
