import { it, expect, vi } from "vitest";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { EngineConfigurationsClient } from "./client";
import { makeBridge, deferred } from "../../test-bridge";
const summary: EngineConfigurationSummary = {
  id: "11111111-1111-4111-8111-111111111111",
  revision: 1,
  engine: "codex",
  name: "original",
  model: "model",
  endpointOrigin: "https://provider.test",
  authentication: "api-key",
};
async function fixture() {
  const f = makeBridge(),
    client = new EngineConfigurationsClient(f.bridge);
  f.bridge.engineConfigurations.mockResolvedValue([summary]);
  await client.refresh();
  client.select(summary);
  return { ...f, client };
}
it("keeps private save and delete unknown until a successful read and explicit finish without replay", async () => {
  const f = await fixture();
  f.client.change("name", "draft");
  f.bridge.updateEngineConfiguration.mockRejectedValue(Error("lost"));
  await f.client.save();
  f.bridge.engineConfigurations.mockRejectedValue(Error("offline"));
  await f.client.checkUnknown();
  f.client.finishUnknown();
  await f.client.save();
  expect(f.bridge.updateEngineConfiguration).toHaveBeenCalledOnce();
  expect(f.client.getState().uncertain).toBeDefined();
  f.bridge.engineConfigurations.mockResolvedValue([{ ...summary, revision: 2, name: "draft" }]);
  await f.client.checkUnknown();
  expect(f.client.getState().uncertain).toBeDefined();
  f.client.finishUnknown();
  expect(f.client.getState().draft).toMatchObject({ revision: 2, key: "", baseUrl: "", auth: "keep" });
  f.bridge.deleteEngineConfiguration.mockRejectedValue(Error("lost delete"));
  await f.client.remove();
  await f.client.remove();
  await f.client.checkUnknown();
  expect(f.bridge.deleteEngineConfiguration).toHaveBeenCalledOnce();
  expect(f.client.getState().unknownDelete).toBeDefined();
  f.client.finishUnknown();
  expect(f.client.getState().unknownDelete).toBeUndefined();
});
it("retains post-submit public and private typing when a save completes after unsubscription", async () => {
  const f = await fixture(),
    late = deferred<EngineConfigurationSummary>();
  f.client.change("name", "submitted");
  f.client.change("auth", "api-key");
  f.client.change("key", "old typed key");
  f.bridge.updateEngineConfiguration.mockReturnValue(late.promise);
  const onSaved = vi.fn();
  const saving = f.client.save(undefined, undefined, onSaved),
    unsubscribe = f.client.subscribe(() => {});
  unsubscribe();
  f.client.change("name", "later name");
  f.client.change("key", "later private key");
  f.bridge.engineConfigurations.mockResolvedValue([{ ...summary, revision: 2, name: "submitted" }]);
  late.resolve({ ...summary, revision: 2, name: "submitted" });
  await saving;
  expect(onSaved).not.toHaveBeenCalled();
  expect(f.client.getState().notice).toBe("已保存提交时的配置，当前还有未保存修改。");
  expect(f.client.getState().draft).toMatchObject({
    revision: 2,
    name: "later name",
    key: "later private key",
    auth: "api-key",
  });
  expect(f.bridge.updateEngineConfiguration.mock.calls[0][0]).toMatchObject({
    name: "submitted",
    authentication: { kind: "api-key", key: "old typed key" },
  });
});
it("uses only GET confirmation proof and never projects its original revision over a newer current profile", async () => {
  const f = await fixture(),
    preview = { id: "preview", supported: true, authentication: "api-key" as const, issues: [], exclusions: [] };
  f.client.patch("preview", preview);
  f.bridge.confirmCodexImport.mockRejectedValue(Error("lost"));
  await f.client.confirmImport();
  f.bridge.engineImportReceipt.mockResolvedValue({ engine: "codex", previewId: preview.id, state: "not_found" });
  await f.client.confirmImport();
  expect(f.client.getState().importUnknown).toBe(true);
  expect(f.bridge.confirmCodexImport).toHaveBeenCalledOnce();
  f.bridge.engineImportReceipt.mockResolvedValue({
    engine: "codex",
    previewId: preview.id,
    state: "confirmed",
    reference: { id: summary.id, revision: 1 },
    configuration: summary,
  });
  f.bridge.engineConfigurations.mockResolvedValue([{ ...summary, revision: 3, name: "latest" }]);
  await f.client.checkImport();
  expect(f.client.getState().draft).toMatchObject({ revision: 3, name: "latest" });
  expect(f.client.getState().profiles[0].revision).toBe(3);
  expect(f.bridge.confirmCodexImport).toHaveBeenCalledOnce();
});
it("retains a current higher revision against late old catalogs and marks stale save drafts for comparison", async () => {
  const f = await fixture(),
    old = deferred<EngineConfigurationSummary[]>();
  f.bridge.engineConfigurations.mockReturnValueOnce(old.promise);
  const reading = f.client.refresh();
  f.client.change("name", "saved");
  f.bridge.updateEngineConfiguration.mockResolvedValue({ ...summary, revision: 2, name: "saved" });
  f.bridge.engineConfigurations.mockResolvedValue([{ ...summary, revision: 3, name: "external" }]);
  await f.client.save();
  old.resolve([summary]);
  await reading;
  expect(f.client.getState().profiles[0]).toMatchObject({ revision: 3, name: "external" });
  expect(f.client.getState().latest?.revision).toBe(3);
});
it("recovers auth confirmation from its journal index even when the profile is missing, without posting", async () => {
  const f = await fixture();
  f.client.restoreConfirmation({
    requestId: "r",
    hostId: "h",
    instanceId: "i",
    action: "confirmEngineAuthImport",
    target: summary.id,
    requestHash: "a".repeat(64),
    state: "unknown",
    createdAt: "now",
    updatedAt: "now",
    engineImport: { engine: "codex", previewId: "auth-preview", configurationId: summary.id },
  });
  f.bridge.engineConfigurations.mockResolvedValue([]);
  f.bridge.engineImportReceipt.mockResolvedValue({
    engine: "codex",
    configurationId: summary.id,
    previewId: "auth-preview",
    state: "deleted",
    reference: { id: summary.id, revision: 2 },
  });
  await f.client.checkImport(true);
  expect(f.bridge.confirmChatgptAuthImport).not.toHaveBeenCalled();
  expect(f.bridge.engineImportReceipt).toHaveBeenCalledWith({
    engine: "codex",
    configurationId: summary.id,
    previewId: "auth-preview",
  });
  expect(f.client.getState().authImport).toBeUndefined();
});

