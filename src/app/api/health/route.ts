import { buildInfo } from "@/lib/build-info";

/** Used by the CLI to detect an already running dashboard (and whether it is the same build). */
export async function GET() {
  return Response.json({ app: "javamark-agent-dashboard", ok: true, ...buildInfo() });
}
