import { expect, it } from "vitest";
import type { Conversation, StoredExecution } from "@cwb/runtime-core";
import { effectiveConfiguration, freezeEffectivePreferences } from "./effective.js";
import type { CodexConfiguration, ClaudeConfiguration } from "../engine-configuration/types.js";
const profile: CodexConfiguration = Object.freeze({
  id: "profile",
  revision: 4,
  engine: "codex",
  name: "Original",
  model: "profile-model",
  reasoningEffort: "high",
  baseUrl: "http://127.0.0.1:1/v1",
  authentication: Object.freeze({ kind: "api-key", key: "controlled-key" }),
});
const execution: StoredExecution = {
  id: "e",
  conversationId: "c",
  agentId: "a",
  input: "text",
  status: "queued",
  attempts: 0,
};
const conversation: Conversation = { id: "c", agentId: "a", cwd: "/tmp" };
it("distinguishes profile inheritance from explicit engine-default without changing profile/reference/auth", () => {
  const inherited = freezeEffectivePreferences(profile, execution, conversation);
  expect(inherited).toEqual({ model: "profile-model", reasoningEffort: "high", preferencesRevision: 0 });
  const selected = freezeEffectivePreferences(profile, execution, {
    ...conversation,
    executionPreferences: { revision: 1, model: "explicit-model", reasoningEffort: "engine-default" },
  });
  const frozen = {
    ...execution,
    configuration: { id: profile.id, revision: profile.revision },
    effectivePreferences: selected,
  };
  const overlay = effectiveConfiguration(profile, frozen);
  expect(overlay.model).toBe("explicit-model");
  expect(overlay.reasoningEffort).toBeUndefined();
  expect(overlay.authentication).toBe(profile.authentication);
  expect(overlay).toMatchObject({ id: profile.id, revision: profile.revision });
  expect(profile).toMatchObject({ model: "profile-model", reasoningEffort: "high", revision: 4 });
  expect(effectiveConfiguration(profile, { ...frozen, resolvedReasoningEffort: "medium" }).reasoningEffort).toBe(
    "medium",
  );
  expect(() =>
    freezeEffectivePreferences(profile, { ...execution, configuration: { id: profile.id, revision: 4 } }, conversation),
  ).toThrow(/缺少有效选项快照/);
});
it("Claude only overlays model and rejects any concrete or default effort without pretending SDK support", () => {
  const claude: ClaudeConfiguration = {
    id: "claude",
    revision: 1,
    engine: "claude",
    name: "Original",
    model: "profile-model",
    baseUrl: "http://127.0.0.1:1",
    authentication: { kind: "api-key", key: "controlled-key" },
  };
  const value = {
    ...conversation,
    executionPreferences: { revision: 2, model: "claude-explicit-model", reasoningEffort: null },
  };
  const frozen = freezeEffectivePreferences(claude, execution, value);
  expect(frozen).toEqual({ model: "claude-explicit-model", reasoningEffort: null, preferencesRevision: 2 });
  expect(effectiveConfiguration(claude, { ...execution, effectivePreferences: frozen })).toMatchObject({
    model: "claude-explicit-model",
    authentication: claude.authentication,
  });
  for (const effort of ["high", "engine-default"])
    expect(() =>
      freezeEffectivePreferences(claude, execution, {
        ...value,
        executionPreferences: { ...value.executionPreferences, reasoningEffort: effort },
      }),
    ).toThrow(/尚未验证/);
});
