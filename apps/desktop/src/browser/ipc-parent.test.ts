import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { BrowserIpcParent } from "./ipc-parent.js";
import type { DesktopBrowserHostPort } from "./host-controller.js";
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
function fixture() {
  let disconnect!: () => void;
  const channel = Object.assign(new EventEmitter(), {
    connected: true,
    send: vi.fn((_message: unknown, callback: (error: Error | null) => void) => callback(null)),
  });
  const host = {
    instanceId: "host",
    bind: vi.fn(),
    onDisconnected: (fn: () => void) => {
      disconnect = fn;
      return () => {};
    },
    grant: vi.fn(async (request) => ({ ...request, state: "applied", generation: "gen" })),
    fence: vi.fn(),
    finish: vi.fn(),
    inspect: vi.fn(),
    close: vi.fn(async () => {}),
  } satisfies DesktopBrowserHostPort;
  const parent = new BrowserIpcParent(channel, host);
  const hello = { type: "cwb.browser.hello", version: 1, runtimeInstanceId: "runtime" };
  const request = {
    type: "cwb.browser.request",
    version: 1,
    runtimeInstanceId: "runtime",
    hostInstanceId: "host",
    id: "rpc",
    method: "grant",
    request: {
      id: "action",
      kind: "grant",
      agentId: "a",
      owner: { leaseId: "lease", executionId: "exec", conversationId: "conv", attempt: 1 },
      hostInstanceId: "host",
      runtimeInstanceId: "runtime",
    },
  };
  return { channel, host, parent, hello, request, disconnect: () => disconnect() };
}
describe("owned parent IPC bridge", () => {
  it("requires a bound hello before commands and refuses old child-instance/host messages", async () => {
    const f = fixture();
    f.channel.emit("message", f.request);
    await flush();
    expect(f.host.grant).not.toHaveBeenCalled();
    f.channel.emit("message", f.hello);
    expect(f.channel.send.mock.calls.at(-1)![0]).toMatchObject({ available: true, runtimeInstanceId: "runtime" });
    f.channel.emit("message", { ...f.request, hostInstanceId: "old" });
    f.channel.emit("message", { ...f.request, runtimeInstanceId: "old" });
    f.channel.emit("message", { ...f.hello, runtimeInstanceId: "old" });
    await flush();
    expect(f.host.grant).not.toHaveBeenCalled();
    f.channel.emit("message", f.request);
    await flush();
    expect(f.host.grant).toHaveBeenCalledOnce();
    expect(f.channel.send.mock.calls.at(-1)![0]).toMatchObject({ type: "cwb.browser.result", id: "rpc", ok: true });
    f.parent.dispose();
    f.channel.emit("message", f.request);
    await flush();
    expect(f.host.grant).toHaveBeenCalledOnce();
  });
  it("turns synchronous controller rejections into bounded failed ACKs without escaping event callbacks", async () => {
    const f = fixture();
    f.channel.emit("message", f.hello);
    f.host.grant.mockImplementationOnce(() => {
      throw Error("conflict secret");
    });
    f.channel.emit("message", f.request);
    await flush();
    expect(f.channel.send.mock.calls.at(-1)![0]).toMatchObject({ ok: false });
    expect(JSON.stringify(f.channel.send.mock.calls)).not.toContain("secret");
    f.channel.emit("message", f.request);
    await flush();
    expect(f.channel.send.mock.calls.at(-1)![0]).toMatchObject({ ok: true });
    f.parent.dispose();
  });
  it("never leaks disconnect notification across a disposed child binding or throws on a lost pipe", async () => {
    const f = fixture();
    f.channel.emit("message", f.hello);
    f.channel.send.mockImplementationOnce(() => {
      throw Error("closed");
    });
    expect(() => f.disconnect()).not.toThrow();
    f.parent.dispose();
    f.disconnect();
    expect(f.channel.send).toHaveBeenCalledTimes(2);
  });
});
