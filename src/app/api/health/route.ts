/** Used by the CLI to detect an already running dashboard. */
export async function GET() {
  return Response.json({ app: "javamark-agent-dashboard", ok: true });
}
