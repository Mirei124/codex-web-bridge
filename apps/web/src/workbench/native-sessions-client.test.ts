import { expect, it, vi } from "vitest";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { NativeSessionRequest, NativeSessionResponse } from "@cwb/runtime-core";
import { NativeSessionsClient } from "./native-sessions-client";

const target = {
  version: 1,
  instanceId: "00000000-0000-4000-8000-000000000001",
  deviceId: "00000000-0000-4000-8000-000000000002",
} as const;
const source = { engine: "codex", deviceId: target.deviceId, environmentId: "a".repeat(64) } as const;
const input = { associationId: "00000000-0000-4000-8000-000000000004", source };
const history = { operation: "history", target, input } as const;
const response = (state: "ready" | "missing"): NativeSessionResponse<"history"> => ({
  identity: target,
  operation: "history",
  value: { associationId: input.associationId, state },
});

it("uses exactly the negotiated remote identity and discards stale replies including after removal", async () => {
  const bridge = { nativeSession: vi.fn<DesktopBridge["nativeSession"]>() };
  bridge.nativeSession.mockResolvedValueOnce({ ...target, connectionId: "00000000-0000-4000-8000-000000000003" });
  const client = new NativeSessionsClient(bridge, "host");
  await client.connect(target.instanceId);
  expect(client.identity()).toEqual(target);
  let release!: (value: NativeSessionResponse<"history">) => void;
  bridge.nativeSession.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  const stale = client.perform({
    ...history,
    target: { ...target, connectionId: "00000000-0000-4000-8000-000000000003" } as typeof target,
  });
  expect(bridge.nativeSession).toHaveBeenLastCalledWith({
    hostId: "host",
    connectionId: "00000000-0000-4000-8000-000000000003",
    request: history,
  });
  bridge.nativeSession.mockResolvedValueOnce(response("ready"));
  await client.perform(history);
  release(response("missing"));
  expect(await stale).toHaveProperty("state", "offline");
  expect(client.cached(history)).toMatchObject({ state: "ready" });
  bridge.nativeSession.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  const late = client.perform(history);
  bridge.nativeSession.mockResolvedValueOnce({
    identity: target,
    operation: "remove",
    value: { requestId: "remove", kind: "remove", associationId: "00000000-0000-4000-8000-000000000004", revision: 2 },
  });
  await client.perform({ operation: "remove", target, input: { ...input, requestId: "remove", expectedRevision: 1 } });
  release(response("ready"));
  await late;
  expect(client.cached(history)).toBeUndefined();
  client.dispose();
});

it("classifies disconnected reads and writes, retains explicit errors, and never replays a write", async () => {
  const bridge = { nativeSession: vi.fn<DesktopBridge["nativeSession"]>() };
  bridge.nativeSession.mockResolvedValueOnce({ ...target, connectionId: "00000000-0000-4000-8000-000000000003" });
  const client = new NativeSessionsClient(bridge, "host");
  await client.connect();
  const queued: NativeSessionRequest<"enqueue"> = {
    operation: "enqueue",
    target,
    input: { ...input, requestId: "queued", input: "answer" },
  };
  bridge.nativeSession.mockRejectedValueOnce(Error("lost"));
  expect(await client.perform(queued)).toHaveProperty("state", "unknown");
  expect(bridge.nativeSession).toHaveBeenCalledTimes(2);
  bridge.nativeSession.mockRejectedValueOnce(Error("lost"));
  expect(await client.perform(history)).toHaveProperty("state", "offline");
  const denied = Object.assign(Error("设备已切换"), { statusCode: 409 });
  bridge.nativeSession.mockRejectedValueOnce(denied);
  await expect(client.perform(history)).rejects.toBe(denied);
  client.dispose();
});

it("reconnects a manual receipt read only to the original instance without replacing the window connection", async () => {
  const bridge = { nativeSession: vi.fn<DesktopBridge["nativeSession"]>() };
  const client = new NativeSessionsClient(bridge, "host");
  bridge.nativeSession.mockResolvedValueOnce({ ...target, connectionId: "00000000-0000-4000-8000-000000000003" });
  await client.connect();
  const receipt = { operation: "managementReceipt", target, input: { ...input, requestId: "management" } } as const;
  bridge.nativeSession.mockResolvedValueOnce({
    ...target,
    instanceId: "00000000-0000-4000-8000-000000000005",
    connectionId: "00000000-0000-4000-8000-000000000006",
  });
  expect(await client.readReceipt(receipt)).toHaveProperty("state", "instance-changed");
  expect(bridge.nativeSession).toHaveBeenCalledTimes(2);

  bridge.nativeSession
    .mockResolvedValueOnce({ ...target, connectionId: "00000000-0000-4000-8000-000000000006" })
    .mockResolvedValueOnce({ operation: "managementReceipt", identity: target, value: null });
  expect(await client.readReceipt(receipt)).toHaveProperty("operation", "managementReceipt");
  expect(bridge.nativeSession).toHaveBeenLastCalledWith({
    hostId: "host",
    connectionId: "00000000-0000-4000-8000-000000000006",
    request: receipt,
  });
  const state = {
    ...input,
    title: "Renamed",
    cwd: "/workspace",
    revision: 2,
    nativeId: "00000000-0000-4000-8000-000000000007",
    archived: true,
    archiveScope: "native",
    directoryReady: true,
    proof: "b".repeat(64),
  } as const;
  bridge.nativeSession
    .mockResolvedValueOnce({ ...target, connectionId: "00000000-0000-4000-8000-000000000006" })
    .mockResolvedValueOnce({ operation: "managementState", identity: target, value: state });
  expect(await client.readManagementState({ operation: "managementState", target, input })).toMatchObject({
    operation: "managementState",
    value: { title: "Renamed", revision: 2, archived: true },
  });

  bridge.nativeSession.mockResolvedValueOnce(response("ready"));
  await client.perform(history);
  expect(bridge.nativeSession).toHaveBeenLastCalledWith({
    hostId: "host",
    connectionId: "00000000-0000-4000-8000-000000000003",
    request: history,
  });
});
