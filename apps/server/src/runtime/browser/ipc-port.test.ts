import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserControlRequest, BrowserIpcMessage } from "@cwb/runtime-core";
import { IpcBrowserHost } from "./ipc-port.js";
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
  vi.useRealTimers();
});
function fixture(available = true, humanAvailable = true) {
  const channel = Object.assign(new EventEmitter(), {
    connected: true,
    send: vi.fn((message: BrowserIpcMessage, callback: (error: Error | null) => void) => {
      if (message.type === "cwb.browser.hello")
        channel.emit("message", {
          type: "cwb.browser.ready",
          version: 1,
          runtimeInstanceId: "runtime",
          available,
          ...(available ? { hostInstanceId: "host", humanAvailable } : {}),
        });
      callback(null);
      return true;
    }),
  });
  const request: BrowserControlRequest = {
    id: "grant",
    kind: "grant",
    agentId: "a",
    owner: { leaseId: "lease", executionId: "execution", conversationId: "conversation", attempt: 1 },
    hostInstanceId: "host",
    runtimeInstanceId: "runtime",
  };
  const reply = (message: Extract<BrowserIpcMessage, { type: "cwb.browser.request" }>, extra = {}) =>
    channel.emit("message", {
      type: "cwb.browser.result",
      version: 1,
      id: message.id,
      hostInstanceId: message.hostInstanceId,
      runtimeInstanceId: message.runtimeInstanceId,
      ok: true,
      receipt: { ...message.request, state: "applied", generation: "generation" },
      ...extra,
    });
  const latest = () =>
    channel.send.mock.calls.at(-1)![0] as Extract<BrowserIpcMessage, { type: "cwb.browser.request" }>;
  return { channel, request, reply, latest };
}
describe("child browser IPC port", () => {
  it("installs ready listeners before hello and explicitly supports an unavailable parent", async () => {
    const f = fixture();
    const host = await IpcBrowserHost.connect(f.channel, "runtime");
    cleanup.push(() => host?.dispose());
    expect(host?.instanceId).toBe("host");
    expect(await IpcBrowserHost.connect(fixture(false).channel, "runtime")).toBeUndefined();
  });
  it("matches runtime, host, request and control identity without consuming stale replies", async () => {
    const f = fixture();
    const host = (await IpcBrowserHost.connect(f.channel, "runtime"))!;
    cleanup.push(() => host.dispose());
    const granting = host.grant(f.request),
      rpc = f.latest();
    f.reply(rpc, { runtimeInstanceId: "old-runtime" });
    f.reply(rpc, { hostInstanceId: "old-host" });
    f.reply(rpc, { id: "old-rpc" });
    f.reply(rpc);
    expect(await granting).toMatchObject({ state: "applied", generation: "generation" });
    const forged = host.inspect(f.request),
      rpc2 = f.latest();
    f.reply(rpc2, { receipt: { ...f.request, agentId: "other", state: "applied" } });
    await expect(forged).rejects.toThrow("identity mismatch");
  });
  it("does not replay a lost ACK and can inspect only the original action", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const host = (await IpcBrowserHost.connect(f.channel, "runtime", 100))!;
    cleanup.push(() => host.dispose());
    const pending = host.grant(f.request);
    const rejected = expect(pending).rejects.toThrow("outcome unknown");
    await vi.advanceTimersByTimeAsync(101);
    await rejected;
    expect(f.channel.send).toHaveBeenCalledTimes(2);
    const inspected = host.inspect(f.request);
    expect(f.latest().method).toBe("inspect");
    expect(f.latest().request).toEqual(f.request);
    f.reply(f.latest());
    await inspected;
  });
  it("seals on parent loss, rejects pending close and ignores late ACK rather than claiming stop success", async () => {
    const f = fixture();
    const host = (await IpcBrowserHost.connect(f.channel, "runtime"))!;
    cleanup.push(() => host.dispose());
    const lost = vi.fn();
    host.onDisconnected(lost);
    const closing = host.close(),
      rpc = f.latest();
    f.channel.connected = false;
    f.channel.emit("disconnect");
    await expect(closing).rejects.toThrow("disconnected");
    f.reply(rpc, { receipt: undefined });
    expect(lost).toHaveBeenCalledOnce();
    await expect(host.close()).rejects.toThrow("unavailable");
  });
  it("contains synchronous pipe failure during handshake and control send", async () => {
    const f = fixture();
    f.channel.send.mockImplementationOnce(() => {
      throw Error("pipe failed");
    });
    await expect(IpcBrowserHost.connect(f.channel, "runtime")).rejects.toThrow("disconnected");
    const host = (await IpcBrowserHost.connect(f.channel, "runtime"))!;
    cleanup.push(() => host.dispose());
    f.channel.send.mockImplementationOnce(() => {
      throw Error("pipe failed");
    });
    await expect(host.grant(f.request)).rejects.toThrow("disconnected");
  });
});
it("logical page loss preserves only close/inspect on the live pipe, including an inflight close ACK", async () => {
  const f = fixture();
  const host = (await IpcBrowserHost.connect(f.channel, "runtime"))!;
  cleanup.push(() => host.dispose());
  const closing = host.close(),
    rpc = f.latest(),
    lost = vi.fn();
  host.onDisconnected(lost);
  f.channel.emit("message", {
    type: "cwb.browser.disconnected",
    version: 1,
    hostInstanceId: "host",
    runtimeInstanceId: "runtime",
  });
  expect(host.canCloseDisconnected).toBe(true);
  await expect(host.grant(f.request)).rejects.toThrow("unavailable");
  f.reply(rpc, { receipt: undefined });
  await closing;
  expect(lost).toHaveBeenCalledOnce();
  const inspect = host.inspect(f.request);
  f.reply(f.latest());
  await inspect;
  f.channel.connected = false;
  f.channel.emit("disconnect");
  expect(host.canCloseDisconnected).toBe(false);
  await expect(host.close()).rejects.toThrow("unavailable");
});

it("transports independent manual identities and rejects substituted session receipts", async () => {
  const f = fixture(),
    host = (await IpcBrowserHost.connect(f.channel, "runtime"))!;
  cleanup.push(() => host.dispose());
  const request = {
    id: "manual",
    sessionId: "manual",
    agentId: "a",
    kind: "open" as const,
    expectedRevision: 0,
    hostInstanceId: "host",
    runtimeInstanceId: "runtime",
  };
  const opening = host.human!(request, false),
    rpc = f.latest();
  expect(rpc.method).toBe("human");
  f.reply(rpc, { receipt: { ...request, state: "applied" } });
  expect(await opening).toEqual({ ...request, state: "applied" });
  const inspecting = host.human!(request, true),
    inspect = f.latest();
  expect(inspect.method).toBe("human-inspect");
  f.reply(inspect, { receipt: { ...request, sessionId: "other", state: "applied" } });
  await expect(inspecting).rejects.toThrow("identity mismatch");
});

it("does not advertise a manual port unless the trusted host explicitly supports it", async () => {
  const f = fixture(true, false),
    host = (await IpcBrowserHost.connect(f.channel, "runtime"))!;
  cleanup.push(() => host.dispose());
  expect(host.human).toBeUndefined();
});
