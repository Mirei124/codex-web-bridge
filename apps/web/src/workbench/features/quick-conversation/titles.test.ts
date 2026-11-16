import { expect, it } from "vitest";
import type { Conversation } from "@cwb/runtime-core";
import { deferred, makeBridge, emptySnapshot } from "../../test-bridge";
import { ConversationTitlesClient } from "./titles";
const original: Conversation = {
  id: "c",
  agentId: "a",
  cwd: "/workspace",
  title: "Provisional",
  titleRevision: 0,
  titleSource: "provisional",
};
it("retains edits made after submission and known CAS errors after a read", async () => {
  const snapshot = emptySnapshot(),
    { bridge } = makeBridge(snapshot),
    client = new ConversationTitlesClient(bridge);
  client.open(original);
  client.change("c", "First manual");
  const pending = deferred<Conversation>();
  bridge.renameConversation.mockReturnValueOnce(pending.promise);
  const saving = client.save("c");
  client.change("c", "Later typing");
  pending.resolve({ ...original, title: "First manual", titleRevision: 1, titleSource: "manual" });
  await saving;
  expect(client.getState().get("c")?.text).toBe("Later typing");
  bridge.renameConversation.mockRejectedValueOnce(Object.assign(Error("CAS conflict"), { statusCode: 409 }));
  await client.save("c");
  snapshot.conversations = [{ ...original, title: "External", titleRevision: 2, titleSource: "manual" }];
  await client.read("c");
  expect(client.getState().get("c")?.error).toContain("CAS conflict");
  expect(client.getState().get("c")?.text).toBe("Later typing");
});
it("reset fences late mutation acknowledgments and missing reads never unlock unknown", async () => {
  const { bridge } = makeBridge(),
    client = new ConversationTitlesClient(bridge);
  client.open(original);
  client.change("c", "Manual");
  const pending = deferred<Conversation>();
  bridge.renameConversation.mockReturnValueOnce(pending.promise);
  const saving = client.save("c");
  client.reset();
  pending.resolve({ ...original, title: "Manual", titleRevision: 1, titleSource: "manual" });
  await saving;
  expect(client.getState().size).toBe(0);
  client.open(original);
  client.change("c", "Manual");
  bridge.renameConversation.mockRejectedValueOnce(Error("lost"));
  await client.save("c");
  await client.read("c");
  client.adopt("c");
  expect(client.getState().get("c")?.unknown).toBe(true);
  expect(bridge.renameConversation).toHaveBeenCalledTimes(2);
});
