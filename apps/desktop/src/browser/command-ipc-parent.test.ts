import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { BrowserCommandIpcParent } from "./command-ipc-parent.js";
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const request = {
  type: "cwb.browser.command.request",
  version: 1,
  id: "rpc",
  runtimeInstanceId: "runtime",
  hostInstanceId: "host",
  method: "run",
  request: {
    id: "command",
    agentId: "a",
    runtimeInstanceId: "runtime",
    hostInstanceId: "host",
    generation: "gen",
    owner: { leaseId: "lease", executionId: "exec", conversationId: "conv", attempt: 1 },
    command: { kind: "navigate", url: "https://example.com/" },
  },
};
it("requires the existing handshake binding and scopes bounded result messages to their original pipe", async () => {
  const channel = Object.assign(new EventEmitter(), {
    connected: true,
    send: vi.fn((_value: unknown, callback: (error: Error | null) => void) => callback(null)),
  });
  const host = {
    runCommand: vi.fn(async () => ({
      id: "command",
      generation: "gen",
      state: "applied",
      result: { kind: "json", data: {} },
    })),
    inspectCommand: vi.fn(),
  };
  let bound = false;
  const parent = new BrowserCommandIpcParent(
    channel,
    host as any,
    (runtime, instance) => bound && runtime === "runtime" && instance === "host",
  );
  channel.emit("message", request);
  await flush();
  expect(host.runCommand).not.toHaveBeenCalled();
  bound = true;
  channel.emit("message", { ...request, hostInstanceId: "other" });
  await flush();
  expect(host.runCommand).not.toHaveBeenCalled();
  channel.emit("message", request);
  await flush();
  expect(host.runCommand).toHaveBeenCalledOnce();
  expect(channel.send.mock.calls.at(-1)![0]).toMatchObject({ ok: true, type: "cwb.browser.command.result" });
  host.runCommand.mockImplementationOnce(() => {
    throw Error("secret native detail");
  });
  channel.emit("message", { ...request, id: "next-rpc" });
  await flush();
  expect(channel.send.mock.calls.at(-1)![0]).toMatchObject({ ok: false });
  expect(JSON.stringify(channel.send.mock.calls)).not.toContain("secret");
  parent.dispose();
  channel.emit("message", request);
  await flush();
  expect(host.runCommand).toHaveBeenCalledTimes(2);
});
