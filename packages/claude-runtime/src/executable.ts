import { access, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
/** Resolve only absolute PATH entries; no shell evaluation or user configuration is read. */
export async function resolveClaudeExecutable(command = "claude"): Promise<string> {
  const candidates = isAbsolute(command)
    ? [command]
    : (process.env.PATH ?? "")
        .split(delimiter)
        .filter(isAbsolute)
        .map((directory) => join(directory, command));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return await realpath(candidate);
    } catch {
      /* Continue discovery. */
    }
  }
  throw new Error("Claude executable was not found; provide an absolute executable path");
}
