import { expect, it } from "vitest";
import type { ConversationStartInput, ConversationStartReceipt } from "@cwb/runtime-core";
import { deferred, makeBridge } from "../../test-bridge";
import { QuickConversationClient } from "./client";
const defaults = { revision: 4, defaultAgentId: "a", defaultCwd: "/server/workspace", onboardingHandled: true };
const ready = { status: "ready" as const, instanceId: "server-a" };
export function accepted(intent: ConversationStartInput): Extract<ConversationStartReceipt, { state: "accepted" }> {
  const conversation = {
    id: intent.conversationId,
    agentId: intent.agentId ?? "a",
    cwd: intent.cwd ?? defaults.defaultCwd,
    title: "First",
    titleRevision: 0,
    titleSource: "provisional" as const,
  };
  return {
    state: "accepted",
    intent,
    resolved: conversation,
    conversation,
    execution: {
      id: intent.executionId,
      conversationId: intent.conversationId,
      agentId: conversation.agentId,
      input: intent.input,
      status: "queued",
      attempts: 0,
    },
  };
}
it("submits fixed first-message identity once, retains later typing and only reads unknown receipts", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "first" });
  const pending = deferred<ConversationStartReceipt>();
  bridge.startConversation.mockReturnValueOnce(
    pending.promise.then(() => {
      throw Error("lost ACK");
    }),
  );
  const saving = client.submit("private");
  client.change("private", { text: "later" });
  await client.submit("private");
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  pending.resolve({ state: "not_found" });
  await saving;
  const original = client.getState().drafts.get("private")!.pending!;
  await client.submit("private");
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  await client.check("private");
  expect(client.getState().drafts.get("private")?.pending).toEqual(original);
  bridge.conversationStartReceipt.mockResolvedValueOnce(accepted(original));
  await client.check("private");
  expect(client.getState().messages.get(original.conversationId)).toBe("later");
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
});
it("explicit abandonment keeps original intent queryable and allocates new identity without repeating the old message", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "first" });
  bridge.startConversation.mockRejectedValueOnce(Error("lost"));
  await client.submit("private");
  const old = client.getState().drafts.get("private")!;
  client.abandon("private");
  const fresh = client.getState().drafts.get("private")!;
  expect(fresh.id).not.toBe(old.id);
  expect(fresh.text).toBe("");
  expect(client.getState().drafts.get(`abandoned:${old.id}`)?.pending).toEqual(old.pending);
  expect(bridge.startConversation).toHaveBeenCalledTimes(1);
  bridge.conversationStartReceipt.mockResolvedValueOnce(accepted(old.pending!));
  await client.check(`abandoned:${old.id}`);
  expect(client.getState().drafts.get(`abandoned:${old.id}`)?.receipt?.conversation.id).toBe(old.conversationId);
});
it("late results from a previous Server and mismatched receipts cannot open a new Server conversation", async () => {
  const { bridge } = makeBridge(),
    client = new QuickConversationClient(bridge);
  client.connect(ready);
  client.begin("private", "a", defaults);
  client.change("private", { text: "first" });
  const pending = deferred<ConversationStartReceipt>();
  bridge.startConversation.mockReturnValueOnce(pending.promise);
  const sending = client.submit("private");
  const original = client.getState().drafts.get("private")!.pending!;
  client.connect({ ...ready, instanceId: "server-b" });
  pending.resolve(accepted(original));
  await sending;
  expect(client.getState().drafts.size).toBe(0);
  client.begin("private", "a", defaults);
  client.change("private", { text: "new" });
  bridge.startConversation.mockImplementationOnce(async (input) => accepted({ ...input, input: "wrong" }));
  await client.submit("private");
  expect(client.getState().drafts.get("private")?.pending).toBeTruthy();
  expect(client.getState().drafts.get("private")?.error).toMatch(/不符/);
});
