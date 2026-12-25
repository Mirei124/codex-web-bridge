import { describe, it, expect } from "vitest";
import { DevicesClient } from "./client";
import { makeBridge, deferred, emptySnapshot } from "../../test-bridge";
import type { EngineConfigurationSummary, RemoteHost, RemoteState } from "@cwb/runtime-core";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
const target = { hostId: "host", instanceId: "instance" };
const connected: RemoteState = {
  hostId: "host",
  phase: "connected",
  runtime: { role: "worker" as const, instanceId: "instance", phase: "ready", healthy: true, cron: "suspended" },
};

function fixtureClient(bridge: DesktopBridge) {
  const client = new DevicesClient(bridge);
  client.connectPrimary({ status: "ready", instanceId: "test-runtime" });
  client.setState(connected);
  return client;
}
const profile: EngineConfigurationSummary = {
  id: "configuration",
  revision: 1,
  engine: "codex",
  name: "配置",
  model: "test-model",
  endpointOrigin: "http://localhost:1234",
  authentication: "none",
};
function workerSnapshot(agentCount: number) {
  return {
    ...target,
    snapshot: {
      ...emptySnapshot(),
      agents: Array.from({ length: agentCount }, (_, index) => ({
        id: `agent-${index}`,
        engine: "codex" as const,
      })),
    },
  };
}

it.each([0, 1, 5])("reads current Worker bindings with two calls for %i agents", async (agentCount) => {
  const { bridge } = makeBridge();
  const client = fixtureClient(bridge);
  const snapshot = workerSnapshot(agentCount);
  bridge.remoteSnapshot.mockResolvedValue(snapshot);
  bridge.remoteEngineConfigurations.mockResolvedValue([
    { ...profile, boundAgents: agentCount ? [{ id: "agent-0" }] : [] },
  ]);
  bridge.remoteAgentEngineConfiguration.mockImplementation(async ({ agentId }) => ({
    agentId,
    configurationId: agentId === "agent-0" ? profile.id : null,
  }));
  expect(await client.refresh(target)).toBe(true);
  expect(client.getSnapshot().workspaces.host?.bindings).toEqual(
    Object.fromEntries(snapshot.snapshot.agents.map(({ id }, index) => [id, index === 0 ? profile.id : null])),
  );
  expect(bridge.remoteSnapshot.mock.calls).toEqual([[target]]);
  expect(bridge.remoteEngineConfigurations.mock.calls).toEqual([[target]]);
  expect(bridge.remoteAgentEngineConfiguration).not.toHaveBeenCalled();
});

it.each([
  ["empty", []],
  ["legacy metadata", [{ ...profile }]],
  [
    "conflicting binding",
    [
      { ...profile, boundAgents: [{ id: "agent-0" }] },
      { ...profile, id: "other", boundAgents: [{ id: "agent-0" }] },
    ],
  ],
  ["wrong engine", [{ ...profile, engine: "claude", boundAgents: [{ id: "agent-0" }] }]],
  ["unknown Agent", [{ ...profile, boundAgents: [{ id: "different-agent" }] }]],
] satisfies [string, EngineConfigurationSummary[]][])(
  "uses individual reads for %s configuration data",
  async (_, profiles) => {
    const { bridge } = makeBridge();
    const client = fixtureClient(bridge);
    bridge.remoteSnapshot.mockResolvedValue(workerSnapshot(2));
    bridge.remoteEngineConfigurations.mockResolvedValue(profiles);
    bridge.remoteAgentEngineConfiguration.mockImplementation(async ({ agentId }) => ({
      agentId,
      configurationId: agentId === "agent-0" ? null : profile.id,
    }));
    expect(await client.refresh(target)).toBe(true);
    expect(client.getSnapshot().workspaces.host?.bindings).toEqual({ "agent-0": null, "agent-1": profile.id });
    expect(bridge.remoteAgentEngineConfiguration.mock.calls).toEqual([
      [{ ...target, agentId: "agent-0" }],
      [{ ...target, agentId: "agent-1" }],
    ]);
  },
);

it("replaces a previous binding with a rebind or unbound result without merging metadata", async () => {
  const { bridge } = makeBridge();
  const client = fixtureClient(bridge);
  bridge.remoteSnapshot.mockResolvedValue(workerSnapshot(2));
  bridge.remoteEngineConfigurations
    .mockResolvedValueOnce([{ ...profile, boundAgents: [{ id: "agent-0" }] }])
    .mockResolvedValueOnce([{ ...profile, id: "replacement", boundAgents: [{ id: "agent-1" }] }]);
  await client.refresh(target);
  expect(client.getSnapshot().workspaces.host?.bindings).toEqual({ "agent-0": profile.id, "agent-1": null });
  await client.refresh(target);
  expect(client.getSnapshot().workspaces.host?.bindings).toEqual({ "agent-0": null, "agent-1": "replacement" });
  expect(bridge.remoteAgentEngineConfiguration).not.toHaveBeenCalled();
});

