import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { BrowserCommandIpcClient } from "./command-ipc-port.js";
import type { BrowserCommandRequest } from "@cwb/runtime-core";
const request: BrowserCommandRequest = {
  id: "action",
  agentId: "a",
  owner: { leaseId: "lease", executionId: "exec", conversationId: "conv", attempt: 1 },
  runtimeInstanceId: "runtime",
  hostInstanceId: "host",
  generation: "gen",
  command: { kind: "navigate", url: "https://example.com" },
};
function fixture() {
  const channel = Object.assign(new EventEmitter(), {
    connected: true,
    send: vi.fn((_message: any, callback: (error: Error | null) => void) => callback(null)),
  });
  let revoked = false;
  const client = new BrowserCommandIpcClient(channel, "runtime", "host", (inspect) => !revoked || inspect, 25);
  const reply = (receipt: any, extra = {}) =>
    channel.emit("message", {
      type: "cwb.browser.command.result",
      version: 1,
      id: channel.send.mock.calls.at(-1)![0].id,
      runtimeInstanceId: "runtime",
      hostInstanceId: "host",
      ok: true,
      receipt,
      ...extra,
    });
  return {
    channel,
    client,
    reply,
    revoke: () => {
      revoked = true;
      client.revoke();
    },
  };
}
it("does not retry on lost ACK and allows only original-scope result inspection", async () => {
  const f = fixture();
  await expect(f.client.call("run", request)).rejects.toThrow("timed out");
  expect(f.channel.send).toHaveBeenCalledOnce();
  const inspecting = f.client.call("inspect", request);
  f.reply({ id: "action", generation: "gen", state: "unknown" });
  expect(await inspecting).toMatchObject({ state: "unknown" });
  expect(f.channel.send).toHaveBeenCalledTimes(2);
  f.client.dispose();
});
it("rejects wrong identities and command/result substitution without accepting success", async () => {
  const f = fixture(),
    reading = f.client.call("run", { ...request, command: { kind: "screenshot" } });
  f.reply({ id: "action", generation: "gen", state: "applied", result: { kind: "json", data: {} } });
  await expect(reading).rejects.toThrow("inspection");
  const next = f.client.call("inspect", request);
  f.reply({ id: "other", generation: "gen", state: "unknown" });
  await expect(next).rejects.toThrow("inspection");
  const old = f.client.call("inspect", request);
  f.reply({ id: "action", generation: "gen", state: "unknown" }, { runtimeInstanceId: "old" });
  await expect(old).rejects.toThrow("timed out");
  f.client.dispose();
});
it("revokes in-flight commands and preserves read inspection over a still-live original pipe", async () => {
  const f = fixture(),
    pending = f.client.call("run", request);
  f.revoke();
  await expect(pending).rejects.toThrow("revoked");
  await expect(f.client.call("run", request)).rejects.toThrow("unavailable");
  const proof = f.client.call("inspect", request);
  f.reply({ id: "action", generation: "gen", state: "not-sent" });
  expect((await proof).state).toBe("not-sent");
  f.channel.emit("disconnect");
  await expect(f.client.call("inspect", request)).rejects.toThrow("unavailable");
  f.client.dispose();
});
