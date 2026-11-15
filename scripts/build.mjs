import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const args = process.argv.slice(2);
const targets = {
  desktop: ["@cwb/server...", "@cwb/desktop...", "@cwb/web"],
  server: ["@cwb/server..."],
  dashboard: ["@cwb/dashboard...", "@cwb/desktop-contracts...", "@cwb/web"],
};
if (args.length === 1 && args[0] === "--help") {
  console.info(
    "Usage: node scripts/build.mjs <desktop|server|dashboard>\nBuilds source outputs only; does not create an installer.",
  );
} else if (args.length !== 1 || !Object.hasOwn(targets, args[0])) {
  console.error("Choose exactly one build target: desktop, server or dashboard.");
  process.exitCode = 2;
} else {
  const result = spawnSync(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    [...targets[args[0]].flatMap((name) => ["--filter", name]), "build"],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      stdio: "inherit",
    },
  );
  if (result.error) {
    console.error(result.error.message);
    process.exitCode = 1;
  } else process.exitCode = result.status ?? 1;
}
