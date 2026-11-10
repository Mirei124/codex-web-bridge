import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const electron = process.env.CWB_ELECTRON_EXECUTABLE ?? require("electron");
const child = spawn(
  electron,
  [fileURLToPath(new URL("..", import.meta.url)), ...process.argv.slice(2).filter((arg) => arg !== "--")],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CWB_NODE_EXECUTABLE: process.env.CWB_NODE_EXECUTABLE ?? process.execPath },
  },
);
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
