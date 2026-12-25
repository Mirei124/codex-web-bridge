import { describe, expect, it } from "vitest";
import type { KnowledgeDocument, KnowledgeList } from "@cwb/runtime-core";
import { KnowledgeClient } from "./client";
import { makeBridge, flush } from "../../test-bridge";
const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
function document(
  id: string,
  hash = id === a ? "a" : "b",
  text = id === a ? "# A\noriginal" : "# B\nsecond",
): KnowledgeDocument {
  return { id, text, hash: hash.repeat(64), title: id === a ? "A" : "B", path: `/data/knowledge/${id}.md` };
}
function list(documents = [document(a), document(b)]): KnowledgeList {
  return {
    root: "/data/knowledge",
    query: "",
    documents: documents.map((item) => ({ ...item, excerpt: item.text })),
    diagnostics: [],
    total: documents.length,
    matched: documents.length,
    offset: 0,
    limit: 20,
    hasMore: false,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function setup() {
  const { bridge } = makeBridge();
  bridge.knowledgeList.mockResolvedValue(list());
  bridge.knowledgeDocument.mockImplementation(async (id) => document(id));
  const client = new KnowledgeClient(bridge),
    stop = client.start();
  await flush();
  return { bridge, client, stop };
}
describe("knowledge draft and async isolation", () => {
  it("keeps B loading independent from a failed background save/read of A", async () => {
    const { bridge, client, stop } = await setup();
    client.edit("# A\nlocal draft");
    const saveA = deferred<KnowledgeDocument>(),
      readA = deferred<KnowledgeDocument>(),
      readB = deferred<KnowledgeDocument>();
    bridge.saveKnowledgeDocument.mockReturnValue(saveA.promise);
    const saving = client.save();
    bridge.knowledgeDocument.mockImplementation((id) => (id === a ? readA.promise : readB.promise));
    client.select(b);
    saveA.reject(new Error("conflict"));
    await flush();
    readA.resolve(document(a, "c", "# A\nexternal"));
    await saving;
    expect(client.getState()).toMatchObject({ selectedId: b, loadingDocument: true });
    readB.resolve(document(b));
    await flush();
    expect(client.getState().loadingDocument).toBe(false);
    expect(client.getState().drafts.get(b)?.base?.text).toContain("second");
    expect(client.getState().drafts.get(a)).toMatchObject({
      text: "# A\nlocal draft",
      latest: { hash: "c".repeat(64) },
    });
    stop();
  });
  it("ignores an older after-save verification when a newer read of the same document has started", async () => {
    const { bridge, client, stop } = await setup();
    client.edit("# A\ndraft");
    const old = deferred<KnowledgeDocument>(),
      fresh = deferred<KnowledgeDocument>();
    bridge.saveKnowledgeDocument.mockRejectedValue(new Error("conflict"));
    bridge.knowledgeDocument.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const saving = client.save();
    await flush();
    const refreshing = client.refresh();
    old.resolve(document(a, "c", "old external"));
    await saving;
    expect(client.getState().loadingDocument).toBe(true);
    fresh.resolve(document(a, "d", "new external"));
    await refreshing;
    expect(client.getState().drafts.get(a)?.latest?.hash).toBe("d".repeat(64));
    expect(client.getState().drafts.get(a)?.text).toBe("# A\ndraft");
    stop();
  });
  it("preserves new typing and fences an older read which resolves after a successful save", async () => {
    const { bridge, client, stop } = await setup();
    client.edit("# A\nsubmitted");
    const saved = deferred<KnowledgeDocument>(),
      oldRead = deferred<KnowledgeDocument>();
    bridge.saveKnowledgeDocument.mockReturnValue(saved.promise);
    const saving = client.save();
    bridge.knowledgeDocument.mockReturnValueOnce(oldRead.promise);
    const refreshing = client.refresh();
    client.edit("# A\nnew typing");
    saved.resolve(document(a, "c", "# A\nsubmitted"));
    await saving;
    oldRead.resolve(document(a));
    await refreshing;
    expect(client.getState().drafts.get(a)).toMatchObject({
      base: { hash: "c".repeat(64) },
      text: "# A\nnew typing",
      saving: false,
    });
    stop();
  });
  it("does not let a successful listing hide a selected document read failure", async () => {
    const { bridge, client, stop } = await setup();
    const listing = deferred<KnowledgeList>();
    bridge.knowledgeList.mockReturnValueOnce(listing.promise);
    bridge.knowledgeDocument.mockRejectedValueOnce(new Error("document moved"));
    client.select(b);
    const refreshing = client.refresh();
    await flush();
    listing.resolve(list());
    await refreshing;
    expect(client.getState().documentError).toBe("document moved");
    expect(client.getState().loadingDocument).toBe(false);
    stop();
  });
  it("fences old list responses across stop/start and keeps creation IDs fixed after a lost response", async () => {
    const { bridge } = makeBridge();
    const old = deferred<KnowledgeList>(),
      fresh = deferred<KnowledgeList>();
    bridge.knowledgeList.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    bridge.knowledgeDocument.mockImplementation(async (id) => document(id));
    const client = new KnowledgeClient(bridge);
    client.start()();
    const stop = client.start();
    fresh.resolve(list([document(b)]));
    await flush();
    old.resolve(list([document(a)]));
    await flush();
    expect(client.getState().listing?.documents[0].id).toBe(b);
    client.createDraft();
    const id = client.getState().selectedId!;
    client.edit("# New\ndraft");
    bridge.createKnowledgeDocument.mockRejectedValue(new Error("response lost"));
    bridge.knowledgeDocument.mockRejectedValue(new Error("not found"));
    await client.save();
    await client.save();
    expect(bridge.createKnowledgeDocument.mock.calls.map((call) => call[0].id)).toEqual([id]);
    expect(client.getState().drafts.get(id)?.text).toBe("# New\ndraft");
    stop();
  });
});

it("retains original submitted text across lost ACK, failed reads and new typing until exact read proof", async () => {
  const { bridge, client, stop } = await setup();
  client.edit("# A\nsubmitted");
  const pending = deferred<KnowledgeDocument>();
  bridge.saveKnowledgeDocument.mockReturnValue(pending.promise);
  bridge.knowledgeDocument.mockRejectedValue(new Error("offline"));
  const saving = client.save();
  client.edit("# A\nlater typing");
  pending.reject(new Error("lost acknowledgement"));
  await saving;
  expect(client.getState().drafts.get(a)).toMatchObject({
    text: "# A\nlater typing",
    submitted: { text: "# A\nsubmitted", expectedHash: "a".repeat(64) },
  });
  await client.save();
  expect(bridge.saveKnowledgeDocument).toHaveBeenCalledOnce();
  await client.reconcile();
  expect(client.getState().drafts.get(a)?.submitted).toBeDefined();
  bridge.knowledgeDocument.mockResolvedValue(document(a, "c", "# A\nsubmitted"));
  await client.reconcile();
  expect(client.getState().drafts.get(a)).toMatchObject({
    text: "# A\nlater typing",
    base: { text: "# A\nsubmitted" },
  });
  expect(client.getState().drafts.get(a)?.submitted).toBeUndefined();
  stop();
});
it("requires explicit comparison before releasing unknown intent when current file differs", async () => {
  const { bridge, client, stop } = await setup();
  client.edit("my edit");
  bridge.saveKnowledgeDocument.mockRejectedValue(new Error("lost"));
  bridge.knowledgeDocument.mockResolvedValue(document(a, "c", "other edit"));
  await client.save();
  expect(client.getState().drafts.get(a)).toMatchObject({
    submitted: { text: "my edit" },
    latest: { text: "other edit" },
  });
  await client.save();
  expect(bridge.saveKnowledgeDocument).toHaveBeenCalledOnce();
  client.useLatest(true);
  expect(client.getState().drafts.get(a)).toMatchObject({ text: "my edit", base: { hash: "c".repeat(64) } });
  expect(client.getState().drafts.get(a)?.submitted).toBeUndefined();
  stop();
});
it("keeps a missing unknown create locked and permits explicitly abandoning only its editing draft", async () => {
  const { bridge, client, stop } = await setup();
  client.createDraft();
  const id = client.getState().selectedId!;
  bridge.createKnowledgeDocument.mockRejectedValue(new Error("lost"));
  bridge.knowledgeDocument.mockRejectedValue(Object.assign(Error("missing"), { statusCode: 404 }));
  await client.save();
  await client.save();
  expect(bridge.createKnowledgeDocument).toHaveBeenCalledOnce();
  expect(client.getState().drafts.get(id)?.submitted).toBeDefined();
  client.abandonUnknown();
  expect(client.getState().drafts.has(id)).toBe(false);
  expect(bridge.createKnowledgeDocument).toHaveBeenCalledOnce();
  stop();
});

it.each([
  {
    command: { action: "delete", key: a, expectedVersion: b } as const,
    correct: { action: "trash" } as const,
    wrong: { action: "history", key: a } as const,
    reply: { trash: [] },
  },
  {
    command: { action: "move", key: a, expectedVersion: b, destination: "next" } as const,
    correct: { action: "history", key: a } as const,
    wrong: { action: "trash" } as const,
    reply: { history: [] },
  },
])(
  "requires a fresh matching read after an unknown $command.action operation",
  async ({ command, correct, wrong, reply }) => {
    const { bridge } = makeBridge(),
      client = new KnowledgeClient(bridge);
    const early = deferred<Awaited<ReturnType<typeof bridge.knowledgeHistory>>>();
    bridge.knowledgeHistory.mockReturnValueOnce(early.promise).mockRejectedValueOnce(Error("lost reply"));
    const oldRead = client.history(correct);
    await expect(client.history(command)).rejects.toThrow("lost reply");
    early.resolve(reply);
    await oldRead;
    await expect(client.history(command)).rejects.toThrow("上次操作结果未确认");
    bridge.knowledgeHistory.mockResolvedValueOnce(wrong.action === "trash" ? { trash: [] } : { history: [] });
    await client.history(wrong);
    await expect(client.history(command)).rejects.toThrow("上次操作结果未确认");
    bridge.knowledgeHistory.mockRejectedValueOnce(Error("read failed"));
    await expect(client.history(correct)).rejects.toThrow("read failed");
    await expect(client.history(command)).rejects.toThrow("上次操作结果未确认");
    bridge.knowledgeHistory.mockResolvedValueOnce({});
    await client.history(correct);
    await expect(client.history(command)).rejects.toThrow("上次操作结果未确认");
    bridge.knowledgeHistory.mockResolvedValueOnce(reply);
    await client.history(correct);
    bridge.knowledgeHistory.mockResolvedValueOnce({});
    await client.history(command);
    expect(bridge.knowledgeHistory.mock.calls.filter(([input]) => input.action === command.action)).toHaveLength(2);
  },
);

it("checks a snapshot cleanup through version history even when the document is in the trash", async () => {
  const { bridge } = makeBridge(),
    client = new KnowledgeClient(bridge);
  const trash = [
    {
      key: a,
      last: {
        id: a,
        version: b,
        hash: "a".repeat(64),
        actor: "user" as const,
        at: 1,
        pins: { revision: 0, agentIds: [], projectIds: [], global: false },
      },
      deletedAt: 2,
      deletedBy: "user" as const,
    },
  ];
  bridge.knowledgeHistory.mockResolvedValueOnce({ trash });
  await client.history({ action: "trash" });
  const clear = { action: "clear", key: a, versions: [b] } as const;
  bridge.knowledgeHistory.mockRejectedValueOnce(Error("lost reply"));
  await expect(client.history({ ...clear, versions: [...clear.versions] })).rejects.toThrow("lost reply");
  bridge.knowledgeHistory.mockResolvedValueOnce({ trash });
  await client.history({ action: "trash" });
  await expect(client.history({ ...clear, versions: [...clear.versions] })).rejects.toThrow("上次操作结果未确认");
  bridge.knowledgeHistory.mockResolvedValueOnce({ history: [] });
  await client.history({ action: "history", key: a });
  bridge.knowledgeHistory.mockResolvedValueOnce({});
  await client.history({ ...clear, versions: [...clear.versions] });
  expect(bridge.knowledgeHistory.mock.calls.filter(([input]) => input.action === "clear")).toHaveLength(2);
});

it("remembers successful trash transitions and does not let an older trash response misclassify a later restore", async () => {
  const { bridge } = makeBridge(),
    client = new KnowledgeClient(bridge);
  const restored = { ...document(a), historyKey: a, version: b };
  const trash = [
    {
      key: a,
      last: {
        id: a,
        version: b,
        hash: restored.hash,
        pins: { revision: 0, agentIds: [], projectIds: [], global: false },
        actor: "user" as const,
        at: 1,
      },
      deletedAt: 2,
      deletedBy: "user" as const,
    },
  ];
  bridge.knowledgeHistory.mockResolvedValueOnce({ trash });
  await client.history({ action: "trash" });
  const early = deferred<Awaited<ReturnType<typeof bridge.knowledgeHistory>>>();
  bridge.knowledgeHistory.mockReturnValueOnce(early.promise);
  const olderRead = client.history({ action: "trash" });
  const restore = { action: "restore", key: a, expectedVersion: b, version: b } as const;
  bridge.knowledgeHistory.mockResolvedValueOnce({ document: restored });
  await client.history(restore);
  early.resolve({ trash });
  await olderRead;
  bridge.knowledgeHistory.mockRejectedValueOnce(Error("lost restore response"));
  await expect(client.history(restore)).rejects.toThrow("lost restore response");
  expect(client.getState().unknownHistory.get(a)?.source).toBe("history");
});

it("uses the trash membership at restore dispatch even if an in-flight read later observes deletion from trash", async () => {
  const { bridge } = makeBridge(),
    client = new KnowledgeClient(bridge);
  const trash = [
    {
      key: a,
      last: {
        id: a,
        version: b,
        hash: "a".repeat(64),
        pins: { revision: 0, agentIds: [], projectIds: [], global: false },
        actor: "user" as const,
        at: 1,
      },
      deletedAt: 2,
      deletedBy: "user" as const,
    },
  ];
  bridge.knowledgeHistory.mockResolvedValueOnce({ trash });
  await client.history({ action: "trash" });
  const original = deferred<Awaited<ReturnType<typeof bridge.knowledgeHistory>>>();
  bridge.knowledgeHistory.mockReturnValueOnce(original.promise);
  const restore = client.history({ action: "restore", key: a, expectedVersion: b, version: b });
  bridge.knowledgeHistory.mockResolvedValueOnce({ trash: [] });
  await client.history({ action: "trash" });
  original.reject(Error("lost reply"));
  await expect(restore).rejects.toThrow("lost reply");
  expect(client.getState().unknownHistory.get(a)?.source).toBe("trash");
});

it.each([
  { mode: "background", id: a, statusCode: 404, suppress: true },
  { mode: "background", id: a, statusCode: 403, suppress: false },
  { mode: "background", id: b, statusCode: 404, suppress: false },
  { mode: "manual", id: a, statusCode: 404, suppress: false },
] as const)(
  "only hides an expected background 404 for the pending deletion: $mode $id $statusCode",
  async ({ mode, id, statusCode, suppress }) => {
    const { bridge, client, stop } = await setup();
    bridge.knowledgeDocument.mockImplementation(async (id) => ({ ...document(id), historyKey: id, version: id }));
    client.select(id);
    await flush();
    client.edit("保留的草稿");
    const remove = { action: "delete", key: a, expectedVersion: a } as const;
    bridge.knowledgeHistory.mockRejectedValueOnce(Error("lost reply"));
    await expect(client.history(remove)).rejects.toThrow("lost reply");
    bridge.knowledgeDocument.mockRejectedValue(Object.assign(Error("read failed"), { statusCode }));
    await client.refresh(mode);
    expect(client.getState().drafts.get(id)).toMatchObject({ text: "保留的草稿" });
    expect(client.getState().drafts.get(id)?.error).toBe(suppress ? undefined : "read failed");
    await expect(client.history(remove)).rejects.toThrow("上次操作结果未确认");
    expect(bridge.knowledgeHistory).toHaveBeenCalledOnce();
    stop();
  },
);

it("retains a pending delete across reopen and ignores a late background read from the prior document", async () => {
  const { bridge, client, stop } = await setup();
  bridge.knowledgeDocument.mockImplementation(async (id) => ({ ...document(id), historyKey: id, version: id }));
  client.select(a);
  await flush();
  client.edit("草稿仍在");
  const remove = { action: "delete", key: a, expectedVersion: a } as const;
  bridge.knowledgeHistory.mockRejectedValueOnce(Error("lost reply"));
  await expect(client.history(remove)).rejects.toThrow("lost reply");
  const old = deferred<KnowledgeDocument>();
  bridge.knowledgeDocument.mockReturnValueOnce(old.promise);
  const read = client.refresh("background");
  stop();
  bridge.knowledgeDocument.mockRejectedValueOnce(Object.assign(Error("old path missing"), { statusCode: 404 }));
  const stopAgain = client.start();
  await flush();
  expect(client.getState().drafts.get(a)?.error).toBeUndefined();
  client.select(b);
  old.reject(Object.assign(Error("delayed previous error"), { statusCode: 403 }));
  await read;
  await flush();
  expect(client.getState().selectedId).toBe(b);
  expect(client.getState().drafts.get(a)).toMatchObject({ text: "草稿仍在" });
  expect(client.getState().drafts.get(a)?.error).toBeUndefined();
  await expect(client.history(remove)).rejects.toThrow("上次操作结果未确认");
  stopAgain();
});
