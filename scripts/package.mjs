import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const plans = {
  desktop: {
    entry: "apps/desktop/dist/main.js",
    sources: ["apps/desktop", "apps/server/src/runtime", "apps/web/src/workbench"],
    runtimeEntry: "apps/server/dist/runtime/cli.js",
    uiEntry: "apps/web/dist/desktop.html",
    targetSystems: ["Linux", "macOS"],
    capability: "Existing Electron workbench; distribution packaging is not implemented.",
  },
  server: {
    distributionPreference: "single-executable",
    technicalPrototype: {
      platform: "linux-x64",
      build: "pnpm prototype:server --node ABSOLUTE_NODE --output ABSOLUTE_FILE",
      scope: "SEA prototype; not a release package",
    },
    entry: "apps/server/dist/runtime/cli.js",
    sources: ["apps/server/src/runtime"],
    capability: "Runtime CLI with explicit direct HTTP origin; installation packaging is not implemented.",
  },
  dashboard: {
    distributionPreference: "single-executable",
    technicalPrototype: {
      platform: "linux-x64",
      build: "pnpm prototype:dashboard --node ABSOLUTE_NODE --output ABSOLUTE_FILE",
      scope: "CLI help smoke only; WebUI assets are not embedded or verified",
    },
    plannedAccess: ["direct-http", "user-https-reverse-proxy"],
    entry: "apps/dashboard/dist/cli.js",
    sources: ["apps/dashboard", "apps/web/src/workbench"],
    capability:
      "Authenticated source CLI and shared browser workbench implemented with explicit direct HTTP/HTTPS reverse-proxy access. SEA WebUI assets and release installer are not implemented.",
  },
};
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.info(
    "Usage: node scripts/package.mjs <desktop|server|dashboard> [--plan]\nOnly explicit --plan succeeds; no installer or archive is produced.",
  );
} else if (
  args.length < 1 ||
  args.length > 2 ||
  !Object.hasOwn(plans, args[0]) ||
  (args.length === 2 && args[1] !== "--plan")
) {
  console.error("Choose one package target and optional --plan; no other options are supported.");
  process.exitCode = 2;
} else if (args[1] !== "--plan") {
  console.error(
    `Packaging ${args[0]} is not implemented. Use --plan to inspect its boundary; no artifact was created.`,
  );
  process.exitCode = 2;
} else {
  console.info(
    JSON.stringify(
      {
        target: args[0],
        status: "not_implemented",
        root,
        build: `pnpm build:${args[0]}`,
        ...plans[args[0]],
        targetArchitectures: ["linux-x64", "darwin-arm64"],
        excluded: ["legacy Bridge", "reference Demo", "user data"],
        unresolved: ["format", "minimum OS versions", "bundled dependencies", "signing"],
        artifactCreated: false,
      },
      null,
      2,
    ),
  );
}
