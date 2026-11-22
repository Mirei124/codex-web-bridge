import { it, expect } from "vitest";
import type { EngineConfigurationSummary, RemoteMutationResult } from "@cwb/runtime-core";
import { RemoteEngineConfigurationsAdapter } from "./remote";
import { makeBridge, emptySnapshot, deferred, flush, makeDevicesClient } from "../../test-bridge";
const target = { hostId: "host", instanceId: "instance" },
  summary: EngineConfigurationSummary = {
    id: "profile",
    revision: 1,
    engine: "codex",
    name: "remote",
    model: "model",
    endpointOrigin: "https://provider.test",
    authentication: "api-key",
  };
function fixture() {
  const f = makeBridge(),
    adapter = new RemoteEngineConfigurationsAdapter(
      makeDevicesClient(f.bridge, { hostId: "host", instanceId: "instance" }),
      target,
    );
  adapter.connection(true, 1);
  f.bridge.remoteEngineConfigurations.mockResolvedValue([summary]);
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  return { ...f, adapter, client: adapter.configurations };
}
it("uses dedicated source grants rather than local files or raw paths, and discards them on reconnect", async () => {
  const f = fixture(),
    selection = {
      ...target,
      selectionId: "config-grant",
      kind: "codex-config" as const,
      path: "/remote/config.toml",
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
  expect(() => f.adapter.select({ ...selection, kind: "codex-auth" }, "codex-config", 1)).toThrow();
  f.adapter.select(selection, "codex-config", 1);
  f.bridge.previewRemoteEngineImport.mockResolvedValue({
    id: "preview",
    supported: true,
    authentication: "api-key",
    issues: [],
    exclusions: [],
  });
  await f.client.bridge.previewCodexImport({ configPath: selection.path });
  expect(f.bridge.previewRemoteEngineImport).toHaveBeenCalledWith({
    ...target,
    engine: "codex",
    configSelectionId: "config-grant",
  });
  expect(f.bridge.previewCodexImport).not.toHaveBeenCalled();
  f.adapter.connection(false, 2);
  f.adapter.connection(true, 2);
  await expect(f.client.bridge.previewCodexImport({ configPath: selection.path })).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(f.bridge.previewRemoteEngineImport).toHaveBeenCalledOnce();
});
it("keeps an original preview reachable if disconnect invalidates sources before the confirmation rejection arrives", async () => {
  const f = fixture(),
    late = deferred<RemoteMutationResult<EngineConfigurationSummary>>();
  f.client.patch("preview", {
    id: "original-preview",
    supported: true,
    authentication: "api-key",
    issues: [],
    exclusions: [],
  });
  f.bridge.confirmRemoteEngineImport.mockReturnValue(late.promise);
  const confirming = f.client.confirmImport();
  await flush();
  f.adapter.connection(false, 2);
  f.adapter.invalidateSources();
  expect(f.client.getState().preview).toBeUndefined();
  late.resolve({
    state: { hostId: target.hostId, phase: "unknown" },
    operation: {
      ...target,
      requestId: "original-request",
      action: "confirmEngineImport",
      target: "original-preview",
      requestHash: "a".repeat(64),
      state: "unknown",
      createdAt: "now",
      updatedAt: "now",
      engineImport: { engine: "codex", previewId: "original-preview" },
    },
  });
  await confirming;
  expect(f.client.getState()).toMatchObject({ importUnknown: true, preview: { id: "original-preview" } });
  f.adapter.devices.setState({
    hostId: target.hostId,
    phase: "connected",
    runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
  });
  f.adapter.connection(true, 2);
  f.bridge.remoteEngineImportReceipt.mockResolvedValue({
    engine: "codex",
    previewId: "original-preview",
    state: "confirmed",
    reference: { id: summary.id, revision: 1 },
    configuration: summary,
  });
  f.bridge.remoteEngineConfigurations.mockResolvedValue([{ ...summary, revision: 3, name: "latest" }]);
  await f.client.checkImport();
  expect(f.client.getState().draft).toMatchObject({ id: summary.id, revision: 3, name: "latest" });
  expect(f.bridge.confirmRemoteEngineImport).toHaveBeenCalledOnce();
  expect(f.bridge.confirmCodexImport).not.toHaveBeenCalled();
  expect(f.bridge.remoteEngineImportReceipt).toHaveBeenCalledWith({
    ...target,
    engine: "codex",
    previewId: "original-preview",
  });
});
it("keeps catalogs and private edits device-scoped and rejects old-generation reads", async () => {
  const f = fixture(),
    late = deferred<EngineConfigurationSummary[]>();
  f.bridge.remoteEngineConfigurations.mockReturnValueOnce(late.promise);
  const reading = f.client.refresh();
  f.adapter.connection(false, 2);
  late.resolve([summary]);
  await expect(reading).rejects.toMatchObject({ statusCode: 409 });
  expect(f.client.getState().profiles).toEqual([]);
  expect(f.bridge.engineConfigurations).not.toHaveBeenCalled();
});

it("authorizes a typed remote source before preview and rejects a late selection after reconnect", async () => {
  const f = fixture();
  const selected = {
    ...target,
    kind: "codex-config" as const,
    path: "/remote/.codex/config.toml",
    selectionId: "typed-grant",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  f.bridge.selectRemoteEngineSource.mockResolvedValue(selected);
  f.bridge.previewRemoteEngineImport.mockResolvedValue({
    id: "preview",
    supported: true,
    authentication: "api-key",
    issues: [],
    exclusions: [],
  });
  await f.adapter.authorizeSource({ purpose: "codex-config", path: selected.path });
  await f.client.bridge.previewCodexImport({ configPath: selected.path });
  expect(f.bridge.previewRemoteEngineImport).toHaveBeenCalledWith({
    ...target,
    engine: "codex",
    configSelectionId: "typed-grant",
  });
  const late = deferred<typeof selected>();
  f.bridge.selectRemoteEngineSource.mockReturnValue(late.promise);
  const selecting = f.adapter.authorizeSource({ purpose: "codex-config", path: selected.path });
  await flush();
  f.adapter.connection(false, 2);
  f.adapter.connection(true, 2);
  late.resolve(selected);
  await expect(selecting).rejects.toMatchObject({ statusCode: 409 });
  await expect(f.client.bridge.previewCodexImport({ configPath: selected.path })).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(f.bridge.previewRemoteEngineImport).toHaveBeenCalledOnce();
});
