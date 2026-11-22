import { expect, it, vi } from "vitest";
import { DevicesClient } from "./client";
import { deferred, emptySnapshot, makeBridge } from "../../test-bridge";
import type { RemoteMutationResult, RemoteState } from "@cwb/runtime-core";
const target = { hostId: "h", instanceId: "worker" };
const state: RemoteState = {
  hostId: "h",
  phase: "connected",
  runtime: { role: "worker", instanceId: "worker", phase: "ready", healthy: true, cron: "suspended" },
};
const accepted = (): RemoteMutationResult<string> => ({
  state,
  result: "saved",
  operation: {
    ...target,
    requestId: "original",
    action: "sendMessage",
    target: "e",
    requestHash: "hash",
    state: "accepted",
    createdAt: "now",
    updatedAt: "now",
  },
});
function fixture() {
  const f = makeBridge(),
    client = new DevicesClient(f.bridge);
  client.connectPrimary({ status: "ready", instanceId: "A" });
  client.setState(state);
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  return { ...f, client };
}
it("has no writable or management scope before a real primary identity exists", async () => {
  const { bridge } = makeBridge(),
    client = new DevicesClient(bridge),
    post = vi.fn(async () => accepted());
  await expect(client.mutation(target, post)).rejects.toMatchObject({ beforeDispatch: true });
  client.connectPrimary({ status: "ready" });
  await expect(client.connect("h")).rejects.toMatchObject({ beforeDispatch: true });
  expect(post).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});
