import { it, expect } from "vitest";
import type { RemoteMutationResult, SkillResourceSummary } from "@cwb/runtime-core";
import { RemoteResourcesAdapter } from "./remote";
import { makeBridge, emptySnapshot, deferred, makeDevicesClient } from "../../test-bridge";
const target = { hostId: "host", instanceId: "instance" };
const summary: SkillResourceSummary = {
  id: "skill",
  revision: 1,
  kind: "skill",
  name: "remote",
  sourceRoot: "/remote/skill",
};
function response<T>(
  result: T | undefined,
  state: "accepted" | "unknown" | "rejected" = "accepted",
  statusCode?: number,
): RemoteMutationResult<T> {
  return {
    result,
    state: { hostId: target.hostId, phase: "connected" },
    operation: {
      ...target,
      requestId: "original",
      action: "createSkill",
      target: "skill",
      requestHash: "a".repeat(64),
      state,
      createdAt: "now",
      updatedAt: "now",
      ...(statusCode ? { statusCode } : {}),
    },
  };
}
function fixture() {
  const f = makeBridge(),
    devices = makeDevicesClient(f.bridge, { hostId: "host", instanceId: "instance" }),
    adapter = new RemoteResourcesAdapter(devices, target);
  adapter.connection(true, 1);
  f.bridge.remoteSkills.mockResolvedValue([summary]);
  f.bridge.remoteMcp.mockResolvedValue([]);
  f.bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  return { ...f, adapter, client: adapter.resources };
}
it("uses only remote catalogs and sends directory grants rather than arbitrary source paths", async () => {
  const f = fixture();
  await f.client.refresh();
  expect(f.bridge.skillResources).not.toHaveBeenCalled();
  expect(f.client.summaries()).toEqual([summary]);
  f.adapter.select(
    {
      ...target,
      selectionId: "skill-grant",
      path: "/remote/skill",
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    },
    1,
  );
  f.client.create("skill");
  const id = f.client.getState().selected!;
  f.client.patch(id, { name: "new", sourceRoot: "/remote/skill" });
  f.bridge.createRemoteSkill.mockImplementation(async (input) => response({ ...summary, id: input.skill.id }));
  await f.client.save(id);
  expect(f.bridge.createRemoteSkill.mock.calls[0][0]).toMatchObject({
    ...target,
    skill: { id, name: "new", selectionId: "skill-grant" },
  });
  expect(f.bridge.createSkillResource).not.toHaveBeenCalled();
});
it("drops late reads and keeps writes unknown across a transport generation change", async () => {
  const f = fixture(),
    late = deferred<SkillResourceSummary[]>();
  f.bridge.remoteSkills.mockReturnValueOnce(late.promise);
  const reading = f.client.refresh();
  f.adapter.connection(false, 2);
  late.resolve([summary]);
  await reading;
  expect(f.client.getState().skills).toEqual([]);
  f.adapter.connection(true, 2);
  f.client.create("mcp");
  const id = f.client.getState().selected!;
  f.client.patch(id, { name: "private", command: "node" });
  const pending = deferred<RemoteMutationResult<import("@cwb/runtime-core").McpResourceSummary>>();
  f.bridge.createRemoteMcp.mockReturnValue(pending.promise);
  const save = f.client.save(id);
  await Promise.resolve();
  await Promise.resolve();
  f.adapter.connection(false, 3);
  pending.resolve(
    response({
      id,
      revision: 1,
      kind: "mcp",
      name: "private",
      transport: "stdio",
      environmentKeys: [],
      headerNames: [],
    }),
  );
  await save;
  expect(f.client.getState().drafts.get(id)?.unknown).toBe("save");
  await f.client.save(id);
  expect(f.bridge.createRemoteMcp).toHaveBeenCalledOnce();
});
it("preserves 409 draft values and never infers private MCP application from its summary", async () => {
  const f = fixture();
  f.client.open({
    id: "mcp",
    revision: 1,
    kind: "mcp",
    name: "M",
    transport: "http",
    environmentKeys: [],
    headerNames: ["Authorization"],
  });
  f.client.patch("mcp", {
    name: "keep",
    headers: [{ id: "h", key: "Authorization", value: "secret", existing: true, intent: "set" }],
  });
  f.bridge.updateRemoteMcp.mockResolvedValue(
    response<import("@cwb/runtime-core").McpResourceSummary>(undefined, "unknown"),
  );
  await f.client.save("mcp");
  f.bridge.remoteMcp.mockResolvedValue([
    {
      id: "mcp",
      revision: 2,
      kind: "mcp",
      name: "keep",
      transport: "http",
      environmentKeys: [],
      headerNames: ["Authorization"],
    },
  ]);
  await f.client.reconcile("mcp");
  expect(f.client.getState().drafts.get("mcp")).toMatchObject({ unknown: "save", headers: [{ value: "secret" }] });
  await f.client.save("mcp");
  expect(f.bridge.updateRemoteMcp).toHaveBeenCalledOnce();
  expect(f.bridge.updateRemoteMcp.mock.calls[0][0]).toMatchObject({ patch: { headers: { Authorization: "secret" } } });
});
