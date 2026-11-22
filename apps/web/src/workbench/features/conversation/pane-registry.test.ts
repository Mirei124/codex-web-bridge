import { expect, it } from "vitest";
import { deferred, emptySnapshot, makeBridge } from "../../test-bridge";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { StoredExecution } from "@cwb/runtime-core";
import { QuickConversationClient } from "../quick-conversation/client";
import { ConversationPaneRegistry } from "./pane-registry";
const a = { status: "ready" as const, instanceId: "a" };
function setup() {
  const f = makeBridge(),
    quick = new QuickConversationClient(f.bridge),
    registry = new ConversationPaneRegistry(f.bridge, quick);
  f.bridge.state.mockResolvedValue(a);
  quick.connect(a);
  quick.setSourceMessage("a", "c", "original");
  registry.connectPrimary(a, 1);
  const client = registry.getPrimary("a", "c", "agent");
  return { ...f, quick, registry, client };
}
it("fences ready-to-ready source replacement and retains same-ID old proof without clearing the new draft", async () => {
  const f = setup(),
    ack = deferred<StoredExecution>();
  f.bridge.sendMessage.mockReturnValue(ack.promise);
  const writing = f.client.submit("send");
  await Promise.resolve();
  await Promise.resolve();
  expect(f.bridge.sendMessage).toHaveBeenCalledOnce();
  const request = f.client.getState().pending!.request;
  const b = { status: "ready" as const, instanceId: "b" };
  f.registry.connectPrimary(b, 2);
  f.bridge.state.mockResolvedValue(b);
  f.quick.connect(b);
  f.quick.setSourceMessage("b", "c", "original");
  const other = f.registry.getPrimary("b", "c", "agent");
  ack.resolve({ ...request, agentId: "agent", status: "queued", attempts: 0 });
  await writing;
  expect(f.client.getState()).toMatchObject({ connected: false, busy: false, pending: { request } });
  expect(other.getState().pending).toBeUndefined();
  expect(f.quick.messageDraft("b", "c").text).toBe("original");
});
it("does not accept a readback that arrives after a same-instance connection epoch changes", async () => {
  const f = setup(),
    reading = deferred<RuntimeSnapshot>();
  f.bridge.sendMessage.mockRejectedValue(Error("ACK lost"));
  await f.client.submit("send");
  const intent = f.client.getState().pending!;
  f.bridge.snapshot.mockReturnValue(reading.promise);
  const check = f.client.check();
  await Promise.resolve();
  await Promise.resolve();
  f.registry.connectPrimary(a, 2);
  reading.resolve({
    ...emptySnapshot(),
    conversations: [{ id: "c", agentId: "agent", cwd: "/tmp" }],
    executions: [{ ...intent.request, agentId: "agent", status: "queued", attempts: 0 }],
  });
  await check;
  expect(f.client.getState()).toMatchObject({ busy: false, pending: intent });
  expect(f.quick.messageDraft("a", "c").text).toBe("original");
});
it("checks the actual bridge instance before reading instead of trusting a cached connected projection", async () => {
  const f = setup();
  f.bridge.sendMessage.mockRejectedValue(Error("ACK lost"));
  await f.client.submit("send");
  f.bridge.state.mockResolvedValue({ status: "ready", instanceId: "b" });
  await f.client.check();
  expect(f.bridge.snapshot).not.toHaveBeenCalled();
  expect(f.client.getState().pending).toBeDefined();
});
it("starts without an instance and leaves pre-created clients disconnected until the matching ready source exists", () => {
  const { bridge } = makeBridge(),
    quick = new QuickConversationClient(bridge),
    registry = new ConversationPaneRegistry(bridge, quick);
  expect(() => registry.connectPrimary({ status: "starting" })).not.toThrow();
  const client = registry.getPrimary("a", "c", "agent");
  expect(client.getState().connected).toBe(false);
  registry.connectPrimary(a);
  expect(client.getState().connected).toBe(true);
});
