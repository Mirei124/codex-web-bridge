import { it, expect } from "vitest";
import type { CronSnapshot, RemoteMutationResult, RemoteMutation } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot, deferred, makeDevicesClient } from "../../test-bridge";
import { RemoteCronAdapter } from "./remote";
const target = { hostId: "host", instanceId: "instance" };
const snapshot: CronSnapshot = { timezone: "UTC", ready: true, plans: [], runs: [] };
function fixture() {
  const f = makeBridge(),
    devices = makeDevicesClient(f.bridge, { hostId: "host", instanceId: "instance" }),
    adapter = new RemoteCronAdapter(devices, target);
  adapter.connection(true, 1);
  f.bridge.remoteCronSnapshot.mockResolvedValue(snapshot);
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  return { ...f, devices, adapter, client: adapter.cron };
}
function response<T>(value: T, state: "accepted" | "unknown" | "rejected" = "accepted"): RemoteMutationResult<T> {
  return {
    result: value,
    state: {
      hostId: "host",
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    },
    operation: {
      ...target,
      requestId: "outer",
      action: "runCronPlan",
      target: "plan",
      requestHash: "a".repeat(64),
      state,
      createdAt: "now",
      updatedAt: "now",
      ...(state === "rejected" ? { statusCode: 409 } : {}),
    },
  };
}
it("fences old connection reads and never uses local Cron catalogs", async () => {
  const f = fixture(),
    old = deferred<CronSnapshot>();
  f.bridge.remoteCronSnapshot.mockReturnValue(old.promise);
  const reading = f.client.refresh();
  f.adapter.connection(false, 2);
  old.resolve(snapshot);
  await reading;
  expect(f.client.getSnapshot().snapshot).toBeUndefined();
  expect(f.bridge.cronSnapshot).not.toHaveBeenCalled();
});
it("keeps a late accepted trigger unknown after disconnect and reconciles only its original GET after reconnect", async () => {
  const f = fixture(),
    late = deferred<RemoteMutationResult<never>>();
  f.bridge.runRemoteCronPlan.mockReturnValue(late.promise);
  const running = f.client.run("plan");
  await Promise.resolve();
  await Promise.resolve();
  f.adapter.connection(false, 2);
  late.resolve(response({ id: "run", planId: "plan" }) as never);
  await expect(running).rejects.toThrow("未确认");
  expect(f.client.locked()).toBe(true);
  f.adapter.connection(true, 3);
  const original = f.bridge.runRemoteCronPlan.mock.calls[0]![0];
  f.bridge.remoteCronManualReceipt.mockResolvedValue({
    state: "found",
    planId: "plan",
    requestId: original.manualRequestId,
    run: { id: "run", planId: "plan" } as never,
  });
  await f.client.checkUnknown();
  expect(f.client.locked()).toBe(false);
  expect(f.bridge.runRemoteCronPlan).toHaveBeenCalledOnce();
  expect(f.bridge.remoteCronManualReceipt).toHaveBeenCalledWith({
    ...target,
    planId: "plan",
    manualRequestId: original.manualRequestId,
  });
  expect(f.bridge.runCronPlan).not.toHaveBeenCalled();
});
it("protects unknown create and distinguishes device drafts with equal plan identities", async () => {
  const f = fixture(),
    other = new RemoteCronAdapter(f.devices, { hostId: "other", instanceId: "other-instance" });
  other.connection(true, 1);
  const id = f.client.draft.id;
  f.client.patchDraft({ name: "original" });
  other.cron.patchDraft({ id, name: "other device" });
  f.bridge.createRemoteCronPlan.mockResolvedValue(response({} as never, "unknown"));
  await expect(f.client.create()).rejects.toThrow();
  f.client.patchDraft({ name: "later typing" });
  await f.client.checkUnknown();
  expect(f.client.locked()).toBe(true);
  expect(other.cron.locked()).toBe(false);
  f.client.finishUnknown();
  expect(f.client.draft.name).toBe("later typing");
  expect(other.cron.draft.name).toBe("other device");
  expect(f.bridge.createRemoteCronPlan).toHaveBeenCalledOnce();
  expect(f.bridge.createCronPlan).not.toHaveBeenCalled();
});
it("restores persistent old-instance manual indexes using GET only, and not_found stays locked", async () => {
  const f = fixture(),
    op: RemoteMutation = {
      ...target,
      instanceId: "old-instance",
      requestId: "old-outer",
      action: "runCronPlan",
      target: "plan",
      requestHash: "a".repeat(64),
      state: "unknown",
      createdAt: "now",
      updatedAt: "now",
      cronManual: { planId: "plan", manualRequestId: "original-manual" },
    };
  f.adapter.restore(op);
  f.bridge.remoteCronManualReceipt.mockResolvedValue({
    state: "not_found",
    planId: "plan",
    requestId: "original-manual",
  });
  await f.client.checkUnknown();
  expect(f.client.locked()).toBe(true);
  expect(f.bridge.remoteCronManualReceipt).toHaveBeenCalledWith({
    ...target,
    planId: "plan",
    manualRequestId: "original-manual",
  });
  expect(f.bridge.runRemoteCronPlan).not.toHaveBeenCalled();
  f.client.finishUnknown();
  f.adapter.restore({ ...op, hostId: "other" });
  expect(f.client.locked()).toBe(false);
});
it("keeps known remote rejection classification for correction", async () => {
  const f = fixture();
  f.bridge.enableRemoteCronPlan.mockResolvedValue(response({} as never, "rejected"));
  await expect(f.client.enable("plan", false)).rejects.toMatchObject({ statusCode: 409 });
  expect(f.client.locked()).toBe(false);
});

it("revokes manual observation on reconnect without leaving an old check busy or releasing its lock", async () => {
  const f = fixture();
  f.adapter.restore({
    ...target,
    requestId: "old",
    action: "runCronPlan",
    target: "plan",
    requestHash: "a".repeat(64),
    state: "unknown",
    createdAt: "now",
    updatedAt: "now",
    cronManual: { planId: "plan", manualRequestId: "manual" },
  });
  const old = deferred<Awaited<ReturnType<typeof f.bridge.remoteCronManualReceipt>>>();
  f.bridge.remoteCronManualReceipt.mockReturnValue(old.promise);
  const checking = f.client.checkUnknown();
  f.adapter.connection(false, 2);
  f.adapter.invalidate();
  old.resolve({ state: "found", planId: "plan", requestId: "manual", run: { planId: "plan" } as never });
  await checking;
  expect(f.client.locked()).toBe(true);
  expect(f.client.getSnapshot().busy).toBeUndefined();
  expect(f.client.getSnapshot().pending?.observed).toBe(false);
});
