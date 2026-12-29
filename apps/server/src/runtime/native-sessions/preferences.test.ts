import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { selectNativePreferences } from "./preferences.js";

it("freezes safe preferences for the exact native association and rereads them explicitly", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns09-")));
  const store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const runtime = new RuntimeService({ store, agentDataDirectory: join(root, "managed") });
  try {
    const source = {
      engine: "codex" as const,
      deviceId: runtime.nativeSessions.deviceId,
      environmentId: "a".repeat(64),
    };
    const nativeId = "native-original";
    const summary = { nativeId, cwd: root, archived: false, title: "Test", firstPrompt: "", provider: "original" };
    vi.spyOn(runtime.nativeHistory, "readAssociated").mockResolvedValue({
      session: summary,
      turns: [],
      nativePreferences: { model: "session-model", effort: "high", provider: "original" },
    });
    const defaultRead = vi.spyOn(runtime.nativeHistory, "readDefaults").mockResolvedValue({
      model: "latest-default",
      provider: "different-default",
      effort: "low",
      endpointFingerprint: "a".repeat(64),
    });
    const proof = await runtime.nativeSessions.confirmDiscovered({
      ...source,
      instanceId: runtime.instanceId,
      nativeId,
      cwd: root,
      kind: "top-level",
    });
    const { associationId } = runtime.nativeSessions.associate({
      source,
      requestId: "associate",
      projectId: null,
      proof,
    });
    const target = { source, associationId };
    const view = await runtime.nativePreferences.refresh(target);
    expect(view.defaults).toMatchObject({ model: "latest-default", effort: "low", provider: "different-default" });
    expect(view.session).toMatchObject({ model: "session-model", effort: "high", provider: "original" });
    const changed = { model: "edited-default", effort: "medium", endpointFingerprint: "b".repeat(64) };
    defaultRead.mockResolvedValue(changed);
    expect(() => runtime.nativePreferences.select(target, view.session, changed)).toThrow(/接口来源已改变/);
    expect(JSON.stringify(runtime.nativePreferences.read(target))).not.toContain("a".repeat(64));
    expect(runtime.nativePreferences.read(target).defaults?.model).toBe("latest-default");
    expect((await runtime.nativePreferences.refresh(target)).defaults?.model).toBe("edited-default");
    expect(runtime.nativePreferences.select(target, view.session, changed)).toEqual({
      model: "session-model",
      effort: "high",
      provider: "original",
    });
    expect(() => runtime.nativePreferences.read({ ...target, source: { ...source, deviceId: "other" } })).toThrow();
  } finally {
    await runtime.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("does not reuse a different Provider's reasoning default even for the same model", () => {
  const defaults = { provider: "new-provider", model: "same-model", effort: "high" };
  const original = { provider: "old-provider", model: "same-model" };
  expect(selectNativePreferences(defaults, original)).toEqual({
    ...original,
    effort: undefined,
  });
  expect(selectNativePreferences(defaults, { provider: original.provider })).toEqual({
    provider: original.provider,
    model: undefined,
    effort: undefined,
  });
  expect(selectNativePreferences({ provider: defaults.provider, effort: "high" }, original)).toEqual({
    ...original,
    effort: undefined,
  });
  expect(selectNativePreferences({ ...defaults, provider: original.provider }, original)).toEqual({
    ...original,
    effort: "high",
  });
});
