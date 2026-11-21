import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { claudeEnvironment, redactClaude } from "../src/environment.js";

it.each(["api-key", "bearer"] as const)("isolates %s credentials and preserves the explicit 1m model", (kind) => {
  const homeDirectory = mkdtempSync(join(tmpdir(), "cwb-claude-auth-"));
  try {
    const launch = {
      homeDirectory,
      environment: {
        ANTHROPIC_API_KEY: "inherited-key",
        ANTHROPIC_AUTH_TOKEN: "inherited-token",
        ALIAS: "selected-secret",
      },
      model: "claude-fable-5[1m]",
      baseUrl: "http://127.0.0.1:9911",
      authentication: { kind, key: "selected-secret" },
    };
    const env = claudeEnvironment(launch);
    expect(env.ANTHROPIC_API_KEY).toBe(kind === "api-key" ? "selected-secret" : undefined);
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(kind === "bearer" ? "selected-secret" : undefined);
    expect(env.ALIAS).toBeUndefined();
    expect(redactClaude("echo selected-secret", launch)).toBe("echo [REDACTED]");
    expect(() => claudeEnvironment({ ...launch, model: "claude-fable-5[anything]" })).toThrow("Invalid Claude model");
  } finally {
    rmSync(homeDirectory, { recursive: true, force: true });
  }
});
