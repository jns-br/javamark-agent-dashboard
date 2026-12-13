#!/usr/bin/env node
/**
 * javamark-agent-dashboard CLI
 *
 *   npx github:mgoericke/javamark-agent-dashboard [--port 3737] [--no-open]
 *
 * Builds the dashboard on first run (if needed), starts it on 127.0.0.1 and opens
 * the browser. Live hook events are stored in ~/.javamark-agent-dashboard/.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  console.log(`javamark-agent-dashboard: see what your coding agent is doing

Usage: javamark-agent-dashboard [options]

  --port <n>     Port to listen on (default 3737, or $PORT)
  --no-open      Do not open the browser
  --rebuild      Rebuild the app before starting
  -h, --help     Show this help

Data: ~/.javamark-agent-dashboard (override with AGENT_DASHBOARD_HOME)
Transcripts: ~/.claude/projects (override with CLAUDE_PROJECTS_DIR)`);
  process.exit(0);
}

const portArg = args.indexOf("--port");
const port = Number(portArg >= 0 ? args[portArg + 1] : process.env.PORT ?? 3737);
const host = "127.0.0.1";
const url = `http://${host}:${port}`;
const home = process.env.AGENT_DASHBOARD_HOME ?? path.join(os.homedir(), ".javamark-agent-dashboard");
mkdirSync(home, { recursive: true });

const nextBin = require.resolve("next/dist/bin/next");
const env = { ...process.env, AGENT_DASHBOARD_HOME: home, NEXT_TELEMETRY_DISABLED: "1" };

function openBrowser(target) {
  if (args.includes("--no-open")) return;
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const cmdArgs = process.platform === "win32" ? ["/c", "start", "", target] : [target];
  spawn(cmd, cmdArgs, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

async function alreadyRunning() {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(800) });
    const body = await res.json();
    return body?.app === "javamark-agent-dashboard";
  } catch {
    return false;
  }
}

async function waitForServer(timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await alreadyRunning()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

if (await alreadyRunning()) {
  console.log(`▸ Dashboard already running at ${url}`);
  openBrowser(url);
  process.exit(0);
}

if (args.includes("--rebuild") || !existsSync(path.join(root, ".next", "BUILD_ID"))) {
  console.log("▸ Building the dashboard (first run only, ~30 s)…");
  const r = spawnSync(process.execPath, [nextBin, "build"], { cwd: root, env, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

console.log(`▸ Starting on ${url}`);
const server = spawn(process.execPath, [nextBin, "start", "-H", host, "-p", String(port)], {
  cwd: root,
  env,
  stdio: ["ignore", "inherit", "inherit"],
});
server.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.kill(sig));

if (await waitForServer()) {
  console.log(`\n  ✦ javamark agent dashboard: ${url}\n  Live events: install the Claude Code plugin (see README) or keep it transcript-only.\n  Ctrl+C to stop.\n`);
  openBrowser(url);
} else {
  console.error(`Server did not come up on ${url}. Is the port in use? Try --port <n>.`);
}
