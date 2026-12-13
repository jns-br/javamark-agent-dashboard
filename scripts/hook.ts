#!/usr/bin/env node
/**
 * Claude Code hook that forwards every hook payload to agent-replay.
 *
 * Claude Code passes the hook payload as JSON on stdin. This script POSTs it to
 * AGENT_REPLAY_URL (default http://127.0.0.1:3000/api/events) and always exits 0,
 * so a stopped dashboard never blocks or slows down the agent (1.5 s timeout).
 *
 * Runs directly with Node >= 23.6 (native TypeScript type stripping), no build step.
 */
const url = process.env.AGENT_REPLAY_URL ?? "http://127.0.0.1:3000/api/events";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const body = await readStdin();
  if (!body.trim()) return;
  await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    signal: AbortSignal.timeout(1500),
  });
}

main()
  .catch(() => {
    /* dashboard not running: ignore */
  })
  .finally(() => process.exit(0));
