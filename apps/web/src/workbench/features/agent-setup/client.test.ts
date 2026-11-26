import { expect, it } from "vitest";
import type { AgentSetupReceipt } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot, deferred } from "../../test-bridge";
import { AgentSetupClient } from "./client";
const ready = { status: "ready" as const, instanceId: "server-a" };
async function setup() {
  const f = makeBridge(),
    client = new AgentSetupClient(f.bridge);
  client.connect(ready);
  client.engines(emptySnapshot().engines);
  await client.load();
  return { ...f, client };
}
it("prefers matching managed profile and defaults only when missing; no partial second write is needed", async () => {
  const { bridge, client } = await setup();
  bridge.engineConfigurations.mockResolvedValue([
    {
      id: "p",
      revision: 1,
      engine: "codex",
      name: "Managed",
      model: "model",
      authentication: "none",
      endpoint: "fixture",
    } as never,
  ]);
  await client.load();
  expect(client.getState().configurationId).toBe("p");
  expect(client.getState().setDefault).toBe(true);
  client.change({ name: "助手" });
  await client.submit();
  expect(bridge.setupAgent).toHaveBeenCalledWith(
    expect.objectContaining({
      engine: "codex",
      configurationId: "p",
      setDefault: true,
      expectedPreferencesRevision: 0,
      name: "助手",
    }),
  );
  expect(bridge.createAgent).not.toHaveBeenCalled();
  expect(bridge.selectAgentEngineConfiguration).not.toHaveBeenCalled();
  expect(bridge.saveWorkbenchPreferences).not.toHaveBeenCalled();
});
it("unknown setup is only read and can be abandoned without losing original receipt identity", async () => {
  const { bridge, client } = await setup();
  client.change({ name: "助手" });
  bridge.setupAgent.mockRejectedValueOnce(Error("lost ACK"));
  await client.submit();
  const original = client.getState().pending!;
  await client.submit();
  await client.check();
  expect(bridge.setupAgent).toHaveBeenCalledTimes(1);
  expect(client.getState().pending).toEqual(original);
  client.abandon();
  expect(client.getState().id).not.toBe(original.id);
  expect(client.getState().abandoned.get(original.id)?.intent).toEqual(original);
  bridge.agentSetupReceipt.mockResolvedValueOnce({
    state: "accepted",
    intent: original,
    agent: { id: original.agentId, engine: original.engine, name: original.name },
    configurationId: null,
  });
  await client.check(original.id);
  expect(client.getState().abandoned.get(original.id)?.receipt?.agent.id).toBe(original.agentId);
});
it("late setup ACK after switching Server cannot become a new Server Agent", async () => {
  const { bridge, client } = await setup();
  client.change({ name: "助手" });
  const pending = deferred<AgentSetupReceipt>();
  bridge.setupAgent.mockReturnValueOnce(pending.promise);
  const sending = client.submit(),
    original = client.getState().pending!;
  client.connect({ ...ready, instanceId: "server-b" });
  pending.resolve({
    state: "accepted",
    intent: original,
    agent: { id: original.agentId, engine: original.engine },
    configurationId: null,
  });
  await sending;
  expect(client.getState().receipt).toBeUndefined();
  expect(client.getState().name).toBe("Codex 助理");
});
