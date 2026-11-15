import { constants } from "node:fs";
import { copyFile, chmod, lstat } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { buildSea } from "./sea/build.mjs";
const args = process.argv.slice(2);
const help =
  "Usage: node scripts/build-sea.mjs --target server|dashboard --node ABSOLUTE_NODE --output ABSOLUTE_FILE\nLinux x64 technical prototype only; no installer or macOS artifact is produced.";
if (args.length === 1 && args[0] === "--help") {
  console.info(help);
  process.exit(0);
}
const values = new Map();
for (let i = 0; i < args.length; i += 2) {
  if (!["--target", "--node", "--output"].includes(args[i]) || !args[i + 1] || values.has(args[i])) throw Error(help);
  values.set(args[i], args[i + 1]);
}
const target = values.get("--target"),
  node = values.get("--node"),
  output = values.get("--output");
if (
  !["server", "dashboard"].includes(target) ||
  !node ||
  !output ||
  !isAbsolute(node) ||
  !isAbsolute(output) ||
  values.size !== 3
)
  throw Error(help);
if (process.platform !== "linux" || process.arch !== "x64")
  throw Error("This prototype builder supports only linux-x64");
try {
  await lstat(output);
  throw Error("Output already exists; choose a new prototype path");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const parent = await lstat(dirname(output));
if (!parent.isDirectory() || parent.isSymbolicLink()) throw Error("Output parent must be a real directory");
const { binary, report } = await buildSea({ target, node });
await copyFile(binary, output, constants.COPYFILE_EXCL);
await chmod(output, 0o700);
console.info(JSON.stringify({ ...report, binary: output }, null, 2));
