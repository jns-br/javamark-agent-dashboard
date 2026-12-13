import { getSession } from "@/lib/claude/store";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const session = await getSession(id);
  if (!session) return Response.json({ error: "session not found" }, { status: 404 });
  return Response.json(session);
}
