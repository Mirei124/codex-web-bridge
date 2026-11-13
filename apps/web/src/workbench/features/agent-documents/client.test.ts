import { it, expect } from "vitest";
import type { AgentDocuments } from "@cwb/desktop-contracts";
import type { AgentDocument } from "@cwb/runtime-core";
import { AgentDocumentsClient } from "./client";
import { makeBridge, deferred } from "../../test-bridge";
const doc = (field: "prompt" | "memory", text: string, hash = "a"): AgentDocument => ({
  field,
  text,
  hash: hash.repeat(64),
});
function docs(agentId = "agent", prompt = "prompt", memory = "memory", hash = "a"): AgentDocuments {
  return {
    agentId,
    prompt: doc("prompt", prompt, hash),
    memory: doc("memory", memory, hash),
    paths: { prompt: `/${agentId}/prompt.md`, memory: `/${agentId}/memory.md` },
    writes: [],
  };
}
async function fixture() {
  const f = makeBridge(),
    client = new AgentDocumentsClient(f.bridge);
  f.bridge.agentDocuments.mockResolvedValue(docs());
  await client.load("agent");
  return { ...f, client };
}
it("locks original unknown submissions after failed readback and keeps new typing on exact proof", async () => {
  const f = await fixture();
  f.client.edit("agent", "memory", "submitted");
  let reject!: (error: unknown) => void;
  const pending = {
    promise: new Promise<AgentDocument>((_, no) => {
      reject = no;
    }),
    reject: (error: unknown) => reject(error),
  };
  f.bridge.saveAgentDocument.mockReturnValue(pending.promise);
  f.bridge.agentDocuments.mockRejectedValue(Error("offline"));
  const saving = f.client.save("agent", "memory");
  f.client.edit("agent", "memory", "later typing");
  pending.reject(Error("lost"));
  await saving;
  await f.client.save("agent", "memory");
  expect(f.bridge.saveAgentDocument).toHaveBeenCalledOnce();
  expect(f.client.draft("agent", "memory")).toMatchObject({
    draft: "later typing",
    submitted: { text: "submitted", expectedHash: "a".repeat(64) },
  });
  await f.client.load("agent");
  expect(f.client.draft("agent", "memory")?.submitted).toBeDefined();
  f.bridge.agentDocuments.mockResolvedValue(docs("agent", "prompt", "submitted", "b"));
  await f.client.load("agent");
  expect(f.client.draft("agent", "memory")).toMatchObject({ draft: "later typing", baseline: { text: "submitted" } });
  expect(f.client.draft("agent", "memory")?.submitted).toBeUndefined();
});
it("keeps each field independent when a successful save supersedes an older Agent read", async () => {
  const f = await fixture(),
    old = deferred<AgentDocuments>();
  f.bridge.agentDocuments.mockReturnValueOnce(old.promise);
  const reading = f.client.load("agent");
  f.client.edit("agent", "memory", "saved memory");
  f.bridge.saveAgentDocument.mockResolvedValue(doc("memory", "saved memory", "c"));
  await f.client.save("agent", "memory");
  old.resolve(docs("agent", "external prompt", "old memory", "b"));
  await reading;
  expect(f.client.draft("agent", "memory")).toMatchObject({
    baseline: { text: "saved memory", hash: "c".repeat(64) },
    draft: "saved memory",
  });
  expect(f.client.draft("agent", "prompt")?.draft).toBe("external prompt");
  expect(f.client.getState().documents.get("agent")?.memory.text).toBe("saved memory");
});
it("does not roll back an explicit comparison to a late older read while still updating the other field", async () => {
  const f = await fixture();
  f.client.edit("agent", "memory", "my draft");
  f.bridge.agentDocuments.mockResolvedValueOnce(docs("agent", "prompt", "external latest", "b"));
  await f.client.load("agent");
  const old = deferred<AgentDocuments>();
  f.bridge.agentDocuments.mockReturnValueOnce(old.promise);
  const reading = f.client.load("agent");
  f.client.useLatest("agent", "memory", false);
  old.resolve(docs("agent", "other field updated", "old file", "c"));
  await reading;
  expect(f.client.draft("agent", "memory")).toMatchObject({
    baseline: { text: "external latest", hash: "b".repeat(64) },
    draft: "external latest",
  });
  expect(f.client.draft("agent", "memory")?.latest).toBeUndefined();
  expect(f.client.draft("agent", "prompt")?.draft).toBe("other field updated");
});
it("retains unknown intent on differing files until the user explicitly compares, while CAS rejections stay known", async () => {
  const f = await fixture();
  f.client.edit("agent", "prompt", "my prompt");
  f.bridge.saveAgentDocument.mockRejectedValue(Error("lost"));
  f.bridge.agentDocuments.mockResolvedValue(docs("agent", "external prompt", "memory", "b"));
  await f.client.save("agent", "prompt");
  expect(f.client.draft("agent", "prompt")).toMatchObject({
    draft: "my prompt",
    submitted: { text: "my prompt" },
    latest: { text: "external prompt" },
  });
  f.client.useLatest("agent", "prompt", true);
  f.bridge.saveAgentDocument.mockRejectedValue(Object.assign(Error("conflict"), { statusCode: 409 }));
  f.bridge.agentDocuments.mockResolvedValue(docs("agent", "newer", "memory", "c"));
  await f.client.save("agent", "prompt");
  expect(f.client.draft("agent", "prompt")?.submitted).toBeUndefined();
  expect(f.client.draft("agent", "prompt")).toMatchObject({ draft: "my prompt", latest: { text: "newer" } });
});
it("keeps background saves owned by the original Agent after subscribers unmount or switch", async () => {
  const f = await fixture(),
    saved = deferred<AgentDocument>();
  f.client.edit("agent", "prompt", "submitted");
  f.bridge.saveAgentDocument.mockReturnValue(saved.promise);
  const saving = f.client.save("agent", "prompt"),
    unsubscribe = f.client.subscribe(() => {});
  unsubscribe();
  f.bridge.agentDocuments.mockResolvedValue(docs("other", "other prompt", "other memory"));
  await f.client.load("other");
  f.client.edit("agent", "prompt", "new draft after unmount");
  saved.resolve(doc("prompt", "submitted", "d"));
  await saving;
  expect(f.client.draft("agent", "prompt")).toMatchObject({
    baseline: { text: "submitted" },
    draft: "new draft after unmount",
    saving: false,
  });
  expect(f.client.draft("other", "prompt")?.draft).toBe("other prompt");
});
