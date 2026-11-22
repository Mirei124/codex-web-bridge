import { it, expect } from "vitest";
import type { AgentDocuments } from "@cwb/desktop-contracts";
import type { AgentDocument, RemoteMutationResult } from "@cwb/runtime-core";
import { RemoteAgentDocumentsAdapter } from "./remote";
import { makeBridge, emptySnapshot, deferred, flush, makeDevicesClient } from "../../test-bridge";
const target = { hostId: "host", instanceId: "instance" };
const doc: AgentDocument = { field: "memory", text: "original", hash: "a".repeat(64) };
const files: AgentDocuments = {
  agentId: "agent",
  prompt: { ...doc, field: "prompt" },
  memory: doc,
  paths: { prompt: "/remote/agent/prompt.md", memory: "/remote/agent/memory.md" },
  writes: [],
};
function response(result?: AgentDocument): RemoteMutationResult<AgentDocument> {
  return {
    result,
    state: {
      hostId: target.hostId,
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    },
    operation: {
      ...target,
      requestId: "original-op",
      action: "saveAgentDocument",
      target: "agent",
      requestHash: "b".repeat(64),
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
    },
  };
}
function fixture() {
  const f = makeBridge(),
    devices = makeDevicesClient(f.bridge, [
      { hostId: "host", instanceId: "instance" },
      { hostId: "other", instanceId: "other-instance" },
    ]),
    adapter = new RemoteAgentDocumentsAdapter(devices, target);
  adapter.connection(true, 1);
  f.bridge.remoteAgentDocuments.mockResolvedValue(files);
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  return { ...f, adapter, client: adapter.documents };
}
it("discards reads from an old connection and never touches local Agent files", async () => {
  const f = fixture(),
    late = deferred<AgentDocuments>();
  f.bridge.remoteAgentDocuments.mockReturnValue(late.promise);
  const reading = f.client.load("agent");
  f.adapter.connection(false, 2);
  late.resolve(files);
  await reading;
  expect(f.client.getState().documents.size).toBe(0);
  expect(f.bridge.agentDocuments).not.toHaveBeenCalled();
});
it("keeps the original write unknown after a late ACK and reads exact proof only after reconnect", async () => {
  const f = fixture();
  await f.client.load("agent");
  f.client.edit("agent", "memory", "submitted");
  const late = deferred<RemoteMutationResult<AgentDocument>>();
  f.bridge.saveRemoteAgentDocument.mockReturnValue(late.promise);
  const saving = f.client.save("agent", "memory");
  await flush();
  f.client.edit("agent", "memory", "later");
  f.adapter.connection(false, 2);
  late.resolve(response({ ...doc, text: "submitted", hash: "c".repeat(64) }));
  await saving;
  await f.client.save("agent", "memory");
  expect(f.bridge.saveRemoteAgentDocument).toHaveBeenCalledOnce();
  expect(f.bridge.saveRemoteAgentDocument.mock.calls[0][0]).toMatchObject({
    ...target,
    agentId: "agent",
    field: "memory",
    text: "submitted",
    expectedHash: doc.hash,
  });
  expect(f.client.draft("agent", "memory")).toMatchObject({ draft: "later", submitted: { text: "submitted" } });
  f.adapter.connection(true, 2);
  f.bridge.remoteAgentDocuments.mockResolvedValue({
    ...files,
    memory: { ...doc, text: "submitted", hash: "c".repeat(64) },
  });
  await f.client.load("agent");
  expect(f.client.draft("agent", "memory")?.submitted).toBeUndefined();
  expect(f.client.draft("agent", "memory")?.draft).toBe("later");
  expect(f.bridge.saveAgentDocument).not.toHaveBeenCalled();
});
it("isolates identical Agent IDs on different execution devices", async () => {
  const f = fixture(),
    second = new RemoteAgentDocumentsAdapter(f.adapter.devices, { hostId: "other", instanceId: "other-instance" });
  second.connection(true, 1);
  f.bridge.remoteAgentDocuments.mockImplementation(async (input) => ({
    ...files,
    memory: { ...doc, text: input.hostId },
  }));
  await f.client.load("agent");
  await second.documents.load("agent");
  f.client.edit("agent", "memory", "private draft");
  expect(f.client.draft("agent", "memory")?.draft).toBe("private draft");
  expect(second.documents.draft("agent", "memory")?.draft).toBe("other");
});
