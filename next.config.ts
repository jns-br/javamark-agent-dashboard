import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // Set by bin/cli.mjs when the app is built outside its node_modules (npx).
    ...(process.env.AGENT_DASHBOARD_TURBO_ROOT ? { root: process.env.AGENT_DASHBOARD_TURBO_ROOT } : {}),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
