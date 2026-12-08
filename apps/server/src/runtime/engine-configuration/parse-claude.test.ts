import { expect, it } from "vitest";
import { parseNativeClaude } from "./parse-claude.js";

it("keeps static Bearer distinct from OAuth and rejects ambiguous or unknown import control", () => {
  const input = { model: "claude-fable-5[1m]", env: { ANTHROPIC_AUTH_TOKEN: "fixture-private-bearer" } };
  expect(parseNativeClaude(JSON.stringify(input)).value).toMatchObject({
    model: input.model,
    authentication: { kind: "bearer", key: input.env.ANTHROPIC_AUTH_TOKEN },
  });
  for (const bad of [
    { ...input, env: { ...input.env, ANTHROPIC_API_KEY: "another-key" } },
    { ...input, env: { CLAUDE_CODE_OAUTH_TOKEN: "fixture-oauth" } },
    { ...input, model: "claude-fable-5[2m]" },
    { ...input, unknownRoutingSetting: true },
    { ...input, env: { ...input.env, ANTHROPIC_DEFAULT_UNKNOWN_MODEL: "routing" } },
    { ...input, env: { ...input.env, ANTHROPIC_MODEL: null } },
    { ...input, env: { ANTHROPIC_AUTH_TOKEN: "bad\nheader" } },
  ])
    expect(parseNativeClaude(JSON.stringify(bad)).preview.supported).toBe(false);
});
