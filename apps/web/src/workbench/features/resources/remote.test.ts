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

it("explains a rejected MCP create only after a same-device public catalog confirms a normalized name collision", async () => {
  const f = fixture();
  f.client.create("mcp");
  const id = f.client.getState().selected!;
  f.client.patch(id, { name: " Shared ", command: "node" });
  f.bridge.createRemoteMcp.mockImplementation(async (input) => ({
    ...response(undefined, "rejected", 409),
    state: {
      hostId: target.hostId,
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    },
    operation: {
      ...response(undefined, "rejected", 409).operation,
      requestId: input.requestId,
      action: "createMcp",
      target: id,
    },
  }));
  f.bridge.remoteMcp.mockResolvedValue([
    {
      id: "existing",
      revision: 1,
      kind: "mcp",
      name: "SHARED",
      transport: "stdio",
      environmentKeys: [],
      headerNames: [],
    },
  ]);
  await f.client.save(id);
  expect(f.client.getState().drafts.get(id)).toMatchObject({
    error: "此设备已有同名 MCP，请编辑已有登记或更换名称。",
    unknown: undefined,
    name: " Shared ",
  });
  expect(f.bridge.remoteMcp).toHaveBeenCalledWith(target);
  expect(f.bridge.mcpResources).not.toHaveBeenCalled();
  expect(f.bridge.createRemoteMcp).toHaveBeenCalledOnce();
});
it("preserves the remote rejection if no current same-device catalog can confirm the conflict", async () => {
  const f = fixture();
  f.client.create("mcp");
  const id = f.client.getState().selected!;
  f.client.patch(id, { name: " Shared ", command: "node" });
  f.bridge.createRemoteMcp.mockRejectedValue(Object.assign(new Error("远端未接受此操作。"), { statusCode: 409 }));
  f.bridge.remoteMcp.mockRejectedValue(new Error("unavailable"));
  await f.client.save(id);
  expect(f.client.getState().drafts.get(id)).toMatchObject({ error: "远端未接受此操作。", unknown: undefined });
  expect(f.bridge.createRemoteMcp).toHaveBeenCalledOnce();
});

it("does not classify a duplicate from a catalog returned after the connection changes", async () => {
  const f = fixture();
  f.client.create("mcp");
  const id = f.client.getState().selected!;
  f.client.patch(id, { name: "shared", command: "node" });
  f.bridge.createRemoteMcp.mockRejectedValue(Object.assign(new Error("远端未接受此操作。"), { statusCode: 409 }));
  const started = deferred<void>();
  const catalog = deferred<Awaited<ReturnType<typeof f.bridge.remoteMcp>>>();
  f.bridge.remoteMcp.mockImplementationOnce(() => {
    started.resolve();
    return catalog.promise;
  });
  const saving = f.client.save(id);
  await started.promise;
  f.adapter.connection(false, 2);
  catalog.resolve([
    { id: "other", revision: 1, kind: "mcp", name: "SHARED", transport: "stdio", environmentKeys: [], headerNames: [] },
  ]);
  await saving;
  expect(f.client.getState().drafts.get(id)?.error).toBe("远端未接受此操作。");
  expect(f.bridge.createRemoteMcp).toHaveBeenCalledOnce();
});

it("does not attribute an undispatched busy conflict to a matching MCP name", async () => {
  const f = fixture();
  const inFlight = deferred<void>();
  const existing = f.adapter.devices.run(target.hostId, () => inFlight.promise);
  f.client.create("mcp");
  const id = f.client.getState().selected!;
  f.client.patch(id, { name: "shared", command: "node" });
  f.bridge.remoteMcp.mockResolvedValue([
    { id: "other", revision: 1, kind: "mcp", name: "SHARED", transport: "stdio", environmentKeys: [], headerNames: [] },
  ]);
  await f.client.save(id);
  expect(f.client.getState().drafts.get(id)?.error).toMatch(/设备正在处理另一项操作/);
  expect(f.bridge.createRemoteMcp).not.toHaveBeenCalled();
  inFlight.resolve();
  await existing;
});
