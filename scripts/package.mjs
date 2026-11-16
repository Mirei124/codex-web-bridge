import { packageDesktop } from "./package-desktop.mjs";
import { packageDashboard } from "./package-dashboard.mjs";
import { packageServer } from "./package-server.mjs";
const args = process.argv.slice(2);
if (["server", "dashboard", "desktop"].includes(args[0])) {
  try {
    await { server: packageServer, dashboard: packageDashboard, desktop: packageDesktop }[args[0]](args.slice(1));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
} else if (args.length === 1 && args[0] === "--help") {
  console.info(
    "Usage: node scripts/package.mjs <desktop|server|dashboard> [--plan]\nServer and Dashboard support explicit linux-x64 single-executable builds. Desktop supports an explicit linux-x64 AppImage build. No system installer is produced.",
  );
} else {
  console.error("Choose server, dashboard or desktop and its explicit package options; use --help.");
  process.exitCode = 2;
}