it.each(["wrong Agent", "failed lookup", "changed instance"] as const)(
  "does not publish partial compatibility reads after a %s",
  async (failure) => {
    const { bridge } = makeBridge();
    const client = fixtureClient(bridge);
    bridge.remoteSnapshot.mockResolvedValue(workerSnapshot(2));
    bridge.remoteHostState.mockResolvedValue(connected);
    bridge.remoteEngineConfigurations.mockResolvedValue([{ ...profile }]);
    bridge.remoteAgentEngineConfiguration.mockImplementation(async ({ agentId }) => {
      if (agentId === "agent-0") return { agentId, configurationId: profile.id };
      if (failure === "failed lookup") throw new Error("test read failure");
      if (failure === "changed instance")
        client.setState({ ...connected, runtime: { ...connected.runtime!, instanceId: "new" } });
      return { agentId: failure === "wrong Agent" ? "different-agent" : agentId, configurationId: null };
    });
    await expect(client.refresh(target)).rejects.toThrow();
    expect(client.getSnapshot().workspaces.host).toBeUndefined();
    expect(bridge.remoteAgentEngineConfiguration).toHaveBeenCalledTimes(2);
  },
);
describe("device client captured async boundaries", () => {
  it("waits for a background snapshot before submitting without disabling editing", async () => {
    const { bridge } = makeBridge();
    const snapshot = deferred<{ hostId: string; instanceId: string; snapshot: RuntimeSnapshot }>();
    bridge.remoteSnapshot.mockReturnValue(snapshot.promise);
    const client = fixtureClient(bridge);
    const read = client.refresh(target);
    expect(client.getSnapshot().busy.host).toBeUndefined();
    let submitted = false;
    const write = client.run("host", async () => {
      submitted = true;
      return "accepted";
    });
    await Promise.resolve();
    expect(submitted).toBe(false);
    snapshot.resolve({ ...target, snapshot: emptySnapshot() });
    await read;
    expect(await write).toBe("accepted");
    expect(client.getSnapshot().busy.host).toBe(false);
  });
  it("does not let an old inspection roll back a completed connection or new journal", async () => {
    const { bridge } = makeBridge();
    const old = deferred<RemoteState>();
    bridge.remoteHostState.mockReturnValueOnce(old.promise);
    bridge.connectRemoteHost.mockResolvedValue(connected);
    bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
    const client = fixtureClient(bridge);
    const inspecting = client.inspect("host");
    await client.connect("host", "ephemeral");
    old.resolve({ hostId: "host", phase: "disconnected" });
    await inspecting;
    expect(client.getSnapshot().states.host).toEqual(connected);
    expect(client.getSnapshot().connections.host).toBe(1);
  });
  it("ignores an older inventory result and never auto-connects during inspection", async () => {
    const { bridge } = makeBridge();
    const old = deferred<RemoteHost[]>();
    bridge.remoteHosts.mockReturnValueOnce(old.promise).mockResolvedValueOnce([{ id: "new" } as RemoteHost]);
    const client = fixtureClient(bridge);
    const first = client.inventory();
    await client.inventory();
    old.resolve([]);
    await first;
    expect(client.getSnapshot().hosts[0].id).toBe("new");
    expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  });
  it("keeps resolved unknown envelopes distinct from success and never replays", async () => {
    const { bridge } = makeBridge();
    const client = fixtureClient(bridge);
    const operation = {
      requestId: "fixed",
      ...target,
      action: "sendMessage" as const,
      target: "execution",
      requestHash: "hash",
      state: "unknown" as const,
      createdAt: "now",
      updatedAt: "now",
    };
    bridge.sendRemoteMessage.mockResolvedValue({ operation, state: connected });
    const input = {
      ...target,
      requestId: "fixed",
      execution: { id: "execution", conversationId: "conversation", input: "draft" },
    };
    await expect(client.mutation(target, () => bridge.sendRemoteMessage(input))).rejects.toThrow("未确认");
    expect(client.getSnapshot().mutations.host[0].state).toBe("unknown");
    expect(bridge.sendRemoteMessage).toHaveBeenCalledTimes(1);
    expect(bridge.remoteSnapshot).not.toHaveBeenCalled();
  });
});

it("gives one foreground intent priority over queued workspace polling without replaying a write", async () => {
  const { bridge } = makeBridge(),
    client = fixtureClient(bridge),
    held = deferred<void>(),
    order: string[] = [];
  const first = client.workspaceRead("host", async () => {
    order.push("read1");
    await held.promise;
  });
  const second = client.workspaceRead("host", async () => {
    order.push("read2");
  });
  let writes = 0;
  const write = client.run("host", async () => {
    writes++;
    order.push("write");
    return "accepted";
  });
  await Promise.resolve();
  expect(writes).toBe(0);
  held.resolve();
  await Promise.all([first, second, write]);
  expect(order).toEqual(["read1", "write", "read2"]);
  expect(writes).toBe(1);
});