it("uses the final projection when a superseded import refresh returns after a newer deletion read", async () => {
  const f = await fixture();
  f.client.select();
  f.client.change("name", "keep manual draft");
  const originalDraft = f.client.getState().draft.id;
  f.client.patch("preview", { id: "preview", supported: true, authentication: "api-key", issues: [], exclusions: [] });
  f.bridge.confirmCodexImport.mockRejectedValue(Error("lost"));
  await f.client.confirmImport();
  f.bridge.engineImportReceipt.mockResolvedValue({
    engine: "codex",
    previewId: "preview",
    state: "confirmed",
    reference: { id: summary.id, revision: 1 },
    configuration: summary,
  });
  const old = deferred<EngineConfigurationSummary[]>();
  f.bridge.engineConfigurations.mockReturnValueOnce(old.promise).mockResolvedValue([]);
  const checking = f.client.checkImport();
  await import("../../test-bridge").then((m) => m.flush());
  await f.client.refresh();
  old.resolve([summary]);
  await checking;
  expect(f.client.getState().profiles).toEqual([]);
  expect(f.client.getState().draft).toMatchObject({ id: originalDraft, name: "keep manual draft" });
});
it("scrubs private draft caches when finishing unknown edits and after known or receipt-proven deletion", async () => {
  const f = await fixture();
  f.client.patch("drafts", {
    [summary.id]: { ...f.client.getState().draft, key: "cached private key", auth: "api-key" },
  });
  f.client.change("name", "edited");
  f.bridge.updateEngineConfiguration.mockRejectedValue(Error("lost"));
  await f.client.save();
  await f.client.checkUnknown();
  f.client.finishUnknown();
  expect(f.client.getState().drafts[summary.id]).toBeUndefined();
  expect(f.client.getState().draft.key).toBe("");
  f.client.patch("drafts", { [summary.id]: { ...f.client.getState().draft, key: "cached private key" } });
  f.bridge.deleteEngineConfiguration.mockResolvedValue(undefined);
  await f.client.remove();
  expect(f.client.getState().drafts[summary.id]).toBeUndefined();
  expect(f.client.getState().profiles).toEqual([]);
  expect(f.client.getState().draft.id).not.toBe(summary.id);
  const second = await fixture();
  second.client.patch("drafts", { [summary.id]: { ...second.client.getState().draft, key: "cached private key" } });
  second.client.patch("authImport", {
    id: summary.id,
    revision: 1,
    preview: { id: "auth", supported: true, authentication: "chatgpt", issues: [], exclusions: [] },
    unknown: true,
  });
  second.bridge.engineImportReceipt.mockResolvedValue({
    engine: "codex",
    configurationId: summary.id,
    previewId: "auth",
    state: "deleted",
    reference: { id: summary.id, revision: 2 },
  });
  await second.client.checkImport(true);
  expect(second.client.getState().drafts[summary.id]).toBeUndefined();
  expect(second.client.getState().draft.id).not.toBe(summary.id);
  expect(second.client.getState().profiles).toEqual([]);
});
it("submits an explicit Claude Bearer credential without converting its kind or model suffix", async () => {
  const f = await fixture();
  f.client.select({
    ...summary,
    id: "22222222-2222-4222-8222-222222222222",
    engine: "claude",
    authentication: "bearer",
    model: "claude-fable-5[1m]",
  });
  f.client.change("auth", "bearer");
  f.client.change("key", "fixture-private-token");
  f.bridge.updateEngineConfiguration.mockResolvedValue({
    ...summary,
    engine: "claude",
    authentication: "bearer",
    revision: 2,
  });
  await f.client.save();
  expect(f.bridge.updateEngineConfiguration.mock.calls[0][0]).toMatchObject({
    engine: "claude",
    model: "claude-fable-5[1m]",
    authentication: { kind: "bearer", key: "fixture-private-token" },
  });
});

