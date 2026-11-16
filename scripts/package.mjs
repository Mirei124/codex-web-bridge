import { packageDashboard } from "./package-dashboard.mjs";
import { packageServer } from "./package-server.mjs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url));
const plans = {
  desktop: {
    entry: "apps/desktop/dist/main.js",
    sources: ["apps/desktop", "apps/server/src/runtime", "apps/web/src/workbench"],
    runtimeEntry: "apps/server/dist/runtime/cli.js",
    uiEntry: "apps/web/dist/desktop.html",
    targetSystems: ["Linux", "macOS"],
    plannedFormat: { "linux-x64": "AppImage", "darwin-arm64": "DMG" },
    linuxCompatibilityTargets: ["Debian 12+", "Ubuntu 22.04+"],
    bundled: ["Electron 45.2.3", "reviewed standalone Server with Node/SQLite/SDK", "native agent-browser 0.38.2"],
    capability:
      "Private fresh main/preload/UI resources and trusted owned standalone launch implemented; formal AppImage assembly/publication is not implemented.",
  },
};
const args = process.argv.slice(2);
if (args[0] === "server" || args[0] === "dashboard") {
  try {
    await (args[0] === "server" ? packageServer : packageDashboard)(args.slice(1));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
} else if (args.length === 1 && args[0] === "--help") {
  console.info(
    "Usage: node scripts/package.mjs <desktop|server|dashboard> [--plan]\nServer and Dashboard support explicit linux-x64 single-executable builds. Desktop only supports --plan; no installer is produced.",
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
        unresolved: ["AppImage assembly/platform validation/publication", "macOS DMG", "signing"],
        artifactCreated: false,
      },
      null,
      2,
    ),
  );
}
