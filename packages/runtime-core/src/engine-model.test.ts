import { expect, it } from "vitest";
import { validClaudeModelId, validConversationModelId } from "./engine-model.js";
it("reuses Claude format without making a directory whitelist or restricting explicit Codex IDs", () => {
  expect(validClaudeModelId("claude-custom-explicit")).toBe(true);
  expect(validClaudeModelId("claude-fable-5[1m]")).toBe(true);
  expect(validClaudeModelId("custom/invalid")).toBe(false);
  for (const model of ["custom/provider/model", "custom-explicit-model", "provider:model[1m]"])
    expect(validConversationModelId("codex", model)).toBe(true);
  for (const model of ["", " padded ", "newline\n", "x".repeat(1001)])
    expect(validConversationModelId("codex", model)).toBe(false);
});