it("fills only untouched native paths and preserves cleared auth and unknown confirmation proofs", async () => {
  const f = await fixture();
  f.client.patch("importPaths", { codex: "/typed/config.toml" });
  f.client.patch("authPath", "");
  const defaults = {
    codexConfig: "/default/.codex/config.toml",
    codexAuth: "/default/.codex/auth.json",
    claudeConfig: "/default/.claude/settings.json",
  };
  f.client.applyNativeDefaults(defaults);
  expect(f.client.getState().importPaths).toEqual({ codex: "/typed/config.toml", claude: defaults.claudeConfig });
  expect(f.client.getState().authPath).toBe("");
  f.client.patch("importUnknown", true);
  f.client.patch("preview", {
    id: "original-preview",
    supported: true,
    authentication: "api-key",
    issues: [],
    exclusions: [],
  });
  f.client.applyNativeDefaults({ ...defaults, codexAuth: "/late/auth.json" });
  expect(f.client.getState().preview?.id).toBe("original-preview");
  expect(f.bridge.confirmCodexImport).not.toHaveBeenCalled();
});
it("isolates primary source paths and login targets across instances while retaining unknown proof ownership", async () => {
  const f = await fixture();
  f.client.connectSource({ status: "ready", instanceId: "server-one" });
  await f.client.refresh();
  f.client.select(summary);
  f.client.patch("importPaths", { codex: "/one/config.toml" });
  f.client.patch("authImport", { id: summary.id, revision: 1, path: "/one/auth.json" });
  f.client.patch("preview", { id: "old-read", supported: true, authentication: "api-key", issues: [], exclusions: [] });
  const generation = f.client.sourceGeneration;
  f.client.connectSource({ status: "ready", instanceId: "server-two" });
  expect(f.client.getState().importPaths).toEqual({});
  expect(f.client.getState().preview).toBeUndefined();
  expect(f.client.getState().authImport).toBeUndefined();
  expect(f.client.getState().profiles).toEqual([]);
  expect(f.client.getState().draft.revision).toBeUndefined();
  expect(() => f.client.assertSourceGeneration(generation)).toThrow();
  const preview = {
    id: "original-confirm",
    supported: true,
    authentication: "api-key" as const,
    issues: [],
    exclusions: [],
  };
  f.client.patch("preview", preview);
  f.bridge.confirmCodexImport.mockRejectedValue(Error("ack lost"));
  await f.client.confirmImport();
  expect(f.client.getState().importOriginInstanceId).toBe("server-two");
  f.client.connectSource({ status: "ready", instanceId: "server-three" });
  expect(f.client.getState().preview).toEqual(preview);
  expect(f.client.getState().importUnknown).toBe(true);
  expect(f.client.getState().importOriginInstanceId).toBe("server-two");
  await f.client.confirmImport();
  expect(f.bridge.confirmCodexImport).toHaveBeenCalledOnce();
  expect(f.bridge.engineImportReceipt).toHaveBeenCalledWith({ engine: "codex", previewId: "original-confirm" });
});
it("fences late primary catalog and save responses, retaining the original write for manual review", async () => {
  const f = await fixture();
  f.client.connectSource({ status: "ready", instanceId: "one" });
  await f.client.refresh();
  f.client.select(summary);
  const oldRead = deferred<EngineConfigurationSummary[]>(),
    oldSave = deferred<EngineConfigurationSummary>();
  f.bridge.engineConfigurations.mockReturnValueOnce(oldRead.promise);
  const reading = f.client.refresh();
  f.bridge.updateEngineConfiguration.mockReturnValue(oldSave.promise);
  f.client.change("name", "old server draft");
  const saving = f.client.save();
  f.client.connectSource({ status: "ready", instanceId: "two" });
  oldRead.resolve([{ ...summary, name: "old catalog" }]);
  await expect(reading).rejects.toMatchObject({ statusCode: 409 });
  oldSave.resolve({ ...summary, revision: 2, name: "old server draft" });
  await saving;
  expect(f.client.getState().profiles).toEqual([]);
  expect(f.client.getState().draft.revision).toBeUndefined();
  expect(f.client.getState().uncertain).toMatchObject({ id: summary.id, name: "old server draft" });
  expect(f.client.getState().writeOriginInstanceId).toBe("one");
  await f.client.save();
  expect(f.bridge.updateEngineConfiguration).toHaveBeenCalledOnce();
});
it("clears deleted IDs across primary instances and fences a late delete response", async () => {
  const f = await fixture();
  f.client.connectSource({ status: "ready", instanceId: "one" });
  await f.client.refresh();
  f.client.select(summary);
  await f.client.remove();
  expect(f.client.getState().profiles).toEqual([]);
  f.client.connectSource({ status: "ready", instanceId: "two" });
  await f.client.refresh();
  expect(f.client.getState().profiles).toEqual([summary]);
  f.client.select(summary);
  const deletion = deferred<void>();
  f.bridge.deleteEngineConfiguration.mockReturnValue(deletion.promise);
  const removing = f.client.remove();
  f.client.connectSource({ status: "ready", instanceId: "three" });
  await f.client.refresh();
  deletion.resolve();
  await removing;
  expect(f.client.getState().profiles).toEqual([summary]);
  expect(f.client.getState().unknownDelete).toEqual({ id: summary.id, engine: "codex" });
  expect(f.client.getState().writeOriginInstanceId).toBe("two");
});
it("does not apply a late receipt to the new scope and can manually query the original persistent proof after restart", async () => {
  const f = await fixture();
  f.client.connectSource({ status: "ready", instanceId: "original" });
  const preview = {
    id: "original-preview",
    supported: true,
    authentication: "api-key" as const,
    issues: [],
    exclusions: [],
  };
  f.client.patch("preview", preview);
  f.bridge.confirmCodexImport.mockRejectedValue(Error("lost ack"));
  await f.client.confirmImport();
  const receipt = deferred<Awaited<ReturnType<typeof f.bridge.engineImportReceipt>>>();
  f.bridge.engineImportReceipt.mockReturnValueOnce(receipt.promise);
  const checking = f.client.checkImport();
  f.client.connectSource({ status: "ready", instanceId: "restarted" });
  f.bridge.engineConfigurations.mockResolvedValue([summary]);
  await f.client.refresh();
  receipt.resolve({
    state: "deleted",
    engine: "codex",
    previewId: preview.id,
    reference: { id: summary.id, revision: 1 },
  });
  await checking;
  expect(f.client.getState().profiles).toEqual([summary]);
  expect(f.client.getState().importUnknown).toBe(true);
  expect(f.client.getState().preview).toEqual(preview);
  expect(f.client.getState().importOriginInstanceId).toBe("original");
  f.bridge.engineImportReceipt.mockResolvedValue({ state: "not_found", engine: "codex", previewId: preview.id });
  await f.client.checkImport();
  expect(f.client.getState().importUnknown).toBe(true);
  expect(f.client.getState().notice).toContain("restarted");
  expect(f.client.getState().notice).toContain("original");
  expect(f.bridge.confirmCodexImport).toHaveBeenCalledOnce();
});
it("does not finish an old private write using a public catalog that arrived across a scope change", async () => {
  const f = await fixture();
  f.client.connectSource({ status: "ready", instanceId: "original" });
  await f.client.refresh();
  f.client.select(summary);
  f.bridge.updateEngineConfiguration.mockRejectedValue(Error("lost"));
  await f.client.save();
  const oldRead = deferred<EngineConfigurationSummary[]>();
  f.bridge.engineConfigurations.mockReturnValueOnce(oldRead.promise);
  const checking = f.client.checkUnknown();
  f.client.connectSource({ status: "ready", instanceId: "other" });
  oldRead.resolve([summary]);
  await checking;
  f.client.finishUnknown();
  expect(f.client.getState().unknownChecked).toBe(false);
  expect(f.client.getState().uncertain).toBeDefined();
  expect(f.client.getState().writeOriginInstanceId).toBe("original");
  expect(f.bridge.updateEngineConfiguration).toHaveBeenCalledOnce();
});
it("restores an in-flight confirmation's original instance when its acknowledgement crosses a scope change", async () => {
  const f = await fixture();
  f.client.connectSource({ status: "ready", instanceId: "original" });
  const preview = { id: "in-flight", supported: true, authentication: "api-key" as const, issues: [], exclusions: [] };
  f.client.patch("preview", preview);
  const late = deferred<EngineConfigurationSummary>();
  f.bridge.confirmCodexImport.mockReturnValue(late.promise);
  const confirming = f.client.confirmImport();
  f.client.connectSource({ status: "ready", instanceId: "other" });
  late.resolve(summary);
  await confirming;
  expect(f.client.getState().importUnknown).toBe(true);
  expect(f.client.getState().preview).toEqual(preview);
  expect(f.client.getState().importOriginInstanceId).toBe("original");
  expect(f.client.getState().profiles).toEqual([]);
  expect(f.bridge.confirmCodexImport).toHaveBeenCalledOnce();
});
