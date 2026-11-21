import { statSync } from "node:fs";
import { join } from "node:path";
import type { PrimarySourcePurpose } from "@cwb/desktop-contracts";

/** Only Electron-local engine file pickers use this home; attached Servers choose on their own machine. */
export function nativeSourceStartDirectory(purpose: PrimarySourcePurpose, home: string): string | undefined {
  const directory = ["codex-config", "codex-auth", "codex-mcp"].includes(purpose)
    ? join(home, ".codex")
    : purpose === "claude-config"
      ? join(home, ".claude")
      : purpose === "claude-mcp"
        ? home
        : undefined;
  if (!directory || directory === home) return directory;
  try {
    return statSync(directory).isDirectory() ? directory : home;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return home;
    throw error;
  }
}
