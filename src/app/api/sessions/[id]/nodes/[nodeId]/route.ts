import { getSession } from "@/lib/claude/store";
import { nodeDetails } from "@/lib/node-details";

/** Details of one flow-graph node: GET /api/sessions/<id>/nodes/<encodeURIComponent(nodeId)> */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; nodeId: string }> }) {
  const { id, nodeId } = await ctx.params;
  const session = await getSession(id);
  if (!session) return Response.json({ error: "session not found" }, { status: 404 });
  const details = await nodeDetails(session.events, decodeURIComponent(nodeId), session.summary.cwd);
  if (!details) return Response.json({ error: "node not found" }, { status: 404 });
  return Response.json(details);
}
