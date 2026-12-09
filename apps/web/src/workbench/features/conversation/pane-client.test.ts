import { expect, it, vi } from "vitest";
import type { StoredExecution } from "@cwb/runtime-core";
import { emptySnapshot, deferred, makeBridge } from "../../test-bridge";
import { QuickConversationClient } from "../quick-conversation/client";
import { ConversationPaneClient, type PaneTransport } from "./pane-client";
const origin = { kind: "primary" as const, instanceId: "a", label: "A" };
function setup() {
  const { bridge } = makeBridge(),
    quick = new QuickConversationClient(bridge);
  quick.connect({ status: "ready", instanceId: "a" });
  quick.setSourceMessage("a", "c", "original");
  const transport: PaneTransport = {
    send: vi.fn(async (input) => ({ ...input, agentId: "agent", status: "queued", attempts: 0 })),
    steer: vi.fn(async (input) => ({ ...input, nativeThreadId: "thread", state: "accepted" })),
    snapshot: vi.fn(async () => ({ ...emptySnapshot(), conversations: [{ id: "c", agentId: "agent", cwd: "/tmp" }] })),
  };
  const client = new ConversationPaneClient(origin, "c", "agent", transport, {
    read: () => quick.messageDraft("a", "c"),
    clear: (revision) => quick.clearSourceMessage("a", "c", revision),
  });
  client.connect(true, 1);
  return { client, quick, transport };
}
it("retains the send lock across view disposal/reopen and clears only an unchanged original edit revision", async () => {
  const f = setup(),
    ack = deferred<StoredExecution>();
  vi.mocked(f.transport.send).mockReturnValue(ack.promise);
  const unsubscribe = f.client.subscribe(() => {}),
    writing = f.client.submit("send");
  unsubscribe(); // Closing a pane removes its subscription, never the source-owned client.
  await f.client.submit("send");
  expect(f.transport.send).toHaveBeenCalledOnce();
  const intent = f.client.getState().pending!;
  f.quick.setSourceMessage("a", "c", "changed");
  f.quick.setSourceMessage("a", "c", "original");
  ack.resolve({ ...intent.request, agentId: "agent", status: "queued", attempts: 0 });
  await writing;
  expect(f.client.getState().pending).toBeUndefined();
  expect(f.quick.messageDraft("a", "c").text).toBe("original");
});
it("does not clear a new instance's same-ID draft after an old source ACK", async () => {
  const f = setup(),
    ack = deferred<StoredExecution>();
  vi.mocked(f.transport.send).mockReturnValue(ack.promise);
  const writing = f.client.submit("send"),
    request = f.client.getState().pending!.request;
  f.client.connect(false, 2);
  f.quick.connect({ status: "ready", instanceId: "b" });
  f.quick.setSourceMessage("b", "c", "original");
  ack.resolve({ ...request, agentId: "agent", status: "queued", attempts: 0 });
  await writing;
  expect(f.client.getState()).toMatchObject({ busy: false, pending: { kind: "send", request } });
  expect(f.quick.messageDraft("b", "c").text).toBe("original");
});
it("keeps conflict and redacted/not-found snapshots unknown and never resends during inspection", async () => {
  const f = setup();
  vi.mocked(f.transport.send).mockRejectedValue(Object.assign(Error("conflict"), { statusCode: 409 }));
  await f.client.submit("send");
  const intent = f.client.getState().pending!;
  await f.client.check();
  expect(f.client.getState().pending).toBe(intent);
  vi.mocked(f.transport.snapshot).mockResolvedValue({
    ...emptySnapshot(),
    conversations: [{ id: "c", agentId: "agent", cwd: "/tmp" }],
    executions: [{ ...intent.request, input: "[REDACTED]", agentId: "agent", status: "queued", attempts: 0 }],
  });
  await f.client.check();
  expect(f.client.getState().pending).toBe(intent);
  expect(f.transport.send).toHaveBeenCalledOnce();
});
it("accepts a verified same-source readback with original intent and preserves later typing", async () => {
  const f = setup();
  vi.mocked(f.transport.send).mockRejectedValue(Error("ACK lost"));
  await f.client.submit("send");
  const intent = f.client.getState().pending!;
  f.quick.setSourceMessage("a", "c", "later typing");
  vi.mocked(f.transport.snapshot).mockResolvedValue({
    ...emptySnapshot(),
    conversations: [{ id: "c", agentId: "agent", cwd: "/tmp" }],
    executions: [{ ...intent.request, agentId: "agent", status: "running", attempts: 1 }],
  });
  await f.client.check();
  expect(f.client.getState().pending).toBeUndefined();
  expect(f.quick.messageDraft("a", "c").text).toBe("later typing");
  expect(f.transport.send).toHaveBeenCalledOnce();
});
it("manual continue compare-clears only the original draft and retains the sole unknown proof", async () => {
  const f = setup();
  vi.mocked(f.transport.send).mockRejectedValue(Error("ACK lost"));
  await f.client.submit("send");
  const intent = f.client.getState().pending!;
  f.client.continueWithoutReplay();
  expect(f.quick.messageDraft("a", "c").text).toBe("");
  expect(f.client.getState().released).toEqual([intent]);
  await f.client.submit("send");
  expect(f.transport.send).toHaveBeenCalledOnce();
  f.quick.setSourceMessage("a", "c", "next");
  await f.client.submit("send");
  f.quick.setSourceMessage("a", "c", "new typing");
  f.client.continueWithoutReplay();
  expect(f.quick.messageDraft("a", "c").text).toBe("new typing");
  expect(f.client.getState().released).toHaveLength(2);
});
it("keeps the full steering target and does not unlock arbitrary post-dispatch 4xx", async () => {
  const f = setup(),
    target = { executionId: "e", nativeTurnId: "turn", attempt: 2 };
  vi.mocked(f.transport.steer).mockRejectedValue(Object.assign(Error("unknown phase"), { statusCode: 422 }));
  await f.client.submit("steer", target);
  expect(f.client.getState().pending).toMatchObject({
    kind: "steer",
    request: { ...target, conversationId: "c", input: "original" },
  });
  await f.client.submit("steer", { ...target, attempt: 3 });
  expect(f.transport.steer).toHaveBeenCalledOnce();
});
it("trusts an unchanged-epoch direct transaction ACK even when its public text is redacted", async () => {
  const f = setup();
  vi.mocked(f.transport.send).mockImplementation(async (input) => ({
    ...input,
    input: "[REDACTED]",
    agentId: "agent",
    status: "queued",
    attempts: 0,
  }));
  await f.client.submit("send");
  expect(f.client.getState().pending).toBeUndefined();
  expect(f.quick.messageDraft("a", "c").text).toBe("");
});
it("recognizes only the explicit local pre-dispatch validation rejection", async () => {
  const f = setup();
  vi.mocked(f.transport.send).mockRejectedValue(
    Object.assign(Error("invalid before dispatch"), { statusCode: 400, beforeDispatch: true }),
  );
  await f.client.submit("send");
  expect(f.client.getState().pending).toBeUndefined();
  expect(f.quick.messageDraft("a", "c").text).toBe("original");
});
it.each(["accepted", "rejected", "unknown"] as const)(
  "keeps steering %s outcome distinct and validates the original target on readback",
  async (state) => {
    const f = setup(),
      target = { executionId: "e", nativeTurnId: "turn", attempt: 2 };
    vi.mocked(f.transport.steer).mockImplementation(async (input) => ({ ...input, nativeThreadId: "thread", state }));
    await f.client.submit("steer", target);
    if (state === "accepted") {
      expect(f.client.getState().pending).toBeUndefined();
      expect(f.quick.messageDraft("a", "c").text).toBe("");
    } else if (state === "rejected") {
      expect(f.client.getState().pending).toBeUndefined();
      expect(f.quick.messageDraft("a", "c").text).toBe("original");
    } else {
      const intent = f.client.getState().pending!;
      vi.mocked(f.transport.snapshot).mockResolvedValue({
        ...emptySnapshot(),
        conversations: [{ id: "c", agentId: "agent", cwd: "/tmp" }],
        steering: [
          {
            ...intent.request,
            executionId: "foreign",
            nativeThreadId: "thread",
            nativeTurnId: "other-turn",
            attempt: 99,
            state: "accepted",
          },
        ],
      });
      await f.client.check();
      expect(f.client.getState().pending).toBe(intent);
      expect(f.quick.messageDraft("a", "c").text).toBe("original");
    }
  },
);

