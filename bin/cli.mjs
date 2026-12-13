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
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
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

/**
 * Next.js can't build an app that lives inside node_modules (where npx installs
 * packages). In that case the app sources are copied to the data folder, linked to
 * the installed dependencies, and built there.
 */
function appDirectory() {
  const parent = path.dirname(root);
  if (path.basename(parent) !== "node_modules") return root;
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const dir = path.join(home, "app", version);
  if (args.includes("--rebuild") || !existsSync(path.join(dir, ".next", "BUILD_ID"))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const f of ["src", "public", "package.json", "next.config.ts", "tsconfig.json", "next-env.d.ts"]) {
      if (existsSync(path.join(root, f))) cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
    }
    symlinkSync(parent, path.join(dir, "node_modules"), "junction");
  }
  // Turbopack only resolves files below its root: use the common ancestor.
  const a = dir.split(path.sep);
  const b = parent.split(path.sep);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  env.AGENT_DASHBOARD_TURBO_ROOT = a.slice(0, i).join(path.sep) || path.sep;
  return dir;
}
const appDir = appDirectory();

if (args.includes("--rebuild") || !existsSync(path.join(appDir, ".next", "BUILD_ID"))) {
  console.log("▸ Building the dashboard (first run only, ~30 s)…");
  const r = spawnSync(process.execPath, [nextBin, "build"], { cwd: appDir, env, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

console.log(`▸ Starting on ${url}`);
const server = spawn(process.execPath, [nextBin, "start", "-H", host, "-p", String(port)], {
  cwd: appDir,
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
