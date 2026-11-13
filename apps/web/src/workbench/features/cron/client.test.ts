import { afterEach, describe, expect, it, vi } from "vitest";
import type { CronPlan, CronSnapshot } from "@cwb/runtime-core";
import { deferred, makeBridge } from "../../test-bridge";
import { CronClient } from "./client";
afterEach(() => vi.useRealTimers());
const snapshot: CronSnapshot = { timezone: "Asia/Shanghai", ready: true, plans: [], runs: [] };
const plan = {
  enabled: true,
  createdAt: "2026-11-13T00:00:00Z",
  updatedAt: "2026-11-13T00:00:00Z",
  nextDue: "2026-11-14T00:00:00Z",
  cursorTimezone: "UTC",
  id: "plan",
  revision: 1,
  name: "original",
  expression: "0 9 * * *",
  action: { type: "agent.message", payload: { conversationId: "conversation", input: "original body" } },
} as CronPlan;
describe("cron page state", () => {
  it("fences old snapshots across StrictMode stop/start", async () => {
    const { bridge } = makeBridge(),
      old = deferred<CronSnapshot>(),
      current = deferred<CronSnapshot>();
    bridge.cronSnapshot.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const client = new CronClient(bridge),
      stop = client.start();
    stop();
    const stopAgain = client.start();
    current.resolve(snapshot);
    await current.promise;
    await Promise.resolve();
    old.resolve({ ...snapshot, timezone: "UTC" });
    await old.promise;
    await Promise.resolve();
    expect(client.getSnapshot().snapshot?.timezone).toBe("Asia/Shanghai");
    stopAgain();
  });
  it("uses only an original GET receipt for unknown manual triggers; missing receipt does not unlock", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge);
    bridge.runCronPlan.mockRejectedValueOnce(Error("lost ACK"));
    await expect(client.run("plan")).rejects.toThrow();
    const original = bridge.runCronPlan.mock.calls[0]![0];
    await expect(client.run("plan")).rejects.toThrow("先核对");
    bridge.cronSnapshot.mockResolvedValue(snapshot);
    await client.checkUnknown();
    expect(client.locked()).toBe(true);
    expect(bridge.cronManualReceipt).toHaveBeenCalledWith(original);
    bridge.cronManualReceipt.mockResolvedValue({
      state: "found",
      planId: "plan",
      requestId: original.requestId,
      run: { id: "run", planId: "plan" } as never,
    });
    await client.checkUnknown();
    expect(client.locked()).toBe(false);
    expect(bridge.runCronPlan).toHaveBeenCalledTimes(1);
  });
  it("keeps original create intent and later typing across stop/start, absent/edited/deleted snapshots and failed reads", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge);
    client.patchDraft({ name: "original" });
    const original = { ...client.draft };
    bridge.createCronPlan.mockRejectedValue(Error("lost ACK"));
    await expect(client.create()).rejects.toThrow();
    client.patchDraft({ name: "later typing" });
    bridge.cronSnapshot.mockRejectedValue(Error("offline"));
    await client.checkUnknown();
    client.finishUnknown();
    expect(client.locked()).toBe(true);
    bridge.cronSnapshot.mockResolvedValue({
      ...snapshot,
      plans: [{ ...plan, id: original.id, revision: 3, name: "externally edited" }],
    });
    await client.checkUnknown();
    expect(client.locked()).toBe(true);
    bridge.cronSnapshot.mockResolvedValue(snapshot);
    await client.checkUnknown();
    expect(client.locked()).toBe(true);
    await expect(client.create()).rejects.toThrow();
    expect(bridge.createCronPlan).toHaveBeenCalledTimes(1);
    client.finishUnknown();
    expect(client.draft.name).toBe("later typing");
    expect(client.draft.id).not.toBe(original.id);
  });
  it("preserves create typing through a late successful ACK even after the page stops polling", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge),
      pending = deferred<CronPlan>();
    bridge.createCronPlan.mockReturnValueOnce(pending.promise);
    const original = client.draft.id,
      request = client.create();
    client.patchDraft({ name: "later typing" });
    const stop = client.start();
    stop();
    pending.resolve({ ...plan, id: original });
    await request;
    expect(client.draft.name).toBe("later typing");
    expect(client.draft.id).not.toBe(original);
    expect(client.locked()).toBe(false);
  });
  it("retains edit typing and advances only its revision after a late ACK", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge),
      pending = deferred<CronPlan>();
    client.beginEdit(plan);
    client.patchEdit({ name: "submitted" });
    bridge.editCronPlan.mockReturnValueOnce(pending.promise);
    const request = client.saveEdit();
    client.patchEdit({ name: "later typing" });
    pending.resolve({ ...plan, revision: 2, name: "submitted" });
    await request;
    expect(client.editing).toMatchObject({ name: "later typing", plan: { revision: 2 } });
  });
  for (const kind of ["enable", "edit", "cancel", "delete"] as const)
    it(`locks unknown ${kind} without replay and keeps drafts while readback fails`, async () => {
      const { bridge } = makeBridge(),
        client = new CronClient(bridge);
      client.patchDraft({ name: "new draft" });
      client.beginEdit(plan);
      client.patchEdit({ input: "later edit" });
      bridge.enableCronPlan.mockRejectedValue(Error("ACK"));
      bridge.editCronPlan.mockRejectedValue(Error("ACK"));
      bridge.cancelCronPending.mockRejectedValue(Error("ACK"));
      bridge.deleteCronPlan.mockRejectedValue(Error("ACK"));
      const run = () =>
        kind === "enable"
          ? client.enable("plan", false)
          : kind === "edit"
            ? client.saveEdit()
            : kind === "cancel"
              ? client.cancel("plan", "run")
              : client.remove("plan");
      await expect(run()).rejects.toThrow();
      await expect(run()).rejects.toThrow("先核对");
      bridge.cronSnapshot.mockRejectedValue(Error("offline"));
      await client.checkUnknown();
      client.finishUnknown();
      expect(client.locked()).toBe(true);
      bridge.cronSnapshot.mockResolvedValue({ ...snapshot, plans: [{ ...plan, revision: 2 }] });
      await client.checkUnknown();
      expect(client.locked()).toBe(true);
      client.finishUnknown();
      expect(client.locked()).toBe(false);
      expect(client.draft.name).toBe("new draft");
      expect(client.editing?.input).toBe("later edit");
      expect(client.editing?.plan.revision).toBe(1);
    });
  it("allows known rejection correction and never treats a superseded refresh as manual observation", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge);
    bridge.createCronPlan.mockRejectedValueOnce(Object.assign(Error("bad"), { statusCode: 409 }));
    await expect(client.create()).rejects.toThrow();
    expect(client.locked()).toBe(false);
    bridge.createCronPlan.mockRejectedValueOnce(Error("unknown"));
    await expect(client.create()).rejects.toThrow();
    const old = deferred<CronSnapshot>();
    bridge.cronSnapshot.mockReturnValueOnce(old.promise).mockResolvedValue(snapshot);
    const check = client.checkUnknown();
    await client.refresh();
    old.resolve(snapshot);
    await check;
    client.finishUnknown();
    expect(client.locked()).toBe(true);
  });
});

it("retains a rejected edit error across successful polls and independently clears a recovered read error", async () => {
  const { bridge } = makeBridge(),
    client = new CronClient(bridge);
  client.beginEdit(plan);
  client.patchEdit({ input: "unsaved typed draft" });
  bridge.editCronPlan.mockRejectedValue(Object.assign(Error("CAS revision changed"), { statusCode: 409 }));
  await expect(client.saveEdit()).rejects.toThrow("CAS revision changed");
  bridge.cronSnapshot.mockResolvedValue({ ...snapshot, plans: [{ ...plan, revision: 4 }] });
  await client.refresh();
  await client.refresh();
  expect(client.getSnapshot().error).toBe("CAS revision changed");
  expect(client.editing).toMatchObject({ input: "unsaved typed draft", plan: { revision: 1 } });
  bridge.cronSnapshot.mockRejectedValueOnce(Error("blocked GET"));
  await client.refresh();
  expect(client.getSnapshot().readError).toBe("blocked GET");
  expect(client.getSnapshot().error).toBe("CAS revision changed");
  await client.refresh();
  expect(client.getSnapshot().readError).toBeUndefined();
  expect(client.getSnapshot().error).toBe("CAS revision changed");
});
