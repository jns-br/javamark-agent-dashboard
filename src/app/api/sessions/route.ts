import { listSessions } from "@/lib/claude/store";

export async function GET() {
  const sessions = await listSessions();
  return Response.json({ sessions });
}
