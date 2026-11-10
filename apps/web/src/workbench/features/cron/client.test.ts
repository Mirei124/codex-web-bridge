import { afterEach, describe, expect, it, vi } from "vitest";
import type { CronPlan, CronSnapshot } from "@cwb/runtime-core";
import { deferred, makeBridge } from "../../test-bridge";
import { CronClient } from "./client";
afterEach(() => vi.useRealTimers());
const snapshot: CronSnapshot = { timezone: "Asia/Shanghai", ready: true, plans: [], runs: [] };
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
  it("retains a manual request ID after lost ACK, and clears it only after confirmation", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge);
    bridge.runCronPlan.mockRejectedValueOnce(new Error("lost ACK"));
    await expect(client.run("plan")).rejects.toThrow("lost ACK");
    const first = bridge.runCronPlan.mock.calls[0]![0];
    bridge.runCronPlan.mockResolvedValueOnce({ id: "run" } as never);
    await client.run("plan");
    expect(bridge.runCronPlan.mock.calls[1]![0]).toEqual(first);
    expect(client.manualIds.has("plan")).toBe(false);
  });
  it("rechecks the original creation intent after a lost ACK even if the user edits the next draft", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge);
    client.draft = { ...client.draft, name: "original" };
    const original = { ...client.draft };
    await expect(client.create()).rejects.toThrow();
    client.draft = { ...client.draft, name: "new draft" };
    bridge.createCronPlan.mockResolvedValueOnce({ id: original.id } as CronPlan);
    await client.create();
    expect(bridge.createCronPlan.mock.calls[1]![0]).toEqual(original);
    expect(client.draft.name).toBe("new draft");
    expect(client.draft.id).not.toBe(original.id);
  });
  it("retains create identity on failure and preserves edits entered while its ACK is pending", async () => {
    const { bridge } = makeBridge(),
      client = new CronClient(bridge);
    const id = client.draft.id;
    await expect(client.create()).rejects.toThrow();
    expect(client.draft.id).toBe(id);
    const pending = deferred<CronPlan>();
    bridge.createCronPlan.mockReturnValueOnce(pending.promise);
    const request = client.create();
    client.draft = { ...client.draft, name: "new typing" };
    pending.resolve({ id } as CronPlan);
    await request;
    expect(client.draft.name).toBe("new typing");
    expect(client.draft.id).not.toBe(id);
  });
});
