import pkg from "../../package.json";

/** Version and build of the running dashboard (set by the CLI; "dev" otherwise). */
export function buildInfo() {
  const version = process.env.AGENT_DASHBOARD_VERSION ?? pkg.version;
  const commit = process.env.AGENT_DASHBOARD_COMMIT;
  const build = process.env.AGENT_DASHBOARD_BUILD;
  const label = `v${version}${commit ? ` · ${commit}` : ""}${build ? ` · build ${build.slice(0, 7)}` : " · dev"}`;
  return { version, commit, build, label };
}
