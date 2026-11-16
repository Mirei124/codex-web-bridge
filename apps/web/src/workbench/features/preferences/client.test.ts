import { expect, it } from "vitest";
import { makeBridge, deferred } from "../../test-bridge";
import { PreferencesClient } from "./client";
import type { WorkbenchPreferences } from "@cwb/runtime-core";
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const ready = { status: "ready" as const, instanceId: "server-a" };
it("preserves later edits across delayed saves and unknown outcomes; only read and explicit finish unlock", async () => {
  const { bridge } = makeBridge(),
    client = new PreferencesClient(bridge);
  client.connect(ready);
  await tick();
  client.change({ defaultAgentId: "a" });
  const pending = deferred<WorkbenchPreferences>();
  bridge.saveWorkbenchPreferences.mockReturnValueOnce(pending.promise);
  const saving = client.save();
  client.change({ defaultAgentId: "b" });
  pending.resolve({ revision: 1, defaultAgentId: "a", defaultCwd: "/workspace", onboardingHandled: false });
  await saving;
  expect(client.getState().draft?.defaultAgentId).toBe("b");
  bridge.saveWorkbenchPreferences.mockRejectedValueOnce(Error("ACK lost"));
  await client.save();
  expect(client.getState().unknown).toBe(true);
  await client.save();
  expect(bridge.saveWorkbenchPreferences).toHaveBeenCalledTimes(2);
  bridge.workbenchPreferences.mockRejectedValueOnce(Error("read blocked"));
  await client.refresh();
  client.finishUnknown();
  expect(client.getState().unknown).toBe(true);
  await client.refresh();
  expect(client.getState().unknown).toBe(true);
  client.finishUnknown();
  expect(client.getState().unknown).toBe(false);
  expect(client.getState().draft?.defaultAgentId).toBe("b");
});
it("a new Server never receives old defaults or late reads; adopting latest fences pending reads", async () => {
  const { bridge } = makeBridge(),
    client = new PreferencesClient(bridge);
  client.connect(ready);
  await tick();
  client.change({ defaultAgentId: "old" });
  const late = deferred<Awaited<ReturnType<typeof bridge.workbenchPreferences>>>();
  bridge.workbenchPreferences.mockReturnValueOnce(late.promise);
  const reading = client.refresh();
  client.connect({ ...ready, instanceId: "server-b" });
  await tick();
  late.resolve({
    preferences: { revision: 50, defaultAgentId: "old", defaultCwd: "/old", onboardingHandled: true },
    nativeDefaults: { codexConfig: "/old/config", codexAuth: "/old/auth", claudeConfig: "/old/settings" },
  });
  await reading;
  expect(client.getState().draft?.defaultAgentId).toBeNull();
  expect(client.getState().value?.revision).toBe(0);
  const old = deferred<Awaited<ReturnType<typeof bridge.workbenchPreferences>>>();
  bridge.workbenchPreferences.mockReturnValueOnce(old.promise);
  const pending = client.refresh();
  client.useLatest();
  old.resolve({
    preferences: { revision: 99, defaultAgentId: "old", defaultCwd: "/old", onboardingHandled: true },
    nativeDefaults: { codexConfig: "x", codexAuth: "x", claudeConfig: "x" },
  });
  await pending;
  expect(client.getState().baseline?.revision).toBe(0);
});
it("dismiss reminder does not also save dirty Agent or directory defaults", async () => {
  const { bridge } = makeBridge(),
    client = new PreferencesClient(bridge);
  client.connect(ready);
  await tick();
  client.change({ defaultAgentId: "unsaved", defaultCwd: "/unsaved" });
  await client.save({ onboardingHandled: true }, true);
  expect(bridge.saveWorkbenchPreferences).toHaveBeenCalledWith({
    expectedRevision: 0,
    defaultAgentId: null,
    defaultCwd: "/workspace",
    onboardingHandled: true,
  });
  expect(client.getState().draft?.defaultAgentId).toBe("unsaved");
});
it("keeps a known write conflict visible after successful reads and clears only read failures", async () => {
  const { bridge } = makeBridge(),
    client = new PreferencesClient(bridge);
  client.connect(ready);
  await tick();
  bridge.saveWorkbenchPreferences.mockRejectedValueOnce(Object.assign(Error("CAS conflict"), { statusCode: 409 }));
  await client.save();
  bridge.workbenchPreferences.mockRejectedValueOnce(Error("read failed"));
  await client.refresh();
  expect(client.getState().readError).toBeTruthy();
  await client.refresh();
  expect(client.getState().readError).toBeUndefined();
  expect(client.getState().error).toContain("CAS conflict");
});
