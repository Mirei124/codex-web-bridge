import { expect, it, vi } from "vitest";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { ExecutionPreferencesSources } from "./sources";
import { DevicesClient } from "../devices/client";
import { deferred, makeBridge, emptySnapshot, flush } from "../../test-bridge";

it("fences an in-flight primary write across instance changes and retains its proof", async () => {
  const saved = deferred<void>();
  const bridge = {
    saveConversationExecutionPreferences: vi.fn(async () => {
      await saved.promise;
      throw Object.assign(Error("late rejection"), { statusCode: 409 });
    }),
  } as unknown as DesktopBridge;
  const sources = new ExecutionPreferencesSources(bridge, new DevicesClient(bridge));
  sources.connectPrimary({ status: "ready", instanceId: "a" });
  const client = sources.get({ kind: "primary", instanceId: "a", label: "A" });
  client.begin("c", "codex", { revision: 0, model: null, reasoningEffort: null });
  client.change("c", { model: "custom/model" });
  const pending = client.apply("c");
  const proof = client.getState().drafts.get("c")!.pending;
  sources.connectPrimary({ status: "ready", instanceId: "b" });
  saved.resolve();
  await pending;
  expect(client.getState().drafts.get("c")).toMatchObject({ busy: false, status: "unknown", pending: proof });
  expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce();
});

it("disables remote sources when their primary transport goes offline despite cached connected states", () => {
  const bridge = {} as DesktopBridge;
  const devices = new DevicesClient(bridge);
  vi.spyOn(devices, "getSnapshot").mockReturnValue({
    ...devices.getSnapshot(),
    states: { h: { hostId: "h", phase: "connected", runtime: { instanceId: "remote" } as never } },
  });
  const sources = new ExecutionPreferencesSources(bridge, devices);
  sources.connectPrimary({ status: "ready", instanceId: "primary" });
  const client = sources.get({ kind: "remote", hostId: "h", instanceId: "remote", label: "Remote" });
  expect(client.getState().connected).toBe(true);
  sources.connectPrimary({ status: "failed", instanceId: "primary" });
  expect(client.getState().connected).toBe(false);
});

it("keeps remote settings candidates and unknown receipts separate when the same worker IDs belong to a new primary", async () => {
  const { bridge } = makeBridge(),
    devices = new DevicesClient(bridge),
    sources = new ExecutionPreferencesSources(bridge, devices);
  const target = { hostId: "h", instanceId: "worker" };
  const connected = {
    hostId: "h",
    phase: "connected" as const,
    runtime: {
      role: "worker" as const,
      instanceId: "worker",
      phase: "ready" as const,
      healthy: true,
      cron: "suspended" as const,
    },
  };
  sources.connectPrimary({ status: "ready", instanceId: "A" });
  devices.setState(connected);
  bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  const ack = deferred<Awaited<ReturnType<typeof bridge.saveRemoteConversationExecutionPreferences>>>();
  bridge.saveRemoteConversationExecutionPreferences.mockReturnValue(ack.promise);
  const origin = { kind: "remote" as const, ...target, label: "Worker" };
  const a = sources.get(origin);
  a.begin("c", "codex", { revision: 0, model: null, reasoningEffort: null });
  a.change("c", { model: "A/model" });
  const writing = a.apply("c");
  await flush();
  const proof = a.getState().drafts.get("c")!.pending!;
  sources.connectPrimary({ status: "ready", instanceId: "B" });
  devices.setState(connected);
  const b = sources.get(origin);
  b.begin("c", "codex", { revision: 0, model: null, reasoningEffort: null });
  expect(a === b).toBe(false);
  expect(a.origin).toMatchObject({ primaryInstanceId: "A" });
  expect(b.origin).toMatchObject({ primaryInstanceId: "B" });
  ack.resolve({
    state: connected,
    operation: {
      ...target,
      requestId: proof.id,
      action: "saveExecutionPreferences",
      target: "c",
      requestHash: "hash",
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
    result: {
      state: "accepted",
      intent: proof,
      applied: { revision: 1, model: proof.model, reasoningEffort: proof.reasoningEffort },
    },
  });
  await writing;
  expect(a.getState().drafts.get("c")).toMatchObject({ status: "unknown", pending: proof });
  expect(b.getState().drafts.get("c")!.candidate).toEqual({ model: null, reasoningEffort: null });
  expect(bridge.saveRemoteConversationExecutionPreferences).toHaveBeenCalledOnce();
});
