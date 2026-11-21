import { it, expect } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeSourceStartDirectory } from "./native-source-dialog.js";
it("starts native engine pickers in their purpose directory with a navigable same-user fallback", () => {
  const home = mkdtempSync(join(tmpdir(), "cwb-native-start-"));
  try {
    expect(nativeSourceStartDirectory("codex-auth", home)).toBe(home);
    mkdirSync(join(home, ".codex"));
    mkdirSync(join(home, ".claude"));
    for (const purpose of ["codex-config", "codex-auth", "codex-mcp"] as const)
      expect(nativeSourceStartDirectory(purpose, home)).toBe(join(home, ".codex"));
    expect(nativeSourceStartDirectory("claude-config", home)).toBe(join(home, ".claude"));
    expect(nativeSourceStartDirectory("claude-mcp", home)).toBe(home);
    for (const purpose of ["cwd", "skill", "server-package", "ssh-identity"] as const)
      expect(nativeSourceStartDirectory(purpose, home)).toBeUndefined();
    rmSync(join(home, ".claude"), { recursive: true });
    writeFileSync(join(home, ".claude"), "not a directory");
    expect(nativeSourceStartDirectory("claude-config", home)).toBe(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