it("retains a later path edit when an acknowledgement proves the original reference", async () => {
  const f = setup();
  const original = { kind: "directory" as const, path: "/original path" };
  const later = { kind: "file" as const, path: "/new file" };
  f.quick.addSourceReference("a", "c", original, "");
  const ack = deferred<StoredExecution>();
  vi.mocked(f.transport.send).mockReturnValue(ack.promise);
  const sent = f.client.submit("send");
  const request = f.client.getState().pending!.request;
  expect(request.input).toContain('- 目录 "/original path"');
  f.quick.removeSourceReference("a", "c", original.path);
  f.quick.addSourceReference("a", "c", later);
  ack.resolve({ ...request, agentId: "agent", status: "queued", attempts: 0 });
  await sent;
  expect(f.quick.messageDraft("a", "c").references).toEqual([later]);
  expect(f.client.getState().pending).toBeUndefined();
});

it("includes knowledge, path and image references in one immutable ordinary send", async () => {
  const f = setup();
  f.quick.addKnowledgeReference("a", "c", "中文 路径/操作.说明.md");
  f.quick.addSourceReference("a", "c", { kind: "file", path: "/original path" });
  f.quick.addSourceImages("a", "c", [{ kind: "workspace", path: "screenshot.png" }]);
  await f.client.submit("send");
  expect(f.transport.send).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.stringContaining("/original path"),
      knowledgeReferences: ["中文 路径/操作.说明.md"],
      images: [{ kind: "workspace", path: "screenshot.png" }],
    }),
  );
  expect(f.quick.messageDraft("a", "c").knowledgeReferences).toEqual([]);
});
