import { packageDesktop } from "./package-desktop.mjs";
import { packageDashboard } from "./package-dashboard.mjs";
import { packageServer } from "./package-server.mjs";
import { packageNative } from "./package-native.mjs";
import { fileURLToPath } from "node:url";
const args = process.argv.slice(2);
const packagers = { server: packageServer, dashboard: packageDashboard, desktop: packageDesktop };
const root = fileURLToPath(new URL("..", import.meta.url));
const simplifiedHelp =
  "Usage: pnpm package:<desktop|server|dashboard> [--platform linux-x64 [mac-arm64]] [--plan]\n" +
  "A single platform builds locally on its native host. With no platform, use this host. Set --output-dir ABS_NEW_DIRECTORY or --cache-dir ABS_DIRECTORY for local builds.\n" +
  "Select linux-x64 mac-arm64 together to dispatch GitHub Actions for the pushed source. Add --plan to list native commands without building or dispatching.";
if (["server", "dashboard", "desktop"].includes(args[0])) {
  try {
    const [component, ...options] = args;
    const explicit = [
      "--target",
      "--node",
      "--electron",
      "--server-package",
      "--browser",
      "--appimagetool",
      "--runtime",
      "--runtime-sources",
    ];
    if (options.length === 1 && options[0] === "--help") {
      console.info(simplifiedHelp);
      await packagers[component](options);
    } else if (
      !options.length ||
      options.includes("--platform") ||
      options.includes("--cache-dir") ||
      (options.includes("--output-dir") && !options.some((value) => explicit.includes(value)))
    ) {
      await packageNative(component, options, packagers, root);
    } else await packagers[component](options);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
} else if (args.length === 1 && args[0] === "--help") {
  console.info(simplifiedHelp);
} else {
  console.error("Choose server, dashboard or desktop and its explicit package options; use --help.");
  process.exitCode = 2;
}
