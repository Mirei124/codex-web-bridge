import { it, expect } from "vitest";
import type { KnowledgeDocument, KnowledgeList, RemoteMutationResult } from "@cwb/runtime-core";
import { RemoteKnowledgeAdapter } from "./remote";
import { makeBridge, emptySnapshot, deferred, flush, makeDevicesClient } from "../../test-bridge";
const target = { hostId: "host", instanceId: "instance" },
  id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const document: KnowledgeDocument = {
  id,
  text: "# remote",
  hash: "a".repeat(64),
  path: "/remote/knowledge/a.md",
  title: "remote",
};
const listing: KnowledgeList = {
  root: "/remote/knowledge",
  query: "",
  documents: [{ ...document, excerpt: "# remote" }],
  diagnostics: [],
  total: 1,
  matched: 1,
  offset: 0,
  limit: 20,
  hasMore: false,
};
const response = (
  result?: KnowledgeDocument,
  state: "accepted" | "unknown" | "rejected" = "accepted",
): RemoteMutationResult<KnowledgeDocument> => ({
  result,
  state: {
    hostId: target.hostId,
    phase: "connected",
    runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
  },
  operation: {
    ...target,
    requestId: "original",
    action: "saveKnowledge",
    target: id,
    requestHash: "b".repeat(64),
    state,
    createdAt: "now",
    updatedAt: "now",
    ...(state === "rejected" ? { statusCode: 409 } : {}),
  },
});
function fixture() {
  const f = makeBridge(),
    devices = makeDevicesClient(f.bridge, { hostId: "host", instanceId: "instance" }),
    adapter = new RemoteKnowledgeAdapter(devices, target);
  adapter.connection(true, 1);
  f.bridge.remoteKnowledgeList.mockResolvedValue(listing);
  f.bridge.remoteKnowledgeDocument.mockResolvedValue(document);
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  return { ...f, adapter, client: adapter.knowledge };
}
it("reads only the selected device and retains an unknown original submission without replay", async () => {
  const f = fixture(),
    stop = f.client.start();
  await flush();
  expect(f.bridge.knowledgeList).not.toHaveBeenCalled();
  f.client.edit("# submitted");
  f.bridge.saveRemoteKnowledge.mockResolvedValue(response(undefined, "unknown"));
  f.bridge.remoteKnowledgeDocument.mockRejectedValue(Error("offline"));
  await f.client.save();
  await f.client.save();
  expect(f.bridge.saveRemoteKnowledge).toHaveBeenCalledOnce();
  expect(f.bridge.saveRemoteKnowledge.mock.calls[0][0]).toMatchObject({
    ...target,
    documentId: id,
    document: { expectedHash: document.hash, text: "# submitted" },
  });
  f.adapter.connection(false, 2);
  f.adapter.connection(true, 2);
  f.bridge.remoteKnowledgeDocument.mockResolvedValue({ ...document, text: "# submitted", hash: "c".repeat(64) });
  await f.client.reconcile();
  expect(f.client.getState().drafts.get(id)?.submitted).toBeUndefined();
  expect(f.bridge.saveRemoteKnowledge).toHaveBeenCalledOnce();
  stop();
});
it("rejects late old-device reads and requires explicit CAS comparison", async () => {
  const f = fixture(),
    late = deferred<KnowledgeList>();
  f.bridge.remoteKnowledgeList.mockReturnValueOnce(late.promise);
  const stop = f.client.start();
  f.adapter.connection(false, 2);
  late.resolve(listing);
  await flush();
  expect(f.client.getState().listing).toBeUndefined();
  f.adapter.connection(true, 2);
  await f.client.refresh();
  await flush();
  f.client.edit("draft");
  f.bridge.saveRemoteKnowledge.mockResolvedValue(response(undefined, "rejected"));
  f.bridge.remoteKnowledgeDocument.mockResolvedValue({ ...document, text: "external", hash: "d".repeat(64) });
  await f.client.save();
  expect(f.client.getState().drafts.get(id)).toMatchObject({ text: "draft", latest: { text: "external" } });
  expect(f.client.getState().drafts.get(id)?.submitted).toBeUndefined();
  stop();
});

it.each([
  {
    command: { action: "delete", key: id, expectedVersion: id } as const,
    correct: { action: "trash" } as const,
    wrong: { action: "history", key: id } as const,
    reply: { trash: [] },
  },
  {
    command: { action: "move", key: id, expectedVersion: id, destination: "next" } as const,
    correct: { action: "history", key: id } as const,
    wrong: { action: "trash" } as const,
    reply: { history: [] },
  },
])(
  "does not redispatch an unknown Worker $command.action until its own source has been reread",
  async ({ command, correct, wrong, reply }) => {
    const f = fixture();
    f.bridge.mutateRemoteKnowledgeHistory.mockRejectedValueOnce(Error("lost reply"));
    await expect(f.client.history(command)).rejects.toThrow();
    f.bridge.remoteKnowledgeHistory.mockResolvedValueOnce(wrong.action === "trash" ? { trash: [] } : { history: [] });
    await f.client.history(wrong);
    await expect(f.client.history(command)).rejects.toThrow("上次操作结果未确认");
    expect(f.bridge.mutateRemoteKnowledgeHistory).toHaveBeenCalledOnce();
    f.bridge.remoteKnowledgeHistory.mockResolvedValueOnce(reply);
    await f.client.history(correct);
    f.bridge.mutateRemoteKnowledgeHistory.mockImplementationOnce(async ({ requestId }) => ({
      ...response(undefined),
      result: {},
      operation: { ...response(undefined).operation, requestId, action: "knowledgeHistory" },
    }));
    await f.client.history(command);
    expect(f.bridge.mutateRemoteKnowledgeHistory).toHaveBeenCalledTimes(2);
  },
);
