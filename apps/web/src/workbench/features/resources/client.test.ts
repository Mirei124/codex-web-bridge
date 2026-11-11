import { describe, it, expect } from "vitest";
import { ResourceClient } from "./client";
import { makeBridge, flush } from "../../test-bridge";
import type { AgentResourceSelection, SkillResourceSummary } from "@cwb/runtime-core";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const skill: SkillResourceSummary = { id, revision: 1, name: "A", kind: "skill", sourceRoot: "/skills/a" };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
describe("resource drafts and async isolation", () => {
  it("does not let an older Agent read roll back a successful explicit save", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge);
    bridge.agentResources.mockResolvedValue({ agentId: id, revision: 0, resourceIds: [] });
    await client.loadAgent(id);
    const old = deferred<AgentResourceSelection>();
    bridge.agentResources.mockReturnValueOnce(old.promise);
    const reading = client.loadAgent(id);
    client.toggleAgent(id, skill.id);
    bridge.selectAgentResources.mockResolvedValue({ agentId: id, revision: 1, resourceIds: [skill.id] });
    await client.saveAgent(id);
    old.resolve({ agentId: id, revision: 0, resourceIds: [] });
    await reading;
    expect(client.getState().agents.get(id)).toMatchObject({ base: { revision: 1 }, ids: [skill.id], dirty: false });
  });
  it("invalidates a stale catalog read after a successful write without leaving loading stuck", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge),
      old = deferred<SkillResourceSummary[]>();
    bridge.skillResources.mockReturnValue(old.promise);
    const reading = client.refresh();
    client.create("skill");
    const draft = client.getState().selected!;
    client.patch(draft, { name: "A", sourceRoot: "/skills/a" });
    bridge.createSkillResource.mockResolvedValue({ ...skill, id: draft });
    await client.save(draft);
    old.resolve([]);
    await reading;
    expect(client.getState().loading).toBe(false);
    expect(client.getState().skills.map((item) => item.id)).toEqual([draft]);
  });
  it("does not treat failed unknown-result reads as confirmation or repeat the mutation", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge);
    client.create("skill");
    const draft = client.getState().selected!;
    client.patch(draft, { name: "A", sourceRoot: "/skills/a" });
    bridge.createSkillResource.mockRejectedValue(new Error("lost reply"));
    await client.save(draft);
    bridge.skillResources.mockRejectedValue(new Error("offline"));
    await client.reconcile(draft);
    await client.save(draft);
    client.abandon(draft);
    client.create("skill");
    expect(client.getState().selected).toBe(draft);
    expect(bridge.createSkillResource).toHaveBeenCalledTimes(1);
    expect(client.getState().drafts.get(draft)).toMatchObject({
      unknown: "save",
      notice: expect.stringContaining("无法核对"),
    });
  });
  it("keeps private edit fields omitted, sends explicit null removal, and allows case-sensitive env keys", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge);
    client.open({
      id,
      revision: 1,
      name: "M",
      kind: "mcp",
      transport: "stdio",
      environmentKeys: ["OLD"],
      headerNames: [],
    });
    const draft = client.getState().drafts.get(id)!;
    client.patch(id, {
      env: [
        { ...draft.env[0], intent: "remove" },
        { id: "a", key: "FOO", value: "one", intent: "set", existing: false },
        { id: "b", key: "foo", value: "two", intent: "set", existing: false },
      ],
    });
    bridge.updateMcpResource.mockResolvedValue({
      id,
      revision: 2,
      name: "M",
      kind: "mcp",
      transport: "stdio",
      environmentKeys: ["FOO", "foo"],
      headerNames: [],
    });
    await client.save(id);
    expect(bridge.updateMcpResource).toHaveBeenCalledWith({
      id,
      expectedRevision: 1,
      name: "M",
      env: { OLD: null, FOO: "one", foo: "two" },
    });
    expect(
      client
        .getState()
        .drafts.get(id)
        ?.env.every((row) => row.value === ""),
    ).toBe(true);
  });
  it("keeps separate Agent drafts on delayed responses", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge),
      old = deferred<AgentResourceSelection>();
    bridge.agentResources
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue({ agentId: "b", revision: 2, resourceIds: [] });
    const first = client.loadAgent(id);
    await client.loadAgent("b");
    old.resolve({ agentId: id, revision: 3, resourceIds: [id] });
    await first;
    await flush();
    expect(client.getState().agents.get("b")?.base.revision).toBe(2);
    expect(client.getState().agents.get(id)?.base.revision).toBe(3);
  });
});
