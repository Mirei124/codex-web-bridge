import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { checkDevelopmentNode } from "./dev-preflight.mjs";
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const nodeExecutable = process.env.CWB_NODE_EXECUTABLE ?? process.execPath;
try {
  checkDevelopmentNode(nodeExecutable);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const electron = process.env.CWB_ELECTRON_EXECUTABLE ?? require("electron");
const child = spawn(
  electron,
  [fileURLToPath(new URL("..", import.meta.url)), ...process.argv.slice(2).filter((arg) => arg !== "--")],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CWB_NODE_EXECUTABLE: nodeExecutable },
  },
);
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
