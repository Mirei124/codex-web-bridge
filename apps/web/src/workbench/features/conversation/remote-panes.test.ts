import { expect, it } from "vitest";
import type { RemoteMutationResult, RemoteState, StoredExecution } from "@cwb/runtime-core";
import { DevicesClient } from "../devices/client";
import { RemoteConversationPanes } from "./remote-panes";
import { deferred, emptySnapshot, flush, makeBridge } from "../../test-bridge";
const state = (hostId: string): RemoteState => ({
  hostId,
  phase: "connected",
  runtime: { role: "worker", instanceId: "worker", phase: "ready", healthy: true, cron: "suspended" },
});
function setup() {
  const f = makeBridge(),
    devices = new DevicesClient(f.bridge),
    registry = new RemoteConversationPanes(devices);
  devices.connectPrimary({ status: "ready", instanceId: "A" });
  devices.setState(state("h"));
  devices.setState(state("other"));
  f.bridge.remoteSnapshot.mockImplementation(async (target) => ({
    ...target,
    snapshot: {
      ...emptySnapshot(),
      agents: [{ id: "agent", engine: "codex" }],
      conversations: [{ id: "same", agentId: "agent", cwd: "/fixture" }],
    },
  }));
  f.bridge.remoteAgentEngineConfiguration.mockImplementation(async (input) => ({
    agentId: input.agentId,
    configurationId: "profile",
  }));
  const get = (hostId = "h") =>
    registry.get(
      { hostId, instanceId: "worker", primaryInstanceId: devices.sources.owner! },
      "same",
      "agent",
      hostId === "h" ? "Device A" : "Device B",
    );
  const a = get(),
    b = get("other");
  devices.syncQuickConnections();
  const draft = (hostId = "h") => {
    const adapter = devices.quickAdapter({ hostId, instanceId: "worker" });
    return {
      set: (text: string) => adapter.quick.setSourceMessage(adapter.draftInstanceId, "same", text),
      read: () => adapter.quick.messageDraft(adapter.draftInstanceId, "same").text,
    };
  };
  return { ...f, devices, registry, get, a, b, draft };
}
function response(input: {
  hostId: string;
  requestId: string;
  execution: { id: string; conversationId: string; input: string };
}): RemoteMutationResult<StoredExecution> {
  return {
    state: state(input.hostId),
    operation: {
      hostId: input.hostId,
      instanceId: "worker",
      requestId: input.requestId,
      action: "sendMessage",
      target: input.execution.id,
      requestHash: "hash",
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
    result: { ...input.execution, agentId: "agent", status: "queued", attempts: 0 },
  };
}
it("uses separate same-ID device drafts and keeps a closed pane's in-flight intent until its own ACK", async () => {
  const f = setup();
  await flush();
  const ack = deferred<RemoteMutationResult<StoredExecution>>();
  f.bridge.sendRemoteMessage.mockReturnValue(ack.promise);
  f.draft().set("A original");
  f.draft("other").set("B original");
  const off = f.a.subscribe(() => {});
  const writing = f.a.submit("send");
  await flush();
  off();
  expect(f.bridge.sendRemoteMessage).toHaveBeenCalledOnce();
  f.draft().set("A later");
  ack.resolve(response(f.bridge.sendRemoteMessage.mock.calls[0]![0]));
  await writing;
  expect(f.get() === f.a).toBe(true);
  expect(f.a.getState().pending).toBeUndefined();
  expect(f.draft().read()).toBe("A later");
  expect(f.draft("other").read()).toBe("B original");
});
it("same-owner explicit connection generation fences a late accepted write and recovers only by original readback", async () => {
  const f = setup();
  await flush();
  const ack = deferred<RemoteMutationResult<StoredExecution>>();
  f.bridge.sendRemoteMessage.mockReturnValue(ack.promise);
  f.draft().set("original");
  const writing = f.a.submit("send");
  await flush();
  const original = f.a.getState().pending!;
  await f.devices.connect("h").catch(() => {}); // Explicit connect intent advances generation even while the old host mutex is busy.
  ack.resolve(response(f.bridge.sendRemoteMessage.mock.calls[0]![0]));
  await writing;
  expect(f.a.getState()).toMatchObject({ busy: false, pending: original });
  expect(f.devices.getSnapshot().mutations.h).toBeUndefined();
  f.bridge.remoteSnapshot.mockResolvedValue({
    hostId: "h",
    instanceId: "worker",
    snapshot: {
      ...emptySnapshot(),
      conversations: [{ id: "same", agentId: "agent", cwd: "/fixture" }],
      executions: [{ ...original.request, agentId: "agent", status: "queued", attempts: 0 }],
    },
  });
  f.draft().set("later draft");
  await f.a.check();
  expect(f.a.getState().pending).toBeUndefined();
  expect(f.draft().read()).toBe("later draft");
  expect(f.bridge.sendRemoteMessage).toHaveBeenCalledOnce();
});
it("does not reuse drafts or original proof after a primary switch with identical worker/conversation IDs", async () => {
  const f = setup();
  await flush();
  const ack = deferred<RemoteMutationResult<StoredExecution>>();
  f.bridge.sendRemoteMessage.mockReturnValue(ack.promise);
  f.draft().set("A original");
  const aAdapter = f.devices.quickAdapter({ hostId: "h", instanceId: "worker" });
  const writing = f.a.submit("send");
  await flush();
  const proof = f.a.getState().pending!;
  f.devices.connectPrimary({ status: "ready", instanceId: "B" });
  f.devices.setState(state("h"));
  const other = f.get();
  f.devices.syncQuickConnections();
  f.draft().set("B different");
  expect(other === f.a).toBe(false);
  expect(f.a.origin).toMatchObject({ primaryInstanceId: "A" });
  expect(other.origin).toMatchObject({ primaryInstanceId: "B" });
  ack.resolve(response(f.bridge.sendRemoteMessage.mock.calls[0]![0]));
  await writing;
  expect(f.a.getState()).toMatchObject({ connected: false, busy: false, pending: proof });
  expect(other.getState().pending).toBeUndefined();
  expect(f.draft().read()).toBe("B different");
  expect(aAdapter.quick.messageDraft(aAdapter.draftInstanceId, "same").text).toBe("A original");
  expect(f.devices.retainedQuickAdapters().includes(aAdapter)).toBe(true);
});
it("does not permit a recovery-only new message but leaves the original source readable", async () => {
  const f = setup();
  await flush();
  f.devices.connectPrimary({ status: "failed", instanceId: "A", serviceOnline: true, remoteRecoveryOnly: true });
  f.draft().set("must not send");
  await f.a.submit("send");
  expect(f.bridge.sendRemoteMessage).not.toHaveBeenCalled();
  expect(f.a.getState().pending).toBeUndefined();
  expect(f.a.getState().connected).toBe(true);
});
it("keeps unknown intent when an outer-matching snapshot carries another inner worker identity", async () => {
  const f = setup();
  await flush();
  f.bridge.sendRemoteMessage.mockRejectedValue(Error("ACK lost"));
  f.draft().set("original");
  await f.a.submit("send");
  const intent = f.a.getState().pending!;
  f.bridge.remoteSnapshot.mockResolvedValue({
    hostId: "h",
    instanceId: "worker",
    snapshot: Object.assign(
      {
        ...emptySnapshot(),
        conversations: [{ id: "same", agentId: "agent", cwd: "/fixture" }],
        executions: [{ ...intent.request, agentId: "agent", status: "queued" as const, attempts: 0 }],
      },
      { instanceId: "wrong-inner-worker" },
    ),
  });
  await f.a.check();
  expect(f.a.getState().pending).toBe(intent);
  expect(f.draft().read()).toBe("original");
  expect(f.bridge.sendRemoteMessage).toHaveBeenCalledOnce();
});
