import { expect, it } from "vitest";
import { validExecutionPreferences, validSaveExecutionPreferences } from "./execution-preferences.js";
it("requires a complete credential-free pair and accepts explicit directory-independent custom models", () => {
  expect(validExecutionPreferences({ model: "custom/model-not-in-catalog", reasoningEffort: "high" })).toBe(true);
  expect(validExecutionPreferences({ model: null, reasoningEffort: "engine-default" })).toBe(true);
  for (const value of [
    { model: "x" },
    { reasoningEffort: null },
    { model: "", reasoningEffort: null },
    { model: " x ", reasoningEffort: null },
    { model: "x\n", reasoningEffort: null },
    { model: "x", reasoningEffort: "invented" },
    { model: "x", reasoningEffort: null, authentication: "secret" },
  ])
    expect(validExecutionPreferences(value)).toBe(false);
});
it("strictly validates identity and revision without coercion or unsupported fields", () => {
  const valid = {
    id: "request",
    conversationId: "conversation",
    expectedRevision: 0,
    model: null,
    reasoningEffort: null,
  };
  expect(validSaveExecutionPreferences(valid)).toBe(true);
  for (const patch of [
    { id: "" },
    { expectedRevision: -1 },
    { expectedRevision: "0" },
    { expectedRevision: Infinity },
    { engine: "claude" },
    { agentId: "other" },
    { model: undefined },
  ])
    expect(validSaveExecutionPreferences({ ...valid, ...patch })).toBe(false);
});
