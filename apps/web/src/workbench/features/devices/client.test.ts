import { describe, it, expect } from "vitest";
import { DevicesClient } from "./client";
import { makeBridge, deferred, emptySnapshot } from "../../test-bridge";
import type { RemoteHost, RemoteState } from "@cwb/runtime-core";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
const target = { hostId: "host", instanceId: "instance" };
const connected: RemoteState = {
  hostId: "host",
  phase: "connected",
  runtime: { role: "worker" as const, instanceId: "instance", phase: "ready", healthy: true, cron: "suspended" },
};

function fixtureClient(bridge: DesktopBridge) {
  const client = new DevicesClient(bridge);
  client.connectPrimary({ status: "ready", instanceId: "test-runtime" });
  client.setState(connected);
  return client;
}
describe("device client captured async boundaries", () => {
  it("waits for a background snapshot before submitting without disabling editing", async () => {
    const { bridge } = makeBridge();
    const snapshot = deferred<{ hostId: string; instanceId: string; snapshot: RuntimeSnapshot }>();
    bridge.remoteSnapshot.mockReturnValue(snapshot.promise);
    const client = fixtureClient(bridge);
    const read = client.refresh(target);
    expect(client.getSnapshot().busy.host).toBeUndefined();
    let submitted = false;
    const write = client.run("host", async () => {
      submitted = true;
      return "accepted";
    });
    await Promise.resolve();
    expect(submitted).toBe(false);
    snapshot.resolve({ ...target, snapshot: emptySnapshot() });
    await read;
    expect(await write).toBe("accepted");
    expect(client.getSnapshot().busy.host).toBe(false);
  });
  it("does not let an old inspection roll back a completed connection or new journal", async () => {
    const { bridge } = makeBridge();
    const old = deferred<RemoteState>();
    bridge.remoteHostState.mockReturnValueOnce(old.promise);
    bridge.connectRemoteHost.mockResolvedValue(connected);
    bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
    const client = fixtureClient(bridge);
    const inspecting = client.inspect("host");
    await client.connect("host", "ephemeral");
    old.resolve({ hostId: "host", phase: "disconnected" });
    await inspecting;
    expect(client.getSnapshot().states.host).toEqual(connected);
    expect(client.getSnapshot().connections.host).toBe(1);
  });
  it("ignores an older inventory result and never auto-connects during inspection", async () => {
    const { bridge } = makeBridge();
    const old = deferred<RemoteHost[]>();
    bridge.remoteHosts.mockReturnValueOnce(old.promise).mockResolvedValueOnce([{ id: "new" } as RemoteHost]);
    const client = fixtureClient(bridge);
    const first = client.inventory();
    await client.inventory();
    old.resolve([]);
    await first;
    expect(client.getSnapshot().hosts[0].id).toBe("new");
    expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  });
  it("keeps resolved unknown envelopes distinct from success and never replays", async () => {
    const { bridge } = makeBridge();
    const client = fixtureClient(bridge);
    const operation = {
      requestId: "fixed",
      ...target,
      action: "sendMessage" as const,
      target: "execution",
      requestHash: "hash",
      state: "unknown" as const,
      createdAt: "now",
      updatedAt: "now",
    };
    bridge.sendRemoteMessage.mockResolvedValue({ operation, state: connected });
    const input = {
      ...target,
      requestId: "fixed",
      execution: { id: "execution", conversationId: "conversation", input: "draft" },
    };
    await expect(client.mutation(target, () => bridge.sendRemoteMessage(input))).rejects.toThrow("未确认");
    expect(client.getSnapshot().mutations.host[0].state).toBe("unknown");
    expect(bridge.sendRemoteMessage).toHaveBeenCalledTimes(1);
    expect(bridge.remoteSnapshot).not.toHaveBeenCalled();
  });
});

it("gives one foreground intent priority over queued workspace polling without replaying a write", async () => {
  const { bridge } = makeBridge(),
    client = fixtureClient(bridge),
    held = deferred<void>(),
    order: string[] = [];
  const first = client.workspaceRead("host", async () => {
    order.push("read1");
    await held.promise;
  });
  const second = client.workspaceRead("host", async () => {
    order.push("read2");
  });
  let writes = 0;
  const write = client.run("host", async () => {
    writes++;
    order.push("write");
    return "accepted";
  });
  await Promise.resolve();
  expect(writes).toBe(0);
  held.resolve();
  await Promise.all([first, second, write]);
  expect(order).toEqual(["read1", "write", "read2"]);
  expect(writes).toBe(1);
});
