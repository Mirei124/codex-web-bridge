import { spawn } from "node:child_process";

if (process.argv[2] === "resist") {
  process.on("SIGTERM", () => {});
  process.stdout.write("ready\n");
  setInterval(() => {}, 1000);
} else {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  child.once("spawn", () => {
    process.stdout.write(JSON.stringify({ childPid: child.pid }) + "\n");
    // The app-server can exit before a misbehaving MCP child closes its inherited pipes.
    process.exit(0);
  });
}
