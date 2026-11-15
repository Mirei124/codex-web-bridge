import { isAbsolute, resolve } from "node:path";
import { isSea } from "node:sea";

export type ApplicationEntry =
  | { readonly kind: "node-script"; readonly executable: string; readonly script: string }
  | { readonly kind: "single-executable"; readonly executable: string };

/** Runtime identity comes from Node, never an environment switch supplied to a child. */
export function currentApplicationEntry(): ApplicationEntry {
  if (isSea()) return { kind: "single-executable", executable: process.execPath };
  if (!process.argv[1]) throw new Error("Node script entry is missing");
  return { kind: "node-script", executable: process.execPath, script: resolve(process.argv[1]) };
}

/** SEA keeps argv[1] equal to its executable; it must not be forwarded as a script. */
export function applicationCommand(entry: ApplicationEntry, args: readonly string[]) {
  if (!isAbsolute(entry.executable) || entry.executable.includes("\0"))
    throw new Error("Application executable must be an absolute path");
  if (entry.kind === "node-script" && (!isAbsolute(entry.script) || entry.script.includes("\0")))
    throw new Error("Application script must be an absolute path");
  return {
    program: entry.executable,
    args: entry.kind === "node-script" ? [entry.script, ...args] : [...args],
  };
}