it("does not apply a late accepted mutation to another primary with identical host and worker IDs", async () => {
  const f = fixture(),
    ack = deferred<RemoteMutationResult<string>>(),
    write = f.client.mutation(target, () => ack.promise);
  f.client.connectPrimary({ status: "ready", instanceId: "B" });
  const newer = { ...state, notice: "new owner" };
  f.client.setState(newer);
  ack.resolve(accepted());
  await expect(write).rejects.not.toHaveProperty("beforeDispatch");
  expect(f.client.getSnapshot().states.h).toBe(newer);
  expect(f.client.getSnapshot().mutations).toEqual({});
  expect(f.client.getSnapshot().busy).toEqual({});
  expect(f.bridge.remoteSnapshot).not.toHaveBeenCalled();
});
it("does not resurrect shared state from a late connect response after primary replacement", async () => {
  const f = fixture(),
    ack = deferred<RemoteState>();
  f.bridge.connectRemoteHost.mockReturnValue(ack.promise);
  const writing = f.client.connect("h");
  f.client.connectPrimary({ status: "ready", instanceId: "B" });
  ack.resolve(state);
  await expect(writing).rejects.not.toHaveProperty("beforeDispatch");
  expect(f.client.getSnapshot().states).toEqual({});
  expect(f.client.getSnapshot().busy).toEqual({});
});
it("checks a queued foreground caller's original owner before dispatch after workspace IO finishes", async () => {
  const f = fixture(),
    held = deferred<void>(),
    post = vi.fn(async () => "sent");
  const read = f.client.workspaceRead("h", () => held.promise).catch((error) => error);
  const write = f.client.run("h", post).catch((error) => error);
  f.client.connectPrimary({ status: "ready", instanceId: "B" });
  f.client.setState(state);
  held.resolve();
  await read;
  expect(await write).toMatchObject({ beforeDispatch: true });
  expect(post).not.toHaveBeenCalled();
  expect(await f.client.run("h", async () => "new owner accepted")).toBe("new owner accepted");
  expect(f.client.getSnapshot().busy.h).toBe(false);
});
it("checks the original source after every refresh stage and rejects wrong snapshot envelopes", async () => {
  const f = fixture(),
    profiles = deferred<[]>();
  f.bridge.remoteEngineConfigurations.mockReturnValueOnce(profiles.promise);
  const read = f.client.refresh(target);
  await Promise.resolve();
  await Promise.resolve();
  f.client.connectPrimary({ status: "ready", instanceId: "B" });
  f.client.setState(state);
  profiles.resolve([]);
  await expect(read).rejects.toThrow();
  expect(f.client.getSnapshot().workspaces).toEqual({});
  f.bridge.remoteSnapshot.mockResolvedValueOnce({ ...target, instanceId: "other", snapshot: emptySnapshot() });
  await expect(f.client.refresh(target)).rejects.toThrow("其他设备");
  expect(f.client.getSnapshot().workspaces).toEqual({});
  f.bridge.remoteSnapshot.mockResolvedValueOnce({
    ...target,
    snapshot: Object.assign(emptySnapshot(), { instanceId: "wrong-inner-worker" }),
  });
  await expect(f.client.refresh(target)).rejects.toThrow("其他设备");
  expect(f.client.getSnapshot().workspaces).toEqual({});
});
it("does not apply old inventory/inspection on a same-owner lifecycle epoch change", async () => {
  const f = fixture(),
    hosts = deferred<[]>(),
    inspection = deferred<RemoteState>();
  f.bridge.remoteHosts.mockReturnValue(hosts.promise);
  f.bridge.remoteHostState.mockReturnValue(inspection.promise);
  const inventory = f.client.inventory(),
    inspect = f.client.inspect("h");
  f.client.connectPrimary({ status: "failed", instanceId: "A" });
  hosts.resolve([]);
  inspection.resolve({ ...state, phase: "disconnected" });
  expect(await inventory).toBe(false);
  await inspect;
  expect(f.client.getSnapshot().states.h).toBe(state);
  expect(f.client.getSnapshot().operations).toEqual({});
});
it("rejects a foreign operation before any state/journal application", async () => {
  const f = fixture();
  const response = accepted();
  response.operation = { ...response.operation, requestId: "different" };
  await expect(
    f.client.mutation(target, async () => response, { requestId: "original", action: "sendMessage" }),
  ).rejects.toThrow("原设备请求");
  expect(f.client.getSnapshot().mutations).toEqual({});
  expect(f.client.getSnapshot().states.h).toBe(state);
});
it("preserves service-online recovery management but rejects ordinary writable scopes", async () => {
  const f = fixture();
  f.client.connectPrimary({ status: "failed", instanceId: "A", serviceOnline: true, remoteRecoveryOnly: true });
  expect(f.client.sources.captureOwner().primaryInstanceId).toBe("A");
  expect(() => f.client.sources.capture(target, true)).toThrow();
  expect(await f.client.run("h", async () => "strict management")).toBe("strict management");
});
it("fences an observed disconnect/reconnect without inventing an unobserved connection generation", async () => {
  const f = fixture(),
    ack = deferred<RemoteMutationResult<string>>();
  const originalGeneration = f.client.getSnapshot().connections.h;
  const writing = f.client.mutation(target, () => ack.promise);
  f.client.setState({ hostId: "h", phase: "disconnected" });
  f.client.setState(state);
  expect(f.client.getSnapshot().connections.h).toBe(originalGeneration);
  ack.resolve(accepted());
  await expect(writing).rejects.not.toHaveProperty("beforeDispatch");
  expect(f.client.getSnapshot().mutations).toEqual({});
});
it("keeps a late dispatched HTTP 4xx unknown across an observed worker epoch change", async () => {
  const f = fixture();
  let reject!: (error: Error) => void;
  const writing = f.client.mutation(
    target,
    () =>
      new Promise<RemoteMutationResult<string>>((_resolve, fail) => {
        reject = fail;
      }),
  );
  f.client.setState({ hostId: "h", phase: "disconnected" });
  f.client.setState(state);
  reject(Object.assign(Error("late HTTP rejection"), { statusCode: 409 }));
  const error = await writing.catch((error) => error);
  expect(error.statusCode).toBeUndefined();
  expect(error.beforeDispatch).toBeUndefined();
  expect(f.client.getSnapshot().mutations).toEqual({});
});
it("does not allow a caller to downgrade an ordinary write with a read-only recovery scope", async () => {
  const f = fixture(),
    scope = f.client.sources.capture(target, false),
    post = vi.fn(async () => accepted());
  await expect(f.client.mutation(target, post, undefined, scope)).rejects.toMatchObject({ beforeDispatch: true });
  expect(post).not.toHaveBeenCalled();
});
