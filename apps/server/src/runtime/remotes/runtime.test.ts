import { afterEach, it, expect, vi } from "vitest";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { SshConnection, CommandResult } from "@cwb/remote-runtime";
import type { EngineStartRequest, GroupHistoryPage } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { HostKeyError } from "./host-key.js";
import { RemoteHostService } from "./service.js";
import { RemoteHostStore } from "./store.js";
import { RemoteError } from "./types.js";
async function waitForHostIdle(manager: RemoteHostService, hostId: string) {
  await vi.waitFor(async () => {
    // Let the poll queued by the successful tick reach the host before checking its lock.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(manager["tasks"].has(hostId)).toBe(false);
  });
}

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup(
  password = "fixture-ssh-password",
  options: {
    single?: boolean;
    skipConnect?: boolean;
    credentialPatch?: Record<string, unknown>;
    onStart?: (request: EngineStartRequest, service: RuntimeService) => Promise<void>;
    onSteer?: (executionId: string, attempt: number, turnId: string, text: string) => Promise<void>;
    onRespond?: (executionId: string, requestId: string | number, answers: Record<string, string[]>) => Promise<void>;
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "cwb-vertical-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const remoteDir = join(root, "remote"),
    directory = join(root, "working space");
  await mkdir(remoteDir);
  await mkdir(directory);
  const store = new RuntimeStorage(join(remoteDir, "runtime.sqlite")),
    instanceId = randomUUID(),
    token = "controlled-bearer-" + "a".repeat(40),
    service: RuntimeService = new RuntimeService({
      store,
      instanceId,
      // This fixture exercises worker transport, never an auxiliary native model.
      titleFactory: () => ({ completion: Promise.resolve({ cancelled: true }), cancel: async () => {} }),
      agentDataDirectory: join(remoteDir, "agents"),
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start: (request) => ({
          completion: Promise.resolve(options.onStart?.(request, service)).then(() => ({
            output: "fixture-completed",
          })),
          cancel: async () => {},
        }),
        respondApproval: async () => {},
        respondUserInput: options.onRespond ?? (async () => {}),
        steerExecution: options.onSteer,
      }),
    }),
    app = buildRuntimeApi({ service, token });
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
  });
  const forbiddenForward = vi.fn(() => {
    throw new Error("Application forwarding is forbidden");
  });
  const commands: Array<{ program: string; args: string[] }> = [];
  class FakeSsh {
    onDisconnect() {
      return () => {};
    }
    async connect() {}
    async disconnect() {}
    destroyTransport() {}
    async forwardRemotePort() {
      return forbiddenForward();
    }
    async execute(program: string, args: string[]): Promise<CommandResult> {
      commands.push({ program, args });
      const op = args[options.single ? 1 : 2];
      if (op === "credential-read")
        return {
          stdout: JSON.stringify({
            protocolVersion: 1,
            operation: "credential-read",
            ok: true,
            role: "worker",
            instanceId,
            token,
            ...options.credentialPatch,
          }),
          stderr: "",
          code: 0,
        };
      return {
        stdout: JSON.stringify({
          protocolVersion: 1,
          operation: op,
          ok: true,
          status: {
            instanceId,
            pid: 1,
            address,
            bind: "0.0.0.0",
            publicOrigin: address,
            phase: op === "stop" ? "stopped" : "ready",
            healthy: op !== "stop",
            cron: "suspended",
            role: "worker",
          },
        }),
        stderr: "",
        code: 0,
      };
    }
  }
  const managerDir = join(root, "local-remotes"),
    manager = new RemoteHostService(managerDir, {
      sshFactory: () => new FakeSsh() as unknown as SshConnection,
      hostVerifier: async (_host, accept) => {
        if (!accept)
          throw new HostKeyError("HOST_KEY_UNKNOWN", "confirm", false, { fingerprint: "SHA256:" + "a".repeat(43) });
        return { fingerprint: "SHA256:" + "a".repeat(43) };
      },
    }),
    hostId = randomUUID();
  const preview = await manager.preview({
    id: hostId,
    name: "remote",
    hostname: "ssh.example.test",
    apiOrigin: address,
    remotePort: Number(new URL(address).port),
    port: 22,
    username: "fixture",
    authentication: "password",
    ...(options.single
      ? { launch: { kind: "single-executable", executable: "/single literal $(false)" } }
      : { node: "/node", serverEntry: "/entry" }),
    dataDir: "/data",
    tokenFile: "/token",
  });
  await manager.confirm(preview.previewId, preview.fingerprint);
  cleanup.push(() => manager.sealAndStop());
  if (!options.skipConnect) await manager.connect(hostId, password);
  return {
    root,
    directory,
    store,
    service,
    app,
    manager,
    managerDir,
    hostId,
    instanceId,
    token,
    forbiddenForward,
    commands,
  };
}
it("clears and does not reclaim the Worker default when archiving and restoring", async () => {
  const { instanceId, service, manager, hostId } = await setup();
  const target = "worker-archive";
  service.createAgent({ id: target, engine: "codex" });
  const preferences = service.workbenchPreferences();
  service.saveWorkbenchPreferences({
    expectedRevision: preferences.revision,
    defaultAgentId: target,
    defaultCwd: preferences.defaultCwd,
    onboardingHandled: true,
  });
  const archived = await manager.mutateRuntime(
    hostId,
    instanceId,
    randomUUID(),
    "setAgentArchived",
    { archived: true },
    target,
  );
  expect(archived.operation.state).toBe("accepted");
  expect(archived.result).toMatchObject({ id: target, archived: true });
  expect(service.workbenchPreferences().defaultAgentId).toBeNull();
  expect((await manager.runtimeSnapshot(hostId, instanceId)).snapshot.agents).toMatchObject([
    { id: target, archived: true },
  ]);
  const restored = await manager.mutateRuntime(
    hostId,
    instanceId,
    randomUUID(),
    "setAgentArchived",
    { archived: false },
    target,
  );
  expect(restored.operation.state).toBe("accepted");
  expect(restored.result).toMatchObject({ id: target, archived: false });
  expect(service.workbenchPreferences().defaultAgentId).toBeNull();
});
it("updates only the selected Worker Agent profile and reuses the original receipt", async () => {
  const { instanceId, service, manager, hostId } = await setup();
  service.createAgent({ id: "worker-agent", engine: "codex", name: "Original" });
  const requestId = randomUUID();
  const profile = { name: "Worker profile", avatar: "🐼", expectedRevision: 0 };
  const update = () =>
    manager.mutateRuntime(hostId, instanceId, requestId, "updateAgentProfile", { profile }, "worker-agent");
  const applied = await update();
  expect(applied.operation.state).toBe("accepted");
  expect(applied.result).toMatchObject({
    id: "worker-agent",
    name: profile.name,
    avatar: profile.avatar,
    profileRevision: 1,
  });
  const duplicate = await update();
  expect(duplicate.operation).toEqual(applied.operation);
  expect(duplicate.result).toBeUndefined();
  const agents = (await manager.runtimeSnapshot(hostId, instanceId)).snapshot.agents;
  expect(Array.isArray(agents)).toBe(true);
  if (!Array.isArray(agents)) throw Error("Worker snapshot did not include Agents");
  const [agent] = agents;
  expect(agent).toMatchObject({
    id: "worker-agent",
    engine: "codex",
    name: profile.name,
    avatar: profile.avatar,
    profileRevision: 1,
  });
  expect(agent?.manuallyPaused).not.toBe(true);
  expect(agent?.archived).not.toBe(true);
});

it("preserves Worker Agent pause in operation receipts and runtime snapshots", async () => {
  const { instanceId, service, manager, hostId } = await setup();
  service.createAgent({ id: "worker-agent", engine: "codex" });
  const requestId = randomUUID();
  const paused = await manager.mutateRuntime(
    hostId,
    instanceId,
    requestId,
    "setAgentPaused",
    { paused: true },
    "worker-agent",
  );
  expect(paused.operation.state).toBe("accepted");
  expect(paused.result).toMatchObject({ id: "worker-agent", manuallyPaused: true });
  expect((await manager.runtimeSnapshot(hostId, instanceId)).snapshot.agents).toMatchObject([
    { id: "worker-agent", manuallyPaused: true },
  ]);
  const resumed = await manager.mutateRuntime(
    hostId,
    instanceId,
    randomUUID(),
    "setAgentPaused",
    { paused: false },
    "worker-agent",
  );
  expect(resumed.operation.state).toBe("accepted");
  expect((await manager.runtimeSnapshot(hostId, instanceId)).snapshot.agents).toMatchObject([
    { id: "worker-agent", manuallyPaused: false },
  ]);
});
it("enforces the exact runtime instance before native mutations even with the right bearer token", async () => {
  const { app, service, token, store } = await setup();
  const input = { id: randomUUID(), engine: "codex" };
  const bad = await app.inject({
    method: "POST",
    url: "/agents",
    headers: { authorization: `Bearer ${token}`, "x-cwb-runtime-instance": randomUUID() },
    payload: input,
  });
  expect(bad.statusCode).toBe(409);
  expect(store.agents()).toEqual([]);
  expect(
    (
      await app.inject({
        url: "/snapshot",
        headers: { authorization: `Bearer ${token}`, "x-cwb-runtime-instance": service.instanceId },
      })
    ).json().instanceId,
  ).toBe(service.instanceId);
});
it("reads only instance-bound trace pages, redacts text without rewriting native identities and rejects malformed remote DTOs", async () => {
  const f = await setup("fixture-ssh-password");
  f.store.createAgent({ id: "trace-agent", engine: "codex" });
  f.store.createConversation({ id: "trace-conversation", agentId: "trace-agent", cwd: f.directory });
  f.store.createExecution({
    id: "trace-execution",
    conversationId: "trace-conversation",
    agentId: "trace-agent",
    input: "fixture",
    status: "completed",
    attempts: 1,
  });
  f.store.traces.save(
    {
      conversationId: "trace-conversation",
      agentId: "trace-agent",
      executionId: "trace-execution",
      attempt: 1,
      nativeThreadId: "thread-fixture-ssh-password",
      nativeTurnId: "turn",
      itemId: "item",
      revision: 1,
      kind: "reasoning",
      state: "completed",
      text: "visible fixture-ssh-password",
      timing: {
        source: "engine",
        durationMs: 10,
        observedWindow: { startedAt: "2026-11-17T00:00:00.000Z", finishedAt: "2026-11-17T00:00:00.012Z" },
      },
      observedAt: new Date().toISOString(),
      truncatedFields: [],
    },
    "trace-event",
  );
  const page = await f.manager.runtimeConversationTraces(f.hostId, f.instanceId, "trace-conversation");
  expect(page.activity).toBeUndefined();
  f.store.savePending({
    executionId: "trace-execution",
    conversationId: "trace-conversation",
    requestId: 71,
    method: "item/tool/requestUserInput",
    kind: "input",
    attempt: 1,
    nativeTurnId: "turn",
    params: { questions: [{ question: "review fixture-ssh-password password=RAW_SECRET" }], hidden: "PRIVATE_RAW" },
  });
  f.store.resolvePending("trace-execution", 71);
  const activityPage = await f.manager.runtimeConversationTraces(f.hostId, f.instanceId, "trace-conversation", {
    activity: 1,
  });
  expect(activityPage.activity?.filter((event) => event.kind === "request")).toMatchObject([
    { kind: "request", state: "pending", summary: expect.stringContaining("review") },
    { kind: "request", state: "resolved" },
  ]);
  expect(JSON.stringify(activityPage.activity)).not.toMatch(
    /fixture-ssh-password|RAW_SECRET|PRIVATE_RAW|omitted\] omitted/,
  );
  expect(page.items[0]?.item.nativeThreadId).toBe("thread-fixture-ssh-password");
  expect(page.items[0]?.item.text).toBe("visible [已隐藏]");
  expect(page.items[0]?.item.timing).toMatchObject({
    source: "engine",
    durationMs: 10,
    observedWindow: { finishedAt: "2026-11-17T00:00:00.012Z" },
  });
  f.store.traces.saveAttempt("trace-execution", 1, {
    cwd: f.directory,
    startedAt: "2026-11-17T00:00:00.000Z",
    finishedAt: "2026-11-17T00:00:00.012Z",
    state: "completed",
    nativeStarted: true,
    memoryIncluded: false,
    knowledge: { text: JSON.stringify([{ path: "doc.md", text: "fixture-ssh-password public" }]), truncated: false },
  });
  f.store.traces.saveContext({
    executionId: "trace-execution",
    attempt: 1,
    nativeThreadId: "thread-fixture-ssh-password",
    nativeTurnId: "turn",
    limited: false,
    tools: [
      { name: "visible", source: "codex-mcp", server: "worker" },
      { name: "fixture-ssh-password", source: "codex-mcp", server: "worker" },
    ],
  });
  const { default: Fastify } = await import("fastify");
  const { registerRemoteApi } = await import("./api.js");
  const primary = Fastify();
  registerRemoteApi(primary, f.manager, randomUUID());
  cleanup.push(() => primary.close());
  const contextResponse = await primary.inject({
    url: `/remote-hosts/${f.hostId}/runtime/conversations/trace-conversation/traces?instanceId=${f.instanceId}&executionId=trace-execution&contextAttempt=1`,
    headers: { authorization: `Bearer ${f.token}` },
  });
  expect(contextResponse.statusCode, contextResponse.body).toBe(200);
  expect(contextResponse.json().context).toMatchObject({
    attempt: 1,
    engine: "codex",
    applicationPrompt: false,
    attemptInfo: { cwd: f.directory, state: "completed", finishedAt: "2026-11-17T00:00:00.012Z" },
    limited: true,
    tools: [{ name: "visible", source: "codex-mcp", server: "worker" }],
  });
  expect(contextResponse.body).not.toContain("fixture-ssh-password public");
  expect(JSON.parse(contextResponse.json().context.attemptInfo.knowledge.text)[0].text).toContain("public");
  expect(() => f.manager.runtimeConversationTraces(f.hostId, randomUUID(), "trace-conversation")).toThrow(
    "设备已断开或实例已变化",
  );
  expect(() =>
    f.manager.runtimeConversationTraces(f.hostId, f.instanceId, "trace-conversation", { limit: 101 }),
  ).toThrow();
  const response = await f.app.inject({
    url: `/remote-hosts/${f.hostId}/runtime/conversations/trace-conversation/traces?instanceId=${f.instanceId}&extra=1`,
    headers: { authorization: `Bearer ${f.token}` },
  });
  expect(response.statusCode).toBe(400);
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
    String(input).includes("/traces?")
      ? new Response(JSON.stringify({ ...page, private: "forbidden" }), {
          headers: { "content-type": "application/json" },
        })
      : original(input, init),
  );
  await expect(f.manager.runtimeConversationTraces(f.hostId, f.instanceId, "trace-conversation")).rejects.toMatchObject(
    { statusCode: 502 },
  );
});
it("runs a real HTTP directory-granted workspace while keeping credentials and message bodies off the local journal", async () => {
  const { manager, hostId, instanceId, directory, store, managerDir } = await setup(),
    agentId = randomUUID(),
    profileId = randomUUID();
  const mutate = (
    requestId: string,
    action: Parameters<typeof manager.mutateRuntime>[3],
    input: unknown,
    parameter?: string,
  ) => manager.mutateRuntime(hostId, instanceId, requestId, action, input, parameter);
  expect(
    (
      await mutate(randomUUID(), "createEngineConfiguration", {
        configuration: {
          id: profileId,
          engine: "codex",
          name: "remote profile",
          model: "fixture-model",
          baseUrl: "http://127.0.0.1:12345/v1",
          reasoningEffort: "low",
          authentication: { kind: "api-key", key: "fixture-provider-secret-unique" },
        },
      })
    ).operation.state,
  ).toBe("accepted");
  expect(
    (await mutate(randomUUID(), "createAgent", { agent: { id: agentId, engine: "codex", name: "远端" } })).operation
      .state,
  ).toBe("accepted");
  await mutate(randomUUID(), "bindEngineConfiguration", { configurationId: profileId }, agentId);
  const selection = await manager.selectDirectory(hostId, instanceId, directory),
    conversationId = randomUUID();
  expect(
    (
      await mutate(randomUUID(), "createConversation", {
        conversation: { id: conversationId, agentId, selectionId: selection.selectionId },
      })
    ).operation.state,
  ).toBe("accepted");
  const requestId = randomUUID(),
    executionId = randomUUID(),
    input = { execution: { id: executionId, conversationId, input: "private-user-message-unique" } },
    first = await mutate(requestId, "sendMessage", input);
  expect(first.operation.state).toBe("accepted");
  const repeated = await mutate(requestId, "sendMessage", input);
  expect(repeated.operation).toEqual(first.operation);
  expect(repeated.result).toBeUndefined();
  expect(store.executions()).toHaveLength(1);
  const snapshot = await manager.runtimeSnapshot(hostId, instanceId);
  expect(snapshot).toMatchObject({ hostId, instanceId, snapshot: { instanceId } });
  expect(store.conversations()[0].cwd).toBe(directory);
  const local = await readFile(join(managerDir, "hosts.json"), "utf8");
  for (const secret of ["fixture-provider-secret-unique", "fixture-ssh-password", "private-user-message-unique"])
    expect(local).not.toContain(secret);
  expect(manager.runtimeOperations(hostId)[0].requestHash).toMatch(/^[a-f0-9]{64}$/);
  await expect(
    mutate(requestId, "sendMessage", { execution: { ...input.execution, input: "different" } }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await manager.disconnect(hostId);
  await manager.connect(hostId, "fixture-ssh-password");
  await expect(
    mutate(randomUUID(), "createConversation", {
      conversation: { id: randomUUID(), agentId, selectionId: selection.selectionId },
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
});
it("never repeats a mutation after a lost HTTP acknowledgement and recovers only sending journal rows as unknown", async () => {
  const { manager, hostId, instanceId, store, managerDir } = await setup(),
    requestId = randomUUID(),
    agentId = randomUUID(),
    native = globalThis.fetch;
  let calls = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await native(input, init);
    if (String(input).endsWith("/agents") && init?.method === "POST") {
      calls++;
      throw new Error("lost acknowledgement");
    }
    return response;
  });
  const payload = { agent: { id: agentId, engine: "codex", name: "owned" } };
  expect((await manager.mutateRuntime(hostId, instanceId, requestId, "createAgent", payload)).operation.state).toBe(
    "unknown",
  );
  expect(store.agents()).toHaveLength(1);
  expect((await manager.mutateRuntime(hostId, instanceId, requestId, "createAgent", payload)).operation.state).toBe(
    "unknown",
  );
  expect(calls).toBe(1);
  vi.restoreAllMocks();
  await manager.connect(hostId, "fixture-ssh-password");
  expect((await manager.runtimeSnapshot(hostId, instanceId)).snapshot).toMatchObject({ agents: [{ id: agentId }] });
  expect(manager.runtimeOperations(hostId).find((op) => op.requestId === requestId)?.state).toBe("unknown");
  const pendingId = randomUUID();
  manager.store.beginRuntime({
    requestId: pendingId,
    hostId,
    instanceId,
    action: "sendMessage",
    target: "future",
    requestHash: "b".repeat(64),
  });
  const reopened = new RemoteHostStore(managerDir);
  expect(reopened.runtimeOperations(hostId).find((op) => op.requestId === pendingId)?.state).toBe("unknown");
});

it("seals every new remote IO after direct transport detachment, including recovery connect", async () => {
  const { manager, hostId, instanceId, forbiddenForward } = await setup();
  await manager.detachForExit();
  expect(forbiddenForward).not.toHaveBeenCalled();
  await expect(Promise.resolve().then(() => manager.connect(hostId, "fixture-ssh-password"))).rejects.toMatchObject({
    statusCode: 503,
  });
  await expect(Promise.resolve().then(() => manager.directoryList(hostId, instanceId, "/tmp"))).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(manager.state(hostId).review?.needsReview).toBe(true);
  expect(manager.runtimeOperations(hostId, instanceId)).toEqual([]);
});

it("preserves snapshot schema, IDs, engines and directory grants with a legitimate single-character SSH password", async () => {
  const { manager, hostId, instanceId, directory } = await setup("a");
  const created = await manager.mutateRuntime(hostId, instanceId, randomUUID(), "createAgent", {
    agent: { id: "alpha-agent", engine: "codex", name: "a" },
  });
  expect(created.operation.state).toBe("accepted");
  expect(created.result).toMatchObject({ id: "alpha-agent", engine: "codex", name: "a" });
  const snapshot = await manager.runtimeSnapshot(hostId, instanceId);
  expect(snapshot.snapshot).toMatchObject({
    instanceId,
    agents: [{ id: "alpha-agent", name: "a" }],
    engines: expect.arrayContaining([expect.objectContaining({ id: "claude" })]),
  });
  expect((await manager.directoryList(hostId, instanceId, directory)).path).toBe(directory);
  const selected = await manager.selectDirectory(hostId, instanceId, directory);
  expect(selected.path).toBe(directory);
  expect(selected.instanceId).toBe(instanceId);
});

it("journals bounded group-worker actions and reads receipts over the fixed HTTP bridge", async () => {
  const f = await setup(),
    agentId = randomUUID(),
    profileId = randomUUID(),
    bindingId = randomUUID(),
    coordinatorId = randomUUID(),
    groupId = randomUUID(),
    memberId = randomUUID(),
    conversationId = randomUUID();
  const mutate = (
    requestId: string,
    action: Parameters<typeof f.manager.mutateRuntime>[3],
    input: unknown,
    parameter?: string,
  ) => f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, action, input, parameter);
  await mutate(randomUUID(), "createEngineConfiguration", {
    configuration: {
      id: profileId,
      engine: "codex",
      name: "worker",
      baseUrl: "http://127.0.0.1:12345/v1",
      model: "fixture-model",
      reasoningEffort: "low",
      authentication: { kind: "none" },
    },
  });
  await mutate(randomUUID(), "createAgent", { agent: { id: agentId, engine: "codex" } });
  await mutate(randomUUID(), "bindEngineConfiguration", { configurationId: profileId }, agentId);
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const created = await mutate(randomUUID(), "createGroupBinding", {
    binding: {
      id: bindingId,
      coordinatorId,
      groupId,
      memberId,
      agentId,
      conversationId,
      selectionId: selection.selectionId,
    },
  });
  expect(created.operation.state).toBe("accepted");
  const binding = await f.manager.groupBinding(f.hostId, f.instanceId, bindingId, coordinatorId);
  const deliveryId = randomUUID(),
    executionId = randomUUID();
  const delivered = await mutate(
    deliveryId,
    "deliverGroup",
    {
      delivery: {
        id: deliveryId,
        dataId: binding.dataId,
        coordinatorId,
        groupId,
        memberId,
        executionId,
        input: "private-group-body",
      },
    },
    bindingId,
  );
  expect(delivered.operation.state).toBe("accepted");
  const receipt = await f.manager.groupDelivery(f.hostId, f.instanceId, bindingId, deliveryId, coordinatorId);
  expect(receipt.executionId).toBe(executionId);
  expect(receipt.conversationId).toBe(conversationId);
  const outboxId = randomUUID();
  f.store.groups.createOutbox({
    id: outboxId,
    coordinatorId,
    groupId,
    memberId,
    bindingId,
    dataId: binding.dataId,
    requestId: "stable-group-tool-request",
    executionId,
    attempt: 1,
    context: {
      coordinatorId,
      groupId,
      memberId,
      triggerMessageId: "trigger",
      sourceEpochId: "epoch",
      purpose: "reply",
      roster: [],
    },
    kind: "send",
    text: "local pending message",
    memberIds: ["departed"],
    requestHash: "a".repeat(64),
    acknowledged: false,
    createdAt: new Date().toISOString(),
  });
  const pending = await f.manager.groupOutbox(f.hostId, f.instanceId, bindingId, coordinatorId);
  expect(pending.entries).toMatchObject([{ id: outboxId, acknowledged: false }]);
  expect(pending.entries[0].publication).toBeUndefined();
  const reject = { state: "rejected", reason: "member-left" } as const;
  const ack = () =>
    f.manager.acknowledgeGroupOutbox(f.hostId, f.instanceId, bindingId, coordinatorId, outboxId, reject);
  expect(await ack()).toMatchObject({ id: outboxId, acknowledged: true, publication: reject });
  expect(await ack()).toMatchObject({ id: outboxId, acknowledged: true, publication: reject });
  expect(f.store.groups.outbox(outboxId)?.publication).toEqual(reject);
  expect((await f.manager.groupOutbox(f.hostId, f.instanceId, bindingId, coordinatorId)).entries).toHaveLength(0);
  expect(new RemoteHostStore(f.managerDir).runtimeOperations(f.hostId).map((op) => op.action)).toContain(
    "deliverGroup",
  );
  expect(await readFile(join(f.managerDir, "hosts.json"), "utf8")).not.toContain("private-group-body");
});

it("forwards only conversation-bound workspace reads and rejects foreign scopes/instances", async () => {
  const f = await setup();
  f.service.createAgent({ id: "a", engine: "codex" });
  f.service.createConversation({ id: "c", agentId: "a", cwd: f.directory });
  await writeFile(join(f.directory, "-literal\tline\n.txt"), "Workspace text");
  const scope = await f.manager.workspaceScope(f.hostId, f.instanceId, "c");
  expect(
    await f.manager.workspaceFile(f.hostId, f.instanceId, "c", {
      scopeId: scope.scopeId,
      path: "-literal\tline\n.txt",
    }),
  ).toMatchObject({ scope, kind: "text", text: "Workspace text" });
  expect((await f.manager.workspaceTree(f.hostId, f.instanceId, "c", { scopeId: scope.scopeId })).entries[0].name).toBe(
    "-literal\tline\n.txt",
  );
  expect((await f.manager.workspaceGitStatus(f.hostId, f.instanceId, "c", { scopeId: scope.scopeId })).available).toBe(
    false,
  );
  await expect(
    f.manager.workspaceFile(f.hostId, f.instanceId, "c", { scopeId: "a".repeat(64), path: "-literal\tline\n.txt" }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(() => f.manager.workspaceScope(f.hostId, randomUUID(), "c")).toThrow();
});
it("uploads and reads immutable images on the bound Worker, including an atomic first message", async () => {
  const f = await setup();
  const data = "R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
  f.service.createAgent({ id: "images", engine: "codex" });
  configureFixtureAgent(f.service, "images");
  f.service.setAgentPaused("images", true);
  f.service.createConversation({ id: "existing", agentId: "images", cwd: f.directory });
  const upload = { conversationId: "existing", id: randomUUID(), data };
  expect(() => f.manager.conversationImages.upload(f.hostId, randomUUID(), upload)).toThrow();
  expect(await f.manager.conversationImages.upload(f.hostId, f.instanceId, upload)).toEqual({ id: upload.id });
  const executionId = randomUUID();
  const accepted = await f.manager.mutateRuntime(f.hostId, f.instanceId, executionId, "sendMessage", {
    execution: {
      id: executionId,
      conversationId: upload.conversationId,
      input: "",
      images: [{ kind: "upload", id: upload.id }],
    },
  });
  expect(accepted.operation.state).toBe("accepted");
  expect(
    await f.manager.conversationImages.history(f.hostId, f.instanceId, {
      conversationId: upload.conversationId,
      executionId,
      id: upload.id,
    }),
  ).toEqual({
    mimeType: "image/gif",
    data,
  });
  const first = { id: randomUUID(), executionId: randomUUID(), conversationId: randomUUID(), image: randomUUID() };
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  await f.manager.conversationImages.upload(f.hostId, f.instanceId, {
    conversationId: first.conversationId,
    id: first.image,
    data,
    firstMessage: { requestId: first.id, executionId: first.executionId },
  });
  expect(f.store.conversation(first.conversationId)).toBeUndefined();
  const started = await f.manager.mutateRuntime(f.hostId, f.instanceId, first.id, "startConversation", {
    id: first.id,
    executionId: first.executionId,
    conversationId: first.conversationId,
    agentId: "images",
    selectionId: selection.selectionId,
    input: "",
    images: [{ kind: "upload", id: first.image }],
  });
  expect(started.operation.state).toBe("accepted");
  expect(
    await f.manager.conversationImages.history(f.hostId, f.instanceId, {
      conversationId: first.conversationId,
      executionId: first.executionId,
      id: first.image,
    }),
  ).toEqual({
    mimeType: "image/gif",
    data,
  });
  expect(await readFile(join(f.managerDir, "hosts.json"), "utf8")).not.toContain(data);
});

it("searches paths and queues an absolute reference only on the selected Worker instance", async () => {
  const f = await setup();
  f.service.createAgent({ id: "reference-agent", engine: "codex" });
  configureFixtureAgent(f.service, "reference-agent");
  f.service.setAgentPaused("reference-agent", true);
  const left = join(f.directory, "left"),
    right = join(f.directory, "right");
  await mkdir(join(left, "nested"), { recursive: true });
  await mkdir(right);
  await writeFile(join(left, "nested/needle"), "left contents stay on Worker");
  await writeFile(join(right, "needle"), "right");
  f.service.createConversation({ id: "left", agentId: "reference-agent", cwd: left });
  f.service.createConversation({ id: "right", agentId: "reference-agent", cwd: right });
  const scope = await f.manager.workspaceScope(f.hostId, f.instanceId, "left"),
    query = { scopeId: scope.scopeId, query: "needle" };
  expect(await f.manager.workspaceSearchPaths(f.hostId, f.instanceId, "left", query)).toEqual({
    scope,
    entries: [{ path: "nested/needle", kind: "file" }],
    partial: false,
  });
  await expect(f.manager.workspaceSearchPaths(f.hostId, f.instanceId, "right", query)).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(() => f.manager.workspaceSearchPaths(f.hostId, randomUUID(), "left", query)).toThrow();
  const id = randomUUID();
  const input = `查看目录\n\n路径引用（执行设备上的绝对路径，按 JSON 字符串表示）\n- 目录 ${JSON.stringify(join(left, "nested"))}`;
  const sent = await f.manager.mutateRuntime(f.hostId, f.instanceId, id, "sendMessage", {
    execution: { id, conversationId: "right", input },
  });
  expect(sent.result).toMatchObject({ id, conversationId: "right", input, status: "queued" });
  expect(f.store.executions().find((entry) => entry.id === id)?.input).toBe(input);
  expect(f.store.conversation("right")?.cwd).toBe(right);
});

it("journals device-owned Project CAS and default directories, preserving existing conversation cwd and original receipts", async () => {
  const f = await setup(),
    projectId = "project-p",
    grant = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory),
    requestId = randomUUID(),
    input = { project: { id: projectId, name: "Remote project", group: "Work", selectionId: grant.selectionId } };
  const first = await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "createProject", input);
  expect(first.operation).toMatchObject({
    state: "accepted",
    target: projectId,
    nativeRequestHash: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(first.result).toMatchObject({
    requestId,
    kind: "create",
    project: { id: projectId, cwd: f.directory, revision: 1 },
  });
  expect(await f.manager.runtimeProjects(f.hostId, f.instanceId)).toHaveLength(1);
  f.service.createAgent({ id: "a", engine: "codex" });
  const old = await f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "createConversation", {
    conversation: { id: "old", agentId: "a", projectId },
  });
  expect(old.result).toMatchObject({ projectId, cwd: f.directory });
  const other = join(f.root, "other-directory");
  await mkdir(other);
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, other),
    updateId = randomUUID();
  const update = await f.manager.mutateRuntime(
    f.hostId,
    f.instanceId,
    updateId,
    "updateProject",
    { patch: { expectedRevision: 1, selectionId: selection.selectionId, archived: true, defaultAgentId: "a" } },
    projectId,
  );
  expect(update.result).toMatchObject({ project: { cwd: other, archived: true, revision: 2, defaultAgentId: "a" } });
  const next = await f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "createConversation", {
    conversation: { id: "next", agentId: "a", projectId },
  });
  expect(next.result).toMatchObject({ projectId, cwd: other });
  expect(f.store.conversations().find((c) => c.id === "old")?.cwd).toBe(f.directory);
  expect((await f.manager.runtimeProject(f.hostId, f.instanceId, projectId)).revision).toBe(2);
  const document = randomUUID();
  f.service.knowledge.create(document, "# Scoped worker notes");
  f.service.knowledge.pin({
    id: document,
    expectedRevision: 0,
    projectIds: [projectId],
    agentIds: ["a"],
    global: false,
  });
  expect(
    (await f.manager.runtimeKnowledgeList(f.hostId, f.instanceId, { scope: "project", scopeId: projectId })).documents,
  ).toMatchObject([{ id: document, sources: ["project"] }]);
  expect((await f.manager.runtimeKnowledgeList(f.hostId, f.instanceId, { scope: "global" })).documents).toEqual([]);
  const conflict = await f.manager.mutateRuntime(
    f.hostId,
    f.instanceId,
    randomUUID(),
    "updateProject",
    { patch: { expectedRevision: 1, name: "Stale edit" } },
    projectId,
  );
  expect(conflict.operation).toMatchObject({ state: "rejected", statusCode: 409 });
  await f.manager.disconnect(f.hostId);
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  expect(
    (await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "createProject", input)).operation.state,
  ).toBe("accepted");
  await expect(
    f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "createProject", {
      project: { ...input.project, name: "Different" },
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await expect(
    f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "createProject", {
      project: { ...input.project, id: "other-project" },
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await rm(f.directory, { recursive: true });
  expect((await f.manager.runtimeProjectOperation(f.hostId, f.instanceId, requestId)).project.revision).toBe(1);
});
it("recovers an applied lost Project ACK only through its exact mapped hash and never replays a mutation", async () => {
  const f = await setup(),
    grant = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory),
    requestId = randomUUID(),
    realFetch = globalThis.fetch;
  let posts = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await realFetch(input, init);
    if (init?.method === "POST" && String(input).endsWith("/projects")) {
      posts++;
      throw Error("owned ACK loss");
    }
    return response;
  });
  const intent = { project: { id: "lost", name: "SensitiveProjectName", selectionId: grant.selectionId } };
  const unknown = await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "createProject", intent);
  expect(unknown.operation.state).toBe("unknown");
  expect(f.service.projects.read("lost").name).toBe("SensitiveProjectName");
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  const receipt = await f.manager.runtimeProjectOperation(f.hostId, f.instanceId, requestId);
  expect(receipt.requestHash).toBe(unknown.operation.nativeRequestHash);
  expect(f.manager.runtimeOperations(f.hostId, f.instanceId).find((op) => op.requestId === requestId)?.state).toBe(
    "accepted",
  );
  await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "createProject", intent);
  expect(posts).toBe(1);
  expect(await readFile(join(f.managerDir, "hosts.json"), "utf8")).not.toContain("SensitiveProjectName");
});
it("does not mistake a foreign same-ID project receipt for the original unknown intent", async () => {
  const f = await setup(),
    grant = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory),
    requestId = randomUUID();
  await f.service.projects.create({ requestId, id: "collision", name: "Earlier intent", cwd: f.directory });
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await realFetch(input, init);
    if (init?.method === "POST" && String(input).endsWith("/projects")) throw Error("owned rejected ACK loss");
    return response;
  });
  expect(
    (
      await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "createProject", {
        project: { id: "collision", name: "Different intent", selectionId: grant.selectionId },
      })
    ).operation.state,
  ).toBe("unknown");
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  await expect(f.manager.runtimeProjectOperation(f.hostId, f.instanceId, requestId)).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(f.manager.runtimeOperations(f.hostId, f.instanceId).find((op) => op.requestId === requestId)?.state).toBe(
    "unknown",
  );
});

it("preserves only the fixed readonly Git upgrade diagnostic through SSH workspace reads", async () => {
  const f = await setup();
  f.service.createAgent({ id: "a", engine: "codex" });
  f.service.createConversation({ id: "git-version", agentId: "a", cwd: f.directory });
  const scope = await f.service.workspaces.scope("git-version");
  const { unsupportedReadonlyGitMessage } = await import("../workspaces/git.js");
  const { RuntimeServiceError } = await import("../service-errors.js");
  vi.spyOn(f.service.workspaces, "status").mockRejectedValueOnce(
    new RuntimeServiceError(unsupportedReadonlyGitMessage, 422),
  );
  await expect(
    f.manager.workspaceGitStatus(f.hostId, f.instanceId, "git-version", { scopeId: scope.scopeId }),
  ).rejects.toMatchObject({ statusCode: 422, message: `远端 ${unsupportedReadonlyGitMessage}` });
  vi.spyOn(f.service.workspaces, "status").mockRejectedValueOnce(
    new RuntimeServiceError("private-remote-error-body", 422),
  );
  await expect(
    f.manager.workspaceGitStatus(f.hostId, f.instanceId, "git-version", { scopeId: scope.scopeId }),
  ).rejects.toMatchObject({ statusCode: 422, message: "远端读取被拒绝，请核对实例、路径或服务版本。" });
});

it("executes an explicit MCP test on the selected Worker and reads the stored result", async () => {
  const { manager, hostId, instanceId, service, root } = await setup();
  const script = join(root, "mcp-worker.cjs");
  await writeFile(
    script,
    `
const input = require("node:readline").createInterface({ input: process.stdin });
input.on("line", line => {
  const request = JSON.parse(line);
  if (request.method === "tools/call") process.exit(2);
  if (request.id === undefined) return;
  const result = request.method === "initialize"
    ? { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "worker", version: "1" } }
    : { tools: [{ name: "worker_tool", inputSchema: { type: "object" } }] };
  console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
});
`,
  );
  const id = randomUUID();
  service.resources.create({
    id,
    name: "Worker MCP",
    description: "Worker fixture",
    transport: "stdio",
    command: process.execPath,
    args: [script],
  });
  expect((await manager.runtimeMcpDetails(hostId, instanceId, id)).lastTest).toBeUndefined();
  const requestId = randomUUID();
  const result = await manager.mutateRuntime(hostId, instanceId, requestId, "testMcp", { expectedRevision: 1 }, id);
  expect(result.operation.state).toBe("accepted");
  expect(result.result).toMatchObject({ revision: 1, state: "passed", tools: ["worker_tool"], incomplete: false });
  expect((await manager.runtimeMcpDetails(hostId, instanceId, id)).lastTest).toEqual(result.result);
  expect(
    (await manager.mutateRuntime(hostId, instanceId, requestId, "testMcp", { expectedRevision: 1 }, id)).operation
      .state,
  ).toBe("accepted");
});
it("previews pasted MCP JSON on its Worker and confirms only non-conflicting names", async () => {
  const { manager, hostId, instanceId, service } = await setup();
  service.resources.create({ id: randomUUID(), name: "Shared", transport: "stdio", command: "must-not-run" });
  const json = JSON.stringify({
    Shared: { command: "never-run" },
    second: { command: "private-cmd", env: { KEY: "private-paste" } },
    third: { type: "http", url: "https://example.test/private-path" },
  });
  const preview = await manager.previewMcpImport(hostId, instanceId, { source: "json", json });
  expect(preview.items.map((item) => item.supported)).toEqual([false, true, true]);
  expect(JSON.stringify(preview)).not.toMatch(/private-cmd|private-paste|private-path/);
  const confirmation = await manager.mutateRuntime(hostId, instanceId, randomUUID(), "confirmMcpImport", {
    source: "json",
    previewId: preview.id,
  });
  expect(confirmation.operation.state).toBe("accepted");
  const receipt = await manager.runtimeMcpImportReceipt(hostId, instanceId, preview.id);
  expect(receipt).toMatchObject({ source: "json", state: "confirmed", skippedNameConflicts: 1 });
  expect((await manager.runtimeMcp(hostId, instanceId)).map((item) => item.name)).toEqual([
    "Shared",
    "second",
    "third",
  ]);
});
it("removes a Worker Skill with confirmed bindings and restores automatic discovery by original identity", async () => {
  const f = await setup();
  const { manager, hostId, instanceId } = f;
  const sourceRoot = join(f.root, ".agents", "skills", "fixture");
  await mkdir(sourceRoot, { recursive: true });
  await writeFile(join(sourceRoot, "SKILL.md"), "---\nname: fixture\ndescription: Worker fixture\n---\nBody\n");
  f.service.createAgent({ id: "a", engine: "codex" });
  f.service.resources.initializeNative(f.root, {});
  const [original] = await manager.runtimeSkills(hostId, instanceId);
  f.service.resources.select("a", 0, [original!.id]);
  const removal = await manager.mutateRuntime(
    hostId,
    instanceId,
    randomUUID(),
    "removeSkill",
    { agentIds: ["a"] },
    original!.id,
  );
  expect(removal.operation.state).toBe("accepted");
  expect(f.service.resources.selection("a").resourceIds).toEqual([]);
  expect((await manager.runtimeNativeResourceDiscovery(hostId, instanceId)).items).toContainEqual(
    expect.objectContaining({ id: original!.id, outcome: "ignored" }),
  );
  const restore = await manager.mutateRuntime(
    hostId,
    instanceId,
    randomUUID(),
    "restoreDiscoveredSkill",
    {},
    original!.id,
  );
  expect(restore.operation.state).toBe("accepted");
  const [restored] = await manager.runtimeSkills(hostId, instanceId);
  expect(restored?.sourceRoot).toBe(sourceRoot);
  expect(restored?.id).not.toBe(original!.id);
});

it("searches, reads and conflict-saves a nested Markdown file through the primary to Worker routes", async () => {
  const f = await setup();
  const listing = await f.manager.runtimeKnowledgeList(f.hostId, f.instanceId);
  const directory = "运维 手册/版本.二";
  const id = `${directory}/配置 说明.测试`;
  const name = join(listing.root, `${id}.md`);
  await mkdir(join(listing.root, directory), { recursive: true });
  await writeFile(name, "# Worker 文档\n强制 .* 字面命中");
  const { registerRemoteApi } = await import("./api.js");
  const { default: Fastify } = await import("fastify");
  const proxy = Fastify();
  registerRemoteApi(proxy, f.manager, randomUUID());
  cleanup.push(() => proxy.close());
  const base = `/remote-hosts/${f.hostId}/runtime/knowledge/documents`;
  const url = `/remote-hosts/${f.hostId}/runtime/knowledge/document?documentId=${encodeURIComponent(id)}`;
  const scope = `instanceId=${f.instanceId}`;
  const get = (path: string) => proxy.inject({ url: path });
  const write = (expectedHash: string) =>
    proxy.inject({
      method: "POST",
      url,
      payload: { instanceId: f.instanceId, requestId: randomUUID(), document: { expectedHash, text: "# 合并结果" } },
    });
  const search = (await get(`${base}?${scope}&query=${encodeURIComponent(".*")}`)).json();
  expect(search.folders).toContain(directory);
  expect(search.documents).toEqual([expect.objectContaining({ id, excerpt: "强制 .* 字面命中" })]);
  const first = await get(`${url}&${scope}`);
  expect(first.statusCode).toBe(200);
  await writeFile(name, "# 外部改动");
  const stale = await write(first.json().hash);
  expect(stale.statusCode, stale.body).toBe(200);
  expect(stale.json().operation).toMatchObject({ state: "rejected", statusCode: 409 });
  const current = (await get(`${url}&${scope}`)).json();
  expect(current.text).toBe("# 外部改动");
  expect((await write(current.hash)).json().operation.state).toBe("accepted");
  expect(await readFile(name, "utf8")).toBe("# 合并结果");
});

it("saves Worker-only knowledge pins and validates its scoped listing", async () => {
  const f = await setup();
  const local = await f.manager.runtimeKnowledgeList(f.hostId, f.instanceId);
  await writeFile(join(local.root, "已有 说明.md"), "# 原有工作器文档");
  f.service.createAgent({ id: "a", engine: "codex" });
  f.service.createConversation({ id: "chat", agentId: "a", cwd: f.directory });
  const { default: Fastify } = await import("fastify");
  const { registerRemoteApi } = await import("./api.js");
  const proxy = Fastify();
  registerRemoteApi(proxy, f.manager, randomUUID());
  cleanup.push(() => proxy.close());
  const url = `/remote-hosts/${f.hostId}/runtime/knowledge`;
  const result = await proxy.inject({
    method: "POST",
    url: `${url}/pins`,
    payload: {
      instanceId: f.instanceId,
      requestId: randomUUID(),
      pins: {
        id: "已有 说明",
        expectedRevision: 0,
        projectIds: [],
        agentIds: ["a"],
        global: true,
      },
    },
  });
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json().operation.state).toBe("accepted");
  const scoped = await proxy.inject({ url: `${url}/documents?instanceId=${f.instanceId}&conversationId=chat` });
  expect(scoped.json().documents).toEqual([expect.objectContaining({ id: "已有 说明", sources: ["agent", "global"] })]);
  const legacy = await proxy.inject({ url: `${url}/documents?instanceId=${f.instanceId}&scope=agent&scopeId=a` });
  expect(legacy.statusCode, legacy.body).toBe(200);
  expect(legacy.json().documents).toEqual([expect.objectContaining({ id: "已有 说明", sources: ["agent"] })]);
  const selected = await proxy.inject({
    url: `${url}/documents?instanceId=${f.instanceId}&pinAgents=a&pinGlobal=yes&limit=1`,
  });
  expect(selected.statusCode, selected.body).toBe(200);
  expect(selected.json()).toMatchObject({
    pinFilters: { pinAgents: "a", pinGlobal: "yes" },
    documents: [expect.objectContaining({ id: "已有 说明", sources: ["agent", "global"] })],
  });
  const foreign = await proxy.inject({ url: `${url}/documents?instanceId=${f.instanceId}&pinAgents=foreign` });
  expect(foreign.statusCode, foreign.body).toBe(400);
  await expect(
    f.manager.runtimeKnowledgeList(f.hostId, f.instanceId, { conversationId: "foreign" }),
  ).rejects.toMatchObject({ statusCode: 404 });
});

it("passes knowledge references to the exact Worker and reads current history from that device", async () => {
  const f = await setup();
  const listing = await f.manager.runtimeKnowledgeList(f.hostId, f.instanceId);
  const id = "操作 手册/版本.二";
  await mkdir(join(listing.root, "操作 手册"), { recursive: true });
  await writeFile(join(listing.root, `${id}.md`), "# first");
  f.service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(f.service, "a");
  f.service.createConversation({ id: "c", agentId: "a", cwd: f.directory });
  f.service.setAgentPaused("a", true);
  const requestId = randomUUID();
  const result = await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "sendMessage", {
    execution: { id: requestId, conversationId: "c", input: "", knowledgeReferences: [`${id}.md`] },
  });
  expect(result.operation.state).toBe("accepted");
  expect(f.store.execution(requestId)).toMatchObject({
    status: "queued",
    input: "",
    knowledgeReferences: [`${id}.md`],
  });
  await writeFile(join(listing.root, `${id}.md`), "# latest on Worker");
  expect((await f.manager.runtimeKnowledgeDocument(f.hostId, f.instanceId, id)).text).toBe("# latest on Worker");
  expect(f.manager.runtimeOperations(f.hostId, f.instanceId)[0]).not.toHaveProperty("input");
});

it("keeps trusted library/knowledge/file content exact, isolates Skill grants and journals no bodies", async () => {
  const f = await setup("word"),
    { manager, hostId, instanceId } = f;
  const mutate = (action: Parameters<typeof manager.mutateRuntime>[3], input: unknown, target?: string) =>
    manager.mutateRuntime(hostId, instanceId, randomUUID(), action, input, target);
  const agentId = randomUUID();
  expect((await mutate("createAgent", { agent: { id: agentId, engine: "codex" } })).operation.state).toBe("accepted");
  const skillDir = join(f.root, "skill word");
  await mkdir(skillDir);
  await writeFile(join(skillDir, "SKILL.md"), "---\nname: word\ndescription: word example\n---\n# word\n");
  const cwd = await manager.selectDirectory(hostId, instanceId, skillDir),
    grant = await manager.selectSkillDirectory(hostId, instanceId, skillDir),
    skillId = randomUUID();
  await expect(
    mutate("createSkill", { skill: { id: skillId, name: "word", selectionId: cwd.selectionId } }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(
    (await mutate("createSkill", { skill: { id: skillId, name: "word", selectionId: grant.selectionId } })).operation
      .state,
  ).toBe("accepted");
  expect((await manager.runtimeSkills(hostId, instanceId))[0].name).toBe("word");
  expect((await manager.runtimeSkillSource(hostId, instanceId, skillId)).markdown).toContain("# word");
  const documentId = randomUUID(),
    text = "# word\n\nordinary word is exact, not a credential";
  const created = await mutate("createKnowledge", { document: { id: documentId, text } });
  expect(created.operation.state).toBe("accepted");
  expect(created.result).toMatchObject({ text });
  expect(await manager.runtimeKnowledgeDocument(hostId, instanceId, documentId)).toMatchObject({ text });
  expect((await manager.runtimeKnowledgeList(hostId, instanceId, { query: "word" })).documents[0]).toMatchObject({
    title: "word",
    excerpt: "# word",
  });
  const stale = await mutate(
    "saveKnowledge",
    { document: { expectedHash: "0".repeat(64), text: "changed" } },
    documentId,
  );
  expect(stale.operation).toMatchObject({ state: "rejected", statusCode: 409 });
  const mcpId = randomUUID(),
    secret = "private-mcp-marker";
  expect(
    (
      await mutate("createMcp", {
        resource: {
          id: mcpId,
          name: "fixture",
          transport: "http",
          url: "http://127.0.0.1:19201/mcp",
          headers: { Authorization: secret },
        },
      })
    ).operation.state,
  ).toBe("accepted");
  expect(JSON.stringify(await manager.runtimeMcp(hostId, instanceId))).not.toContain(secret);
  expect((await mutate("updateMcp", { patch: { name: "updated", expectedRevision: 1 } }, mcpId)).operation.state).toBe(
    "accepted",
  );
  expect((await mutate("removeMcp", {}, mcpId)).operation.state).toBe("accepted");
  const journal = JSON.stringify(manager.runtimeOperations(hostId, instanceId));
  expect(journal).not.toContain(secret);
  expect(journal).not.toContain(text);
  expect(
    (await mutate("selectAgentResources", { expectedRevision: 0, resourceIds: [skillId] }, agentId)).operation.state,
  ).toBe("accepted");
  expect(await manager.runtimeAgentResources(hostId, instanceId, agentId)).toMatchObject({ resourceIds: [skillId] });
  const conversationId = randomUUID();
  await expect(
    mutate("createConversation", { conversation: { id: conversationId, agentId, selectionId: grant.selectionId } }),
  ).rejects.toMatchObject({ statusCode: 409 });
  const dir = await manager.selectDirectory(hostId, instanceId, f.directory);
  await mutate("createConversation", { conversation: { id: conversationId, agentId, selectionId: dir.selectionId } });
  await writeFile(join(f.directory, "word.txt"), "exact word");
  const scope = await manager.workspaceScope(hostId, instanceId, conversationId);
  expect(
    await manager.workspaceFile(hostId, instanceId, conversationId, { scopeId: scope.scopeId, path: "word.txt" }),
  ).toMatchObject({ text: "exact word" });
});

it("rejects unsupported library fields through real HTTP without AJV stripping", async () => {
  const f = await setup();
  const { default: Fastify } = await import("fastify");
  const { registerRemoteApi } = await import("./api.js");
  const api = Fastify();
  registerRemoteApi(api, f.manager, randomUUID());
  cleanup.push(() => api.close());
  const base = `/remote-hosts/${f.hostId}/runtime`,
    identity = { instanceId: f.instanceId, requestId: randomUUID() };
  for (const [path, payload] of [
    [
      "/resources/mcp",
      {
        ...identity,
        resource: { id: randomUUID(), name: "x", transport: "http", url: "http://localhost/mcp", unexpected: true },
      },
    ],
    [
      "/resources/mcp",
      {
        ...identity,
        resource: {
          id: randomUUID(),
          name: "x",
          transport: "http",
          url: "http://localhost/mcp",
          headers: { token: { nested: "private" } },
        },
      },
    ],
    ["/resources/skills", { ...identity, skill: { id: randomUUID(), name: "x", sourceRoot: "/arbitrary" } }],
    ["/knowledge/documents", { ...identity, document: { id: randomUUID(), text: "x", unknown: true } }],
    ["/knowledge/documents", { ...identity, document: { id: randomUUID(), text: "x" }, unknown: true }],
  ] as const) {
    const result = await api.inject({ method: "POST", url: base + path, payload });
    if (path === "/resources/mcp" && "headers" in payload.resource!)
      expect(result.json().operation).toMatchObject({ state: "rejected", statusCode: 400 });
    else expect(result.statusCode).toBe(400);
  }
  const read = await api.inject({ url: base + `/knowledge/documents?instanceId=${f.instanceId}&url=http://host` });
  expect(read.statusCode).toBe(400);
});

it("reads and CAS-saves fixed Agent documents verbatim, rejects extra native/proxy fields and never replays unknown writes", async () => {
  const f = await setup("word"),
    agentId = randomUUID(),
    otherId = randomUUID();
  for (const id of [agentId, otherId])
    await f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "createAgent", {
      agent: { id, engine: "codex" },
    });
  const read = () => f.manager.runtimeAgentDocuments(f.hostId, f.instanceId, agentId),
    before = await read();
  const mutate = (requestId: string, input: unknown) =>
    f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "saveAgentDocument", input, agentId);
  const text = "# word prompt\nUSER_EDIT_marker";
  const saved = await mutate(randomUUID(), { field: "prompt", expectedHash: before.prompt.hash, text });
  expect(saved.operation.state).toBe("accepted");
  expect(saved.result).toMatchObject({ field: "prompt", text });
  expect((await read()).prompt.text).toBe(text);
  expect((await f.manager.runtimeAgentDocuments(f.hostId, f.instanceId, otherId)).prompt.text).not.toBe(text);
  expect(
    (await mutate(randomUUID(), { field: "prompt", expectedHash: before.prompt.hash, text: "stale" })).operation,
  ).toMatchObject({ state: "rejected", statusCode: 409 });
  const settings = '{"memory":false,"recent":true}';
  const memorySettings = await mutate(randomUUID(), {
    field: "memory-settings",
    expectedHash: before["memory-settings"]!.hash,
    text: settings,
  });
  expect(memorySettings.operation.state).toBe("accepted");
  expect((await read())["memory-settings"]?.text).toBe(settings);
  expect((await f.manager.runtimeAgentDocuments(f.hostId, f.instanceId, otherId))["memory-settings"]?.text).toBe(
    '{"memory":false,"recent":false}',
  );
  const headers = { authorization: `Bearer ${f.token}` };
  for (const payload of [
    { expectedHash: before.memory.hash, text: "x", path: "/arbitrary" },
    { expectedHash: before.memory.hash, text: "x", nested: { value: "ignored" } },
  ])
    expect(
      (await f.app.inject({ method: "POST", url: `/agents/${agentId}/documents/memory`, headers, payload })).statusCode,
    ).toBe(400);
  const { default: Fastify } = await import("fastify"),
    { registerRemoteApi } = await import("./api.js");
  const proxy = Fastify();
  registerRemoteApi(proxy, f.manager, randomUUID());
  cleanup.push(() => proxy.close());
  for (const payload of [
    { field: "memory", expectedHash: before.memory.hash, text: "x", path: "/arbitrary" },
    { field: "other", expectedHash: before.memory.hash, text: "x" },
  ])
    expect(
      (
        await proxy.inject({
          method: "POST",
          url: `/remote-hosts/${f.hostId}/runtime/agents/${agentId}/documents`,
          payload: { instanceId: f.instanceId, requestId: randomUUID(), ...payload },
        })
      ).statusCode,
    ).toBe(400);
  const fetch = globalThis.fetch,
    spy = vi.spyOn(globalThis, "fetch");
  let lost = false;
  spy.mockImplementation(async (input, init) => {
    const result = await fetch(input, init);
    if (!lost && init?.method === "POST" && String(input).endsWith(`/agents/${agentId}/documents/memory`)) {
      lost = true;
      throw Error("lost acknowledgement");
    }
    return result;
  });
  const requestId = randomUUID(),
    input = { field: "memory", expectedHash: before.memory.hash, text: "word MEMORY_ORIGINAL_SUBMITTED" };
  expect((await mutate(requestId, input)).operation.state).toBe("unknown");
  await f.manager.connect(f.hostId, "word");
  expect((await read()).memory.text).toBe(input.text);
  expect((await mutate(requestId, input)).operation.state).toBe("unknown");
  expect(
    spy.mock.calls.filter(
      ([url, init]) => init?.method === "POST" && String(url).endsWith(`/agents/${agentId}/documents/memory`),
    ),
  ).toHaveLength(1);
  const journal = JSON.stringify(f.manager.runtimeOperations(f.hostId, f.instanceId));
  expect(journal).not.toContain(text);
  expect(journal).not.toContain(input.text);
});

it("imports remote native sources through dedicated grants, edits private profiles and reads historical receipts without replay", async () => {
  const f = await setup(),
    configPath = join(f.root, "native-config.toml"),
    authPath = join(f.root, "native-auth.json"),
    secret = "REMOTE_SOURCE_PRIVATE_MARKER";
  const config = `model="fixture-model"\nmodel_provider="fixture"\n[model_providers.fixture]\nbase_url="http://127.0.0.1:4567/private/route"\nwire_api="responses"\nexperimental_bearer_token="${secret}"\n`;
  await writeFile(configPath, config);
  await writeFile(authPath, '{"OPENAI_API_KEY":"other-private-key"}');
  const manager = f.manager,
    listing = await manager.runtimeEngineSources(f.hostId, f.instanceId, { kind: "codex-config", path: f.root });
  expect(listing.entries.some((e) => e.path === configPath && e.kind === "file")).toBe(true);
  expect(JSON.stringify(listing)).not.toContain(secret);
  const source = await manager.selectEngineSource(f.hostId, f.instanceId, "codex-config", configPath),
    auth = await manager.selectEngineSource(f.hostId, f.instanceId, "codex-auth", authPath),
    cwd = await manager.selectDirectory(f.hostId, f.instanceId, f.root),
    skill = await manager.selectSkillDirectory(f.hostId, f.instanceId, f.root);
  for (const invalid of [cwd.selectionId, skill.selectionId, auth.selectionId])
    await expect(
      manager.previewEngineImport(f.hostId, f.instanceId, { engine: "codex", configSelectionId: invalid }),
    ).rejects.toMatchObject({ statusCode: 409 });
  const preview = await manager.previewEngineImport(f.hostId, f.instanceId, {
    engine: "codex",
    configSelectionId: source.selectionId,
  });
  expect(preview).toMatchObject({ supported: true, authentication: "bearer" });
  expect(JSON.stringify(preview)).not.toContain(secret);
  expect(JSON.stringify(preview)).not.toContain("/private/route");
  expect(
    (await manager.runtimeEngineImportReceipt(f.hostId, f.instanceId, { engine: "codex", previewId: preview.id }))
      .state,
  ).toBe("not_found");
  const mutate = (
    requestId: string,
    action: Parameters<typeof manager.mutateRuntime>[3],
    input: unknown,
    id?: string,
  ) => manager.mutateRuntime(f.hostId, f.instanceId, requestId, action, input, id);
  await expect(
    mutate(randomUUID(), "confirmEngineImport", { engine: "claude", previewId: preview.id }),
  ).rejects.toMatchObject({ statusCode: 409 });
  const requestId = randomUUID(),
    input = { engine: "codex", previewId: preview.id },
    fetch = globalThis.fetch,
    spy = vi.spyOn(globalThis, "fetch");
  let lost = false;
  spy.mockImplementation(async (url, init) => {
    const result = await fetch(url, init);
    if (!lost && init?.method === "POST" && String(url).endsWith("/engine-configurations/codex/import-confirm")) {
      lost = true;
      throw Error("lost acknowledgement");
    }
    return result;
  });
  expect((await mutate(requestId, "confirmEngineImport", input)).operation.state).toBe("unknown");
  await manager.connect(f.hostId, "fixture-ssh-password");
  const receipt = await manager.runtimeEngineImportReceipt(f.hostId, f.instanceId, {
    engine: "codex",
    previewId: preview.id,
  });
  expect(receipt.state).toBe("confirmed");
  if (receipt.state !== "confirmed") throw Error("missing receipt");
  expect((await mutate(requestId, "confirmEngineImport", input)).operation.state).toBe("unknown");
  expect(
    spy.mock.calls.filter(
      ([url, init]) => init?.method === "POST" && String(url).endsWith("/engine-configurations/codex/import-confirm"),
    ),
  ).toHaveLength(1);
  await expect(
    manager.previewEngineImport(f.hostId, f.instanceId, { engine: "codex", configSelectionId: source.selectionId }),
  ).rejects.toMatchObject({ statusCode: 409 });
  const reopened = new RemoteHostStore(f.managerDir);
  expect(reopened.runtimeOperations(f.hostId, f.instanceId).find((op) => op.requestId === requestId)).toMatchObject({
    engineImport: { engine: "codex", previewId: preview.id },
  });
  const id = receipt.reference.id;
  expect(
    (
      await mutate(
        randomUUID(),
        "updateEngineConfiguration",
        { engine: "codex", patch: { expectedRevision: 1, name: "Updated", model: "new-model" } },
        id,
      )
    ).operation.state,
  ).toBe("accepted");
  const privateConfig = f.service.engineConfigurations.store.resolve(id, 2);
  expect(privateConfig.baseUrl).toBe("http://127.0.0.1:4567/private/route");
  expect(privateConfig.authentication).toEqual({ kind: "api-key", key: secret });
  expect(
    await manager.runtimeEngineImportReceipt(f.hostId, f.instanceId, { engine: "codex", previewId: preview.id }),
  ).toMatchObject({ state: "confirmed", configuration: { revision: 1, model: "fixture-model" } });
  expect((await manager.runtimeProfiles(f.hostId, f.instanceId))[0]).toMatchObject({
    id,
    revision: 2,
    model: "new-model",
  });
  expect(
    (
      await mutate(
        randomUUID(),
        "updateEngineConfiguration",
        { engine: "codex", patch: { expectedRevision: 1, name: "Stale", model: "new-model" } },
        id,
      )
    ).operation,
  ).toMatchObject({ state: "rejected", statusCode: 409 });
  expect((await mutate(randomUUID(), "removeEngineConfiguration", { engine: "codex" }, id)).operation.state).toBe(
    "accepted",
  );
  expect(
    await manager.runtimeEngineImportReceipt(f.hostId, f.instanceId, { engine: "codex", previewId: preview.id }),
  ).toMatchObject({ state: "deleted", reference: { id, revision: 1 } });
  expect(await readFile(configPath, "utf8")).toBe(config);
  expect(JSON.stringify(manager.runtimeOperations(f.hostId, f.instanceId))).not.toContain(secret);
  expect(JSON.stringify(manager.runtimeOperations(f.hostId, f.instanceId))).not.toContain("/private/route");
});
it("previews and confirms remote Claude Bearer using the public origin and no private credential", async () => {
  const { manager, hostId, instanceId, root } = await setup();
  const configPath = join(root, "settings.json");
  const secret = "REMOTE_CLAUDE_PRIVATE_MARKER";
  await writeFile(
    configPath,
    JSON.stringify({
      model: "claude-fixture",
      env: { ANTHROPIC_AUTH_TOKEN: secret, ANTHROPIC_BASE_URL: "http://127.0.0.1:4567/private/route" },
    }),
  );
  const selected = await manager.selectEngineSource(hostId, instanceId, "claude-config", configPath);
  const preview = await manager.previewEngineImport(hostId, instanceId, {
    engine: "claude",
    configSelectionId: selected.selectionId,
  });
  expect(preview).toMatchObject({
    supported: true,
    authentication: "bearer",
    model: "claude-fixture",
    endpointOrigin: "http://127.0.0.1:4567",
  });
  expect(await manager.runtimeProfiles(hostId, instanceId)).toEqual([]);
  const result = await manager.mutateRuntime(hostId, instanceId, randomUUID(), "confirmEngineImport", {
    engine: "claude",
    previewId: preview.id,
  });
  expect(result.operation.state).toBe("accepted");
  const receipt = await manager.runtimeEngineImportReceipt(hostId, instanceId, {
    engine: "claude",
    previewId: preview.id,
  });
  expect(receipt).toMatchObject({ state: "confirmed", configuration: { engine: "claude", authentication: "bearer" } });
  const publicData = JSON.stringify({
    preview,
    result,
    receipt,
    profiles: await manager.runtimeProfiles(hostId, instanceId),
  });
  expect(publicData).not.toContain(secret);
  expect(publicData).not.toContain("/private/route");
});
it("uses the connected worker for fixed CLI diagnostics, manual paths and saved model history", async () => {
  const { manager, hostId, instanceId, root, service, store } = await setup();
  const path = join(root, "worker-claude");
  await writeFile(path, '#!/bin/sh\n[ "$1" = --version ] || exit 1\nprintf "claude 1.2.3\\n"\n');
  await chmod(path, 0o700);
  const before = await manager.runtimeEngineDiagnostics(hostId, instanceId);
  expect(before.programs.find(({ engine }) => engine === "claude")?.available).toBe(false);
  const response = await manager.runtimeEngineDiagnostics(hostId, instanceId, {
    kind: "program",
    engine: "claude",
    path,
  });
  expect(response.programs.find(({ engine }) => engine === "claude")).toMatchObject({
    available: true,
    path,
    version: "1.2.3",
  });
  expect(response.modelChecks).toEqual([]);
  expect(service.engineDiagnostics.executable("claude")).toBe(path);
  const configuration = service.engineConfigurations.create(
    {
      id: randomUUID(),
      name: "Worker profile",
      model: "fixture-model",
      baseUrl: "https://example.test",
      authentication: { kind: "api-key", key: "fixture-only" },
    },
    "claude",
  );
  const history = {
    requestId: randomUUID(),
    configurationId: configuration.id,
    revision: configuration.revision,
    startedAt: "2026-12-07T12:00:00.000Z",
    status: "failed" as const,
  };
  store.saveEngineModelCheck({ ...history, reason: "auxiliary-isolation-refused" });
  const expected = { ...history, reason: "auxiliary-isolation-refused" };
  expect(await manager.runtimeProfiles(hostId, instanceId)).toMatchObject([
    { id: configuration.id, revision: configuration.revision, engine: "claude", name: "Worker profile" },
  ]);
  expect((await manager.runtimeEngineDiagnostics(hostId, instanceId)).modelChecks).toEqual([expected]);
  const rechecked = await manager.runtimeEngineDiagnostics(hostId, instanceId, { kind: "program", engine: "claude" });
  expect(rechecked.modelChecks).toEqual([expected]);
});
it("routes a scoped remote copy to the new profile and returns its single Agent binding", async () => {
  const { manager, service, hostId, instanceId } = await setup();
  const id = randomUUID(),
    copyId = randomUUID();
  service.createAgent({ id: "one", engine: "codex", name: "One" });
  service.createAgent({ id: "two", engine: "codex", name: "Two" });
  service.engineConfigurations.create({
    id,
    name: "shared",
    model: "original",
    baseUrl: "https://example.test/private",
    authentication: { kind: "api-key", key: "only-in-vault" },
  });
  service.setAgentConfiguration("one", id);
  service.setAgentConfiguration("two", id);
  expect(await manager.runtimeProfiles(hostId, instanceId)).toMatchObject([
    {
      id,
      boundAgents: [
        { id: "one", name: "One" },
        { id: "two", name: "Two" },
      ],
    },
  ]);
  const outcome = await manager.mutateRuntime(
    hostId,
    instanceId,
    randomUUID(),
    "updateEngineConfiguration",
    {
      engine: "codex",
      patch: {
        expectedRevision: 1,
        name: "Private copy",
        model: "edited",
        scope: { kind: "copy", id: copyId, agentId: "one" },
      },
    },
    id,
  );
  expect(outcome.operation).toMatchObject({ state: "accepted", target: copyId });
  const profiles = await manager.runtimeProfiles(hostId, instanceId);
  expect(profiles.find((value) => value.id === copyId)).toMatchObject({
    model: "edited",
    boundAgents: [{ id: "one" }],
  });
  expect(profiles.find((value) => value.id === id)).toMatchObject({ model: "original", boundAgents: [{ id: "two" }] });
  expect(JSON.stringify({ outcome, profiles })).not.toMatch(/only-in-vault|example\.test\/private/);
});
it.each(["lost", "malformed"])(
  "isolates native MCP purposes and persists original receipt indexes after a %s confirmation acknowledgement",
  async (fault) => {
    const f = await setup(),
      path = join(f.root, "mcp-native.json"),
      privateValue = "MCP_PRIVATE_SOURCE_VALUE";
    await writeFile(
      path,
      JSON.stringify({ mcpServers: { fixture: { command: "must-not-run", env: { KEY: privateValue } } } }),
    );
    const provider = await f.manager.selectEngineSource(f.hostId, f.instanceId, "claude-config", path),
      selected = await f.manager.selectEngineSource(f.hostId, f.instanceId, "claude-mcp", path);
    await expect(
      f.manager.previewMcpImport(f.hostId, f.instanceId, { source: "claude", selectionId: provider.selectionId }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      f.manager.previewMcpImport(f.hostId, f.instanceId, { source: "codex", selectionId: selected.selectionId }),
    ).rejects.toMatchObject({ statusCode: 409 });
    const preview = await f.manager.previewMcpImport(f.hostId, f.instanceId, {
      source: "claude",
      selectionId: selected.selectionId,
    });
    expect(JSON.stringify(preview)).not.toContain(privateValue);
    const requestId = randomUUID(),
      input = { source: "claude", previewId: preview.id },
      originalFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const response = await originalFetch(url, init);
      if (init?.method === "POST" && String(url).endsWith(`/resources/mcp-imports/${preview.id}/confirm`))
        if (fault === "lost") throw Error("lost ACK");
        else return Response.json({ ...(await response.json()), rawSecret: privateValue });
      return response;
    });
    expect(
      (await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "confirmMcpImport", input)).operation.state,
    ).toBe("unknown");
    await f.manager.connect(f.hostId, "fixture-ssh-password");
    expect((await f.manager.runtimeMcpImportReceipt(f.hostId, f.instanceId, preview.id)).state).toBe("confirmed");
    expect(
      (await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "confirmMcpImport", input)).operation.state,
    ).toBe("unknown");
    expect(
      spy.mock.calls.filter(
        ([url, init]) =>
          init?.method === "POST" && String(url).endsWith(`/resources/mcp-imports/${preview.id}/confirm`),
      ),
    ).toHaveLength(1);
    const reopened = new RemoteHostStore(f.managerDir),
      journal = reopened.runtimeOperations(f.hostId);
    expect(journal.find((item) => item.requestId === requestId)).toMatchObject({
      mcpImport: { source: "claude", previewId: preview.id },
    });
    expect(JSON.stringify(journal)).not.toContain(privateValue);
    await expect(
      f.manager.previewMcpImport(f.hostId, f.instanceId, { source: "claude", selectionId: selected.selectionId }),
    ).rejects.toMatchObject({ statusCode: 409 });
  },
);

it.each(["periodic", "once"])(
  "keeps %s Cron bodies exact and reads paused manual receipts without replaying malformed-success writes",
  async (mode) => {
    const f = await setup("word"),
      agentId = randomUUID(),
      conversationId = randomUUID(),
      planId = randomUUID();
    f.service.createAgent({ id: agentId, engine: "codex" });
    f.service.createConversation({ id: conversationId, agentId, cwd: f.directory });
    const mutate = (
      requestId: string,
      action: Parameters<typeof f.manager.mutateRuntime>[3],
      input: unknown,
      target = planId,
    ) => f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, action, input, target);
    const plan = {
      id: planId,
      name: "word plan",
      ...(mode === "once" ? { localAt: "2031-11-20T09:30" } : { expression: "0 9 * * *" }),
      action: { type: "agent.message", payload: { conversationId, input: "word ORIGINAL_CRON_BODY" } },
    };
    expect((await mutate(randomUUID(), "createCronPlan", { plan })).operation.state).toBe("accepted");
    const localAt = "localAt" in plan ? plan.localAt : undefined;
    const expected = { id: plan.id, name: plan.name, action: plan.action };
    const initial = await f.manager.runtimeCronSnapshot(f.hostId, f.instanceId);
    expect(initial.plans[0]).toMatchObject(
      localAt ? { ...expected, once: { localAt, timezone: initial.timezone } } : plan,
    );
    expect((await mutate(randomUUID(), "setCronPlanEnabled", { enabled: false })).operation.state).toBe("accepted");
    expect(
      (
        await mutate(randomUUID(), "updateCronPlan", {
          patch: {
            expectedRevision: 2,
            name: "stale",
            ...(localAt ? { localAt } : { expression: "0 9 * * *" }),
            input: "x",
          },
        })
      ).operation,
    ).toMatchObject({ state: "rejected", statusCode: 409 });
    for (const input of [
      { plan: { ...plan, timezone: "UTC" } },
      { plan: { ...plan, action: { ...plan.action, payload: { ...plan.action.payload, extra: true } } } },
    ])
      await expect(mutate(randomUUID(), "createCronPlan", input)).rejects.toMatchObject({ statusCode: 400 });
    const realFetch = globalThis.fetch,
      spy = vi.spyOn(globalThis, "fetch"),
      requestId = randomUUID(),
      manualRequestId = randomUUID();
    let changed = false;
    spy.mockImplementation(async (url, init) => {
      const response = await realFetch(url, init);
      if (!changed && init?.method === "POST" && String(url).endsWith(`/cron/plans/${planId}/run`)) {
        changed = true;
        return new Response(JSON.stringify({ id: "bad-reply" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return response;
    });
    expect((await mutate(requestId, "runCronPlan", { manualRequestId })).operation).toMatchObject({
      state: "unknown",
      cronManual: { planId, manualRequestId },
    });
    expect((await mutate(requestId, "runCronPlan", { manualRequestId })).operation.state).toBe("unknown");
    expect(
      spy.mock.calls.filter(
        ([url, init]) => init?.method === "POST" && String(url).endsWith(`/cron/plans/${planId}/run`),
      ),
    ).toHaveLength(1);
    const receipt = await f.manager.runtimeCronManualReceipt(f.hostId, f.instanceId, planId, manualRequestId);
    expect(receipt).toMatchObject({ state: "found", run: { action: plan.action, manualWhilePaused: true } });
    expect(await f.manager.runtimeCronManualReceipt(f.hostId, f.instanceId, planId, randomUUID())).toMatchObject({
      state: "not_found",
    });
    await expect(
      f.manager.runtimeCronManualReceipt(f.hostId, f.instanceId, randomUUID(), manualRequestId),
    ).rejects.toMatchObject({ statusCode: 409 });
    const reopened = new RemoteHostStore(f.managerDir);
    expect(reopened.runtimeOperation(requestId)?.cronManual).toEqual({ planId, manualRequestId });
    const journal = JSON.stringify(reopened.runtimeOperations(f.hostId));
    expect(journal).not.toContain("ORIGINAL_CRON_BODY");
    expect(journal).not.toContain("word plan");
  },
);

it.skipIf(process.platform === "win32")(
  "runs the real Bash command in the bound Worker cwd and reads its result over the original trusted route",
  async () => {
    const f = await setup("worker-bash"),
      agentId = randomUUID(),
      conversationId = randomUUID(),
      planId = randomUUID();
    f.service.createAgent({ id: agentId, engine: "codex" });
    f.service.createConversation({ id: conversationId, agentId, cwd: f.directory });
    const mutate = (kind: Parameters<typeof f.manager.mutateRuntime>[3], input: unknown) =>
      f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), kind, input, planId);
    const plan = {
      id: planId,
      name: "Worker Bash",
      localAt: "2031-12-09T10:00",
      action: {
        type: "bash",
        payload: {
          conversationId,
          command: "pwd; printf 'worker-result'",
          retries: 0,
          timeoutSeconds: 5,
          failure: "pause",
          notify: "none",
        },
      },
    };
    expect((await mutate("createCronPlan", { plan })).operation.state).toBe("accepted");
    expect((await mutate("setCronPlanEnabled", { enabled: false })).operation.state).toBe("accepted");
    f.service.cron.start();
    const manualRequestId = randomUUID();
    expect((await mutate("runCronPlan", { manualRequestId, expectedRevision: 1 })).operation.state).toBe("accepted");
    await vi.waitFor(
      async () => {
        const worker = await f.manager.runtimeCronSnapshot(f.hostId, f.instanceId);
        expect(worker.plans[0]).toMatchObject({ enabled: false });
        expect(worker.runs[0]).toMatchObject({
          planId,
          state: "completed",
          bash: { attempts: [{ state: "completed", exitCode: 0 }] },
        });
      },
      { timeout: 6000 },
    );
    const receipt = await f.manager.runtimeCronManualReceipt(f.hostId, f.instanceId, planId, manualRequestId);
    expect(receipt).toMatchObject({ state: "found", run: { state: "completed" } });
    if (receipt.state !== "found") throw Error("Missing receipt");
    const actual = receipt.run;
    const fetched = await f.manager.runtimeCronRunDetails(f.hostId, f.instanceId, actual.id);
    expect(fetched.bash?.attempts[0]?.output).toBe(`${f.directory}\nworker-result`);
    const storedPlan = f.store.cronPlans()[0]!;
    const output = "x".repeat(16_000);
    let oldestId: string | undefined;
    for (let index = 0; index < 70; index++) {
      const candidate = f.store.triggerCron(
        storedPlan,
        {
          ...actual,
          bash: undefined,
          id: randomUUID(),
          executionId: randomUUID(),
          state: "pending",
        },
        randomUUID(),
      );
      oldestId ??= candidate.id;
      f.store.saveCronRun({
        ...candidate,
        state: "completed",
        bash: { attempts: Array.from({ length: 4 }, () => ({ ...actual.bash!.attempts[0]!, output })) },
      });
    }
    expect(Buffer.byteLength(JSON.stringify(f.store.cronRuns()))).toBeGreaterThan(4_194_304);
    const bounded = await f.manager.runtimeCronSnapshot(f.hostId, f.instanceId);
    expect(bounded.runs).toHaveLength(71);
    expect(Buffer.byteLength(JSON.stringify(bounded))).toBeLessThan(100_000);
    expect(bounded.runs[1]?.action.payload.command).toBeUndefined();
    expect(bounded.runs[1]?.bash?.attempts[0]?.output).toBeUndefined();
    const older = await f.manager.runtimeCronRunDetails(f.hostId, f.instanceId, oldestId!);
    expect(older.action.payload.command).toBe(plan.action.payload.command);
    expect(older.bash?.attempts.map((attempt) => attempt.output)).toEqual(Array(4).fill(output));
    expect(f.store.executions()).toHaveLength(0);
  },
);

it.each([false, true])(
  "uses fixed worker credential-read and direct HTTP for explicit standalone=%s without Node evaluation",
  async (single) => {
    const f = await setup("private-password", { single });
    const command = f.commands.find((value) => value.args[single ? 1 : 2] === "credential-read")!;
    expect(command.program).toBe(single ? "/single literal $(false)" : "/node");
    expect(command.args).toEqual([
      ...(single ? [] : ["/entry"]),
      "service",
      "credential-read",
      "--data-dir",
      "/data",
      "--role",
      "worker",
      "--instance-id",
      f.instanceId,
      "--token-file",
      "/token",
    ]);
    expect(f.commands.some((value) => value.args.includes("-e"))).toBe(false);
    expect(f.forbiddenForward).not.toHaveBeenCalled();
    expect((await f.manager.snapshot(f.hostId)).snapshot).toMatchObject({ sequence: 0 });
    const before = await readFile(join(f.managerDir, "hosts.json"), "utf8");
    expect(before).not.toContain(f.token);
    const reopened = new RemoteHostStore(f.managerDir);
    expect(reopened.host(f.hostId)).toEqual(f.manager.list()[0]);
    expect(await readFile(join(f.managerDir, "hosts.json"), "utf8")).toBe(before);
  },
);
it.each([{ role: "primary" }, { instanceId: randomUUID() }, { extra: "private-reply-extra" }, { protocolVersion: 2 }])(
  "rejects malformed private credential receipts without exposing secrets: %j",
  async (credentialPatch) => {
    const f = await setup("private-password", { skipConnect: true, credentialPatch });
    await expect(f.manager.connect(f.hostId, "private-password")).rejects.toMatchObject({ statusCode: 502 });
    expect(JSON.stringify([f.manager.list(), f.manager.state(f.hostId), f.manager.operations(f.hostId)])).not.toContain(
      f.token,
    );
    expect(await readFile(join(f.managerDir, "hosts.json"), "utf8")).not.toContain(f.token);
    expect(f.commands.every((command) => !["-e", "start"].some((value) => command.args.includes(value)))).toBe(true);
    // Failed connection deliberately retains strict ownership; close it explicitly with the caller's password.
    await f.manager.lifecycle(f.hostId, "stop", {
      operationId: randomUUID(),
      expectedRevision: 1,
      instanceId: f.instanceId,
      password: "private-password",
    });
  },
);
it("routes atomic first chat, device defaults and title CAS without replaying an unknown request", async () => {
  const f = await setup();
  f.service.createAgent({ id: "first-agent", engine: "codex" });
  configureFixtureAgent(f.service, "first-agent");
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const preferences = await f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "saveWorkbenchPreferences", {
    expectedRevision: 0,
    defaultAgentId: "first-agent",
    selectionId: selection.selectionId,
    onboardingHandled: true,
  });
  expect(preferences.operation.state).toBe("accepted");
  const defaults = await f.manager.runtimeWorkbenchPreferences(f.hostId, f.instanceId);
  expect(defaults.preferences).toMatchObject({ defaultAgentId: "first-agent", defaultCwd: f.directory });
  const id = randomUUID(),
    conversationId = randomUUID(),
    executionId = randomUUID();
  const intent = {
    id,
    conversationId,
    executionId,
    preferencesRevision: 1,
    input: "original private first message",
    initialExecutionPreferences: { model: "custom/initial", reasoningEffort: "engine-default" },
  };
  const nativeFetch = globalThis.fetch;
  let nativeFailure = "";
  let posts = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await nativeFetch(input, init);
    if (String(input).endsWith("/conversation-starts") && init?.method === "POST") {
      posts++;
      if (!response.ok) nativeFailure = `native response ${response.status}: ${await response.text()}`;
      throw new Error("lost ACK after commit");
    }
    return response;
  });
  const unknown = await f.manager.mutateRuntime(f.hostId, f.instanceId, id, "startConversation", intent);
  expect(nativeFailure).toBe("");
  expect(unknown.operation.state).toBe("unknown");
  expect(f.store.conversations().find((value) => value.id === conversationId)).toMatchObject({
    agentId: "first-agent",
    cwd: f.directory,
  });
  const duplicate = await f.manager.mutateRuntime(f.hostId, f.instanceId, id, "startConversation", intent);
  expect(duplicate.operation.state).toBe("unknown");
  expect(posts).toBe(1);
  await expect(
    f.manager.mutateRuntime(f.hostId, f.instanceId, id, "startConversation", { ...intent, input: "different" }),
  ).rejects.toThrow();
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  const receipt = await f.manager.runtimeConversationStartReceipt(f.hostId, f.instanceId, id);
  expect(receipt).toMatchObject({ state: "accepted", intent, execution: { id: executionId } });
  expect(f.manager.runtimeOperations(f.hostId, f.instanceId).find((op) => op.requestId === id)?.state).toBe("accepted");
  expect(posts).toBe(1);
  f.service.executionPreferences.save({
    id: randomUUID(),
    conversationId,
    expectedRevision: 0,
    model: "custom/later",
    reasoningEffort: "high",
  });
  await expect(
    f.manager.mutateRuntime(
      f.hostId,
      f.instanceId,
      randomUUID(),
      "changeDirectory",
      { selectionId: selection.selectionId },
      conversationId,
    ),
  ).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("在其他目录新建会话") });
  expect(f.store.conversations().find((item) => item.id === conversationId)?.cwd).toBe(f.directory);
  const historical = await f.manager.runtimeConversationStartReceipt(f.hostId, f.instanceId, id);
  expect(historical).toMatchObject({
    intent,
    resolved: { executionPreferences: { revision: 0, ...intent.initialExecutionPreferences } },
    conversation: { executionPreferences: { revision: 1, model: "custom/later" } },
  });
  const titleRevision = f.store.conversations().find((value) => value.id === conversationId)!.titleRevision!;
  const renamed = await f.manager.mutateRuntime(
    f.hostId,
    f.instanceId,
    randomUUID(),
    "renameConversation",
    { expectedRevision: titleRevision, title: "Manual title" },
    conversationId,
  );
  expect(renamed.operation.state).toBe("accepted");
  const stale = await f.manager.mutateRuntime(
    f.hostId,
    f.instanceId,
    randomUUID(),
    "renameConversation",
    { expectedRevision: titleRevision, title: "Stale title" },
    conversationId,
  );
  expect(stale.operation).toMatchObject({ state: "rejected", statusCode: 409 });
  expect(f.store.conversations().find((value) => value.id === conversationId)?.title).toBe("Manual title");
  expect(JSON.stringify(f.manager.runtimeOperations(f.hostId))).not.toContain(intent.input);
  await expect(
    f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "startConversation", {
      ...intent,
      id: randomUUID(),
      cwd: f.directory,
    }),
  ).rejects.toMatchObject({ statusCode: 400 });
});
it("validates raw first-chat identity before redacting only display text and keeps native paths exact", async () => {
  const f = await setup("a");
  f.service.createAgent({ id: "agent-a", engine: "codex" });
  configureFixtureAgent(f.service, "agent-a");
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const id = randomUUID();
  const intent = {
    id,
    conversationId: randomUUID(),
    executionId: randomUUID(),
    agentId: "agent-a",
    selectionId: selection.selectionId,
    input: "a private display message",
  };
  const reply = await f.manager.mutateRuntime(f.hostId, f.instanceId, id, "startConversation", intent);
  expect(reply.operation.state).toBe("accepted");
  expect(reply.result).toMatchObject({
    intent: {
      id,
      agentId: "agent-a",
      cwd: f.directory,
      input: "[已隐藏] priv[已隐藏]te displ[已隐藏]y mess[已隐藏]ge",
    },
    conversation: { agentId: "agent-a", cwd: f.directory },
  });
  const read = await f.manager.runtimeConversationStartReceipt(f.hostId, f.instanceId, id);
  expect(read).toMatchObject({ state: "accepted", intent: { id, agentId: "agent-a", cwd: f.directory } });
  expect(JSON.stringify(read)).not.toContain('"input":"a private display message"');
  expect(await f.manager.runtimeConversationStartReceipt(f.hostId, f.instanceId, randomUUID())).toEqual({
    state: "not_found",
  });
});

it("omits legacy Worker conversation prompts from snapshots and proxy mutation or receipt responses", async () => {
  const f = await setup();
  const agentId = "legacy-worker-agent";
  f.service.createAgent({ id: agentId, engine: "codex" });
  configureFixtureAgent(f.service, agentId);
  const conversationId = randomUUID();
  const requestId = randomUUID();
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const marker = { hash: "a".repeat(64), text: "SYNTHETIC_R24_LEGACY_WORKER" };
  const fetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await fetch(input, init);
    if (!response.ok) return response;
    const { pathname } = new URL(String(input));
    if (pathname === "/snapshot") {
      const result = await response.json();
      result.conversations = result.conversations.map((conversation: object) => ({
        ...conversation,
        promptSnapshot: marker,
      }));
      result.pending.push({ params: { promptSnapshot: "unrelated tool parameter" } });
      return Response.json(result, { status: response.status });
    }
    if (pathname.startsWith("/conversation-starts")) {
      const result = await response.json();
      if (result.state === "accepted") result.conversation.promptSnapshot = marker;
      return Response.json(result, { status: response.status });
    }
    if (pathname === "/conversations" || pathname.endsWith("/title") || pathname.endsWith("/project"))
      return Response.json({ ...(await response.json()), promptSnapshot: marker }, { status: response.status });
    return response;
  });
  const created = await f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "createConversation", {
    conversation: { id: conversationId, agentId, selectionId: selection.selectionId },
  });
  const first = await f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "startConversation", {
    id: requestId,
    conversationId: randomUUID(),
    executionId: randomUUID(),
    agentId,
    selectionId: (await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory)).selectionId,
    input: "ordinary message survives projection",
  });
  const renamed = await f.manager.mutateRuntime(
    f.hostId,
    f.instanceId,
    randomUUID(),
    "renameConversation",
    { expectedRevision: 0, title: "Renamed" },
    conversationId,
  );
  const moved = await f.manager.mutateRuntime(
    f.hostId,
    f.instanceId,
    randomUUID(),
    "moveConversationProject",
    { expectedRevision: 0, projectId: null },
    conversationId,
  );
  for (const { operation } of [created, first, renamed, moved]) expect(operation.state).toBe("accepted");
  for (const { result } of [created, renamed, moved]) {
    expect(result).toMatchObject({ id: conversationId, agentId });
    expect(result).not.toHaveProperty("promptSnapshot");
  }
  const receipt = await f.manager.runtimeConversationStartReceipt(f.hostId, f.instanceId, requestId);
  for (const value of [first.result, receipt]) {
    expect(value).toMatchObject({ intent: { input: "ordinary message survives projection" }, state: "accepted" });
    expect(value).not.toHaveProperty("conversation.promptSnapshot");
  }
  for (const value of [await f.manager.snapshot(f.hostId), await f.manager.runtimeSnapshot(f.hostId, f.instanceId)]) {
    expect(value).toMatchObject({
      snapshot: {
        conversations: expect.arrayContaining([expect.objectContaining({ id: conversationId })]),
        pending: expect.arrayContaining([{ params: { promptSnapshot: "unrelated tool parameter" } }]),
      },
    });
    expect(JSON.stringify(value)).not.toContain(marker.text);
  }
  expect(JSON.stringify(f.manager.runtimeOperations(f.hostId))).not.toContain(marker.text);
});

it("recovers unknown conversation preferences only from original hash and never repeats the POST", async () => {
  const f = await setup();
  f.service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(f.service, "a");
  f.service.createConversation({ id: "c", agentId: "a", cwd: f.directory });
  const id = randomUUID(),
    intent = {
      id,
      conversationId: "c",
      expectedRevision: 0,
      model: "custom/private-model",
      reasoningEffort: "engine-default",
    };
  const native = globalThis.fetch;
  let posts = 0,
    notFound = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await native(input, init);
    if (init?.method === "POST" && String(input).endsWith("/conversation-execution-preferences")) {
      posts++;
      throw Error("lost accepted preference ACK");
    }
    if (notFound && String(input).endsWith("/conversation-execution-preferences/" + id))
      return new Response(JSON.stringify({ state: "not_found" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    return response;
  });
  const unknown = await f.manager.mutateRuntime(f.hostId, f.instanceId, id, "saveExecutionPreferences", intent);
  expect(unknown.operation.state).toBe("unknown");
  expect(f.service.executionPreferences.read("c").revision).toBe(1);
  await f.manager.mutateRuntime(f.hostId, f.instanceId, id, "saveExecutionPreferences", intent);
  expect(posts).toBe(1);
  await expect(
    f.manager.mutateRuntime(f.hostId, f.instanceId, id, "saveExecutionPreferences", { ...intent, model: "foreign" }),
  ).rejects.toMatchObject({ statusCode: 409 });
  for (const [host, instance] of [
    [randomUUID(), f.instanceId],
    [f.hostId, randomUUID()],
  ])
    await expect(
      Promise.resolve().then(() => f.manager.runtimeExecutionPreferencesReceipt(host, instance, id)),
    ).rejects.toMatchObject({ statusCode: 409 });
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  notFound = true;
  expect(await f.manager.runtimeExecutionPreferencesReceipt(f.hostId, f.instanceId, id)).toEqual({
    state: "not_found",
  });
  expect(f.manager.runtimeOperations(f.hostId).find((o) => o.requestId === id)?.state).toBe("unknown");
  notFound = false;
  const receipt = await f.manager.runtimeExecutionPreferencesReceipt(f.hostId, f.instanceId, id);
  expect(receipt).toMatchObject({ state: "accepted", intent, applied: { revision: 1, model: intent.model } });
  expect(f.manager.runtimeOperations(f.hostId).find((o) => o.requestId === id)?.state).toBe("accepted");
  expect(posts).toBe(1);
  expect(await readFile(join(f.managerDir, "hosts.json"), "utf8")).not.toContain(intent.model);
});
it("rejects a foreign same-ID preferences proof and receipts belonging to another action", async () => {
  const f = await setup();
  f.service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(f.service, "a");
  f.service.createConversation({ id: "c", agentId: "a", cwd: f.directory });
  const id = randomUUID(),
    original = { id, conversationId: "c", expectedRevision: 0, model: "original", reasoningEffort: null };
  f.service.executionPreferences.save(original);
  const native = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await native(input, init);
    if (init?.method === "POST" && String(input).endsWith("/conversation-execution-preferences"))
      throw Error("lost rejected ACK");
    return response;
  });
  const unknown = await f.manager.mutateRuntime(f.hostId, f.instanceId, id, "saveExecutionPreferences", {
    ...original,
    model: "different",
  });
  expect(unknown.operation.state).toBe("unknown");
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  await expect(f.manager.runtimeExecutionPreferencesReceipt(f.hostId, f.instanceId, id)).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(f.manager.runtimeOperations(f.hostId).find((o) => o.requestId === id)?.state).toBe("unknown");
  const otherId = randomUUID();
  await f.manager.mutateRuntime(f.hostId, f.instanceId, otherId, "createAgent", {
    agent: { id: "other", engine: "codex" },
  });
  await expect(
    Promise.resolve().then(() => f.manager.runtimeExecutionPreferencesReceipt(f.hostId, f.instanceId, otherId)),
  ).rejects.toMatchObject({ statusCode: 409 });
});
it("real remote HTTP rejects nested/outer preference and message fields before native dispatch", async () => {
  const f = await setup();
  const { default: Fastify } = await import("fastify"),
    { registerRemoteApi } = await import("./api.js");
  const api = Fastify();
  registerRemoteApi(api, f.manager, randomUUID());
  cleanup.push(() => api.close());
  const origin = await api.listen({ host: "127.0.0.1", port: 0 }),
    base = origin + `/remote-hosts/${f.hostId}/runtime`;
  const identity = { instanceId: f.instanceId, requestId: randomUUID() };
  for (const [path, payload] of [
    [
      "/conversation-starts",
      {
        ...identity,
        id: identity.requestId,
        conversationId: "c",
        executionId: "e",
        agentId: "a",
        input: "text",
        initialExecutionPreferences: { model: null, reasoningEffort: null, credential: "forbidden" },
      },
    ],
    [
      "/conversation-execution-preferences",
      {
        ...identity,
        id: identity.requestId,
        conversationId: "c",
        expectedRevision: 0,
        model: "custom",
        reasoningEffort: null,
        credentials: "forbidden",
      },
    ],
    [
      "/conversation-execution-preferences",
      {
        ...identity,
        id: identity.requestId,
        conversationId: "c",
        expectedRevision: 0,
        model: { nested: "bad" },
        reasoningEffort: null,
      },
    ],
    ["/executions", { ...identity, execution: { id: "e", conversationId: "c", input: "text", model: "bypass" } }],
    [
      "/executions",
      { ...identity, execution: { id: "e", conversationId: "c", input: "text", reasoningEffort: "high" } },
    ],
  ] as const) {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(response.status).toBe(400);
  }
  expect(f.store.conversations()).toEqual([]);
  expect(f.manager.runtimeOperations(f.hostId)).toEqual([]);
});
it("routes a complete Agent creation and its read-only receipt through the selected worker instance", async () => {
  const f = await setup();
  const { default: Fastify } = await import("fastify");
  const { registerRemoteApi } = await import("./api.js");
  const app = Fastify();
  registerRemoteApi(app, f.manager, randomUUID());
  cleanup.push(() => app.close());
  const registered = f.service.resources.create({
    id: randomUUID(),
    name: "Worker-local MCP",
    transport: "http",
    url: "https://fixture.invalid/mcp",
  });
  f.service.resources.create({
    id: randomUUID(),
    name: "Unavailable Worker MCP",
    transport: "stdio",
    command: join(f.root, "never-installed"),
  });
  const url = `/remote-hosts/${f.hostId}/runtime/agent-setups`;
  const intent = {
    id: "routed-request",
    agentId: "routed-agent",
    engine: "codex",
    name: "Remote draft",
    avatar: "🐧",
    configurationId: null,
    setDefault: false,
    initialPrompt: "Worker-only prompt fixture",
  };
  const submit = (instanceId: string) => app.inject({ method: "POST", url, payload: { instanceId, intent } });
  expect((await submit(randomUUID())).statusCode).toBe(409);
  expect(f.store.agents()).toHaveLength(0);
  const result = await submit(f.instanceId);
  expect(result.statusCode).toBe(200);
  expect(result.json()).toMatchObject({
    state: "accepted",
    preferences: { defaultAgentId: intent.agentId },
    intent: { avatar: intent.avatar },
    agent: { avatar: intent.avatar },
  });
  expect(result.json().resourceWarning).toEqual({ skippedSkills: 0, duplicateSkills: 0, skippedMcp: 1 });
  expect(result.json().intent).not.toHaveProperty("resourceIds");
  expect(f.store.agentResources(intent.agentId).resourceIds).toEqual([registered.id]);
  expect(result.body).not.toContain("never-installed");
  expect(result.body).not.toContain(intent.initialPrompt);
  expect(f.store.agents()[0]?.avatar).toBe(intent.avatar);
  const proof = await app.inject({ url: `${url}/${intent.id}?instanceId=${f.instanceId}` });
  expect(proof.json()).toEqual(result.json());
  expect((await submit(f.instanceId)).statusCode).toBe(409);
  expect(f.store.agents()).toHaveLength(1);
  expect(await readFile(join(f.root, "remote", "agents", intent.agentId, "prompt.md"), "utf8")).toBe(
    intent.initialPrompt,
  );
  const other = { ...intent, id: "lost-request", agentId: "lost-agent", name: "Lost acknowledgement" };
  const nativeFetch = globalThis.fetch;
  let posts = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await nativeFetch(input, init);
    if (String(input).endsWith("/agent-setups") && init?.method === "POST" && response.ok) {
      posts++;
      throw new Error("Lost acknowledgement after worker commit");
    }
    return response;
  });
  const missingAck = await app.inject({ method: "POST", url, payload: { instanceId: f.instanceId, intent: other } });
  expect(missingAck.statusCode).toBe(502);
  expect(f.store.agents()).toHaveLength(2);
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  const recovered = await app.inject({ url: `${url}/${other.id}?instanceId=${f.instanceId}` });
  expect(recovered.json()).toMatchObject({
    state: "accepted",
    agent: { id: other.agentId },
    resourceWarning: { skippedSkills: 0, duplicateSkills: 0, skippedMcp: 1 },
  });
  expect(f.store.agentResources(other.agentId).resourceIds).toEqual([registered.id]);
  expect(posts).toBe(1);
});

it("continues the original Worker configuration conflict through a journaled HTTP request", async () => {
  const f = await setup();
  f.service.createAgent({ id: "worker-agent", engine: "codex" });
  configureFixtureAgent(f.service, "worker-agent");
  const conversation = f.service.createConversation({
    id: "conflict-conversation",
    agentId: "worker-agent",
    cwd: f.directory,
  });
  f.store.updateConversation({
    ...conversation,
    executionPreferences: {
      revision: 1,
      model: null,
      reasoningEffort: "invalid" as never,
    },
  });
  f.service.submit({ id: "original", conversationId: conversation.id, input: "preserved original" });
  await vi.waitFor(() =>
    expect(f.store.execution("original")).toMatchObject({ status: "configuration-blocked", attempts: 0 }),
  );
  f.store.updateConversation({
    ...conversation,
    executionPreferences: { revision: 2, model: null, reasoningEffort: null },
  });
  const requestId = randomUUID();
  const send = () =>
    f.manager.mutateRuntime(f.hostId, f.instanceId, requestId, "continueConfiguration", {}, "original");
  const result = await send();
  expect(result.operation).toMatchObject({ requestId, state: "accepted" });
  const replay = await send();
  expect(replay.operation).toEqual(result.operation);
  await vi.waitFor(() =>
    expect(f.store.execution("original")).toMatchObject({
      attempts: 1,
      status: "completed",
      input: "preserved original",
    }),
  );
  expect(f.store.executions()).toHaveLength(1);
});

it("advances reading on the exact connected Worker and exposes the durable cursor in its next snapshot", async () => {
  const f = await setup();
  const { default: Fastify } = await import("fastify");
  const { registerRemoteApi } = await import("./api.js");
  const proxy = Fastify();
  cleanup.push(() => proxy.close());
  registerRemoteApi(proxy, f.manager, randomUUID());
  f.store.createAgent({ id: "reading-agent", engine: "codex" });
  f.store.createConversation({ id: "reading-chat", agentId: "reading-agent", cwd: f.directory });
  const execution = {
    id: "reading-execution",
    conversationId: "reading-chat",
    agentId: "reading-agent",
    status: "queued" as const,
    attempts: 0,
    input: "hello",
  };
  f.store.createExecution(execution);
  const reply = f.store.saveExecution({ ...execution, status: "completed", output: "complete" }).sequence;
  const mark = (instanceId: string, extra = {}) =>
    proxy.inject({
      method: "POST",
      url: `/remote-hosts/${f.hostId}/runtime/conversation-read`,
      payload: { instanceId, conversationId: execution.conversationId, through: reply, ...extra },
    });
  expect((await mark(randomUUID())).statusCode).toBe(409);
  expect((await mark(f.instanceId, { device: "foreign" })).statusCode).toBe(400);
  expect(f.store.reading.read(execution.conversationId)?.readSequence).toBe(0);
  expect((await mark(f.instanceId)).statusCode).toBe(200);
  const recordedSequence = f.store.latestSequence();
  expect((await mark(f.instanceId)).statusCode).toBe(200);
  expect(f.store.latestSequence()).toBe(recordedSequence);
  expect((await f.manager.runtimeSnapshot(f.hostId, f.instanceId)).snapshot).toMatchObject({
    conversations: [{ id: execution.conversationId, reading: { readSequence: reply, reply: { sequence: reply } } }],
  });
});

it("dispatches project membership CAS only to the bound Worker and preserves its original cwd", async () => {
  const f = await setup();
  f.service.createAgent({ id: "moving-agent", engine: "codex" });
  const worktree = join(f.directory, "left");
  await mkdir(worktree);
  f.service.createConversation({ id: "moving", agentId: "moving-agent", cwd: worktree });
  await f.service.projects.create({
    requestId: "project-create",
    id: "worker-project",
    name: "Worker project",
    cwd: f.root,
  });
  const sibling = join(f.directory, "sibling");
  await mkdir(sibling);
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: f.directory,
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid",
        GIT_COMMITTER_NAME: "Fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
    });
  await writeFile(join(worktree, "empty"), "");
  await writeFile(join(sibling, "note"), "old\n");
  git("init", "-q");
  git("add", "--", "left", "sibling");
  git("commit", "-qm", "Worker repository");
  await writeFile(join(sibling, "note"), "updated\n");
  await writeFile(join(sibling, "new"), "another\n");
  const scope = await f.manager.workspaceScope(f.hostId, f.instanceId, "moving");
  const move = (revision: number, projectId: string | null) =>
    f.manager.mutateRuntime(
      f.hostId,
      f.instanceId,
      randomUUID(),
      "moveConversationProject",
      { expectedRevision: revision, projectId },
      "moving",
    );
  const applied = await move(0, "worker-project");
  expect(applied.operation).toMatchObject({
    state: "accepted",
    action: "moveConversationProject",
    instanceId: f.instanceId,
  });
  expect(applied.result).toMatchObject({
    id: "moving",
    projectId: "worker-project",
    cwd: worktree,
    projectRevision: 1,
  });
  expect(await f.manager.workspaceScope(f.hostId, f.instanceId, "moving")).toEqual(scope);
  const gitQuery = { scopeId: scope.scopeId, gitScope: "repository" as const };
  expect(await f.manager.workspaceGitStatus(f.hostId, f.instanceId, "moving", gitQuery)).toMatchObject({
    repositoryRoot: f.directory,
    changes: [
      { path: "sibling/new", untracked: true },
      { path: "sibling/note", working: "modified" },
    ],
  });
  expect(
    await f.manager.workspaceGitDiff(f.hostId, f.instanceId, "moving", {
      ...gitQuery,
      path: "sibling/note",
      kind: "working",
    }),
  ).toMatchObject({ scope, text: expect.stringContaining("-old\n+updated") });
  const history = await f.manager.workspaceGitHistory(f.hostId, f.instanceId, "moving", gitQuery);
  expect(history.commits[0]?.subject).toBe("Worker repository");
  expect(
    await f.manager.workspaceGitCommit(f.hostId, f.instanceId, "moving", {
      ...gitQuery,
      commit: history.commits[0]!.id,
    }),
  ).toMatchObject({ changes: expect.arrayContaining([{ path: "sibling/note", kind: "added" }]) });
  expect((await f.manager.workspaceTree(f.hostId, f.instanceId, "moving", { scopeId: scope.scopeId })).entries).toEqual(
    [expect.objectContaining({ path: "empty" })],
  );
  await expect(
    f.manager.workspaceFile(f.hostId, f.instanceId, "moving", {
      scopeId: scope.scopeId,
      path: "../sibling/note",
    }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect((await move(0, null)).operation).toMatchObject({ state: "rejected", statusCode: 409 });
  await expect(
    f.manager.mutateRuntime(
      f.hostId,
      randomUUID(),
      randomUUID(),
      "moveConversationProject",
      { expectedRevision: 1, projectId: null },
      "moving",
    ),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(f.store.conversation("moving")?.projectId).toBe("worker-project");
  const removed = await move(1, null);
  expect(removed.operation.state).toBe("accepted");
  expect(removed.result).not.toHaveProperty("projectId");
  expect(f.store.conversation("moving")).toMatchObject({ cwd: worktree, projectRevision: 2 });
});

it("uses Worker history and trash through the remote mutation receipt boundary", async () => {
  const f = await setup();
  const local = await f.manager.runtimeKnowledgeList(f.hostId, f.instanceId);
  await writeFile(join(local.root, "远端旧笔记.md"), "# Worker history\nunique-note");
  const current = await f.manager.runtimeKnowledgeDocument(f.hostId, f.instanceId, "远端旧笔记");
  const { default: Fastify } = await import("fastify");
  const { registerRemoteApi } = await import("./api.js");
  const proxy = Fastify();
  registerRemoteApi(proxy, f.manager, randomUUID());
  cleanup.push(() => proxy.close());
  const url = `/remote-hosts/${f.hostId}/runtime/knowledge/history`;
  const read = (command: object, instanceId = f.instanceId) =>
    proxy.inject({ method: "POST", url: url + "/read", payload: { instanceId, command } });
  const mutate = (command: object, requestId = randomUUID()) =>
    proxy.inject({ method: "POST", url, payload: { instanceId: f.instanceId, requestId, command } });
  const key = current.historyKey;
  expect((await read({ action: "history", key })).json().history).toMatchObject([
    { version: current.version, actor: "external" },
  ]);
  expect((await read({ action: "version", key, version: current.version })).json().version.text).toContain(
    "unique-note",
  );
  const deletion = { action: "delete", key, expectedVersion: current.version };
  expect((await read(deletion)).statusCode).toBe(400);
  expect((await read({ action: "trash" }, randomUUID())).statusCode).toBe(409);
  const deletionId = randomUUID();
  expect((await mutate(deletion, deletionId)).json().operation.state).toBe("accepted");
  expect((await mutate(deletion, deletionId)).json().operation.state).toBe("accepted");
  expect((await read({ action: "trash" })).json().trash).toMatchObject([{ key, deletedBy: "user" }]);
  await writeFile(join(local.root, "远端旧笔记.md"), "# Occupied");
  expect(
    (
      await mutate({
        action: "restore",
        key,
        expectedVersion: current.version,
        version: current.version,
      })
    ).json().operation,
  ).toMatchObject({
    state: "rejected",
    statusCode: 409,
    error: "目标路径已占用，请另选路径。",
  });
  expect(await readFile(join(local.root, "远端旧笔记.md"), "utf8")).toBe("# Occupied");
  const restored = (
    await mutate({
      action: "restore",
      key,
      expectedVersion: current.version,
      version: current.version,
      destination: "已恢复/新版",
    })
  ).json();
  expect(restored.operation.state).toBe("accepted");
  expect(restored.result.document).toMatchObject({ historyKey: key, id: "已恢复/新版", text: current.text });
  expect(await readFile(join(local.root, "已恢复", "新版.md"), "utf8")).toBe(current.text);
});

it("answers a Worker knowledge proposal through the authenticated primary-to-Worker response route", async () => {
  const f = await setup();
  const { sharedKnowledgeChoice, sharedKnowledgeMethod } = await import("@cwb/runtime-core");
  f.service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(f.service, "a");
  await f.service.projects.create({
    id: "worker-project",
    requestId: "new-project",
    name: "Worker project",
    cwd: f.directory,
  });
  f.service.createConversation({ id: "knowledge-chat", agentId: "a", projectId: "worker-project", cwd: f.directory });
  const doc = f.service.knowledge.create(randomUUID(), "# Shared original");
  f.store.createExecution({
    id: "proposal-turn",
    agentId: "a",
    conversationId: "knowledge-chat",
    humanMessage: true,
    attempts: 1,
    status: "completed",
    nativeTurnId: "worker-turn",
    input: "请为项目更新共享笔记。",
  });
  const requestId = randomUUID();
  f.service.knowledgeTools.proposals.create(f.store.execution("proposal-turn")!, {
    requestId,
    projectId: "worker-project",
    key: doc.historyKey!,
    path: doc.id,
    copyPath: "worker-project-note",
    expectedVersion: doc.version!,
    text: "# Worker project version",
  });
  const snapshot = await f.manager.runtimeSnapshot(f.hostId, f.instanceId);
  expect(snapshot.snapshot.pending).toMatchObject([
    { method: sharedKnowledgeMethod, requestId: `knowledge-proposal-${requestId}` },
  ]);
  const { default: Fastify } = await import("fastify");
  const { registerRemoteApi } = await import("./api.js");
  const proxy = Fastify();
  registerRemoteApi(proxy, f.manager, randomUUID());
  cleanup.push(() => proxy.close());
  const answer = await proxy.inject({
    url: `/remote-hosts/${f.hostId}/runtime/requests/respond`,
    method: "POST",
    payload: {
      requestId: randomUUID(),
      instanceId: f.instanceId,
      response: {
        executionId: "proposal-turn",
        requestId: `knowledge-proposal-${requestId}`,
        attempt: 1,
        nativeTurnId: "worker-turn",
        answers: { choice: [sharedKnowledgeChoice.copy] },
      },
    },
  });
  expect(answer.json().operation.state).toBe("accepted");
  const updated = await f.manager.runtimeKnowledgeDocument(f.hostId, f.instanceId, "worker-project-note");
  const history = await f.manager.runtimeKnowledgeHistory(f.hostId, f.instanceId, {
    action: "history",
    key: updated.historyKey,
  });
  expect(history.history).toMatchObject([{ actor: "agent", agentId: "a" }]);
  expect(updated).toMatchObject({
    text: "# Worker project version",
    pins: { projectIds: ["worker-project"], agentIds: [] },
  });
  expect(f.service.knowledge.read(doc.id).text).toBe(doc.text);
});

it("keeps a Worker task on its original binding after an authenticated group member directory switch", async () => {
  const history = new Map<string, GroupHistoryPage>();
  const f = await setup(undefined, {
    onStart: async (request, service) => {
      const native = service.groupTools.compose(request, {}, []).mcpServers.cwb_internal_group;
      if (native.transport !== "http") throw new Error("Expected HTTP");
      const rpc = async (method: string, params: unknown) => {
        const response = await fetch(native.url, {
          method: "POST",
          headers: { ...native.headers, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        expect(response.status).toBe(200);
        return (await response.json()).result;
      };
      await rpc("initialize", { protocolVersion: "2025-11-25" });
      const result = await rpc("tools/call", { name: "history", arguments: {} });
      expect(result.isError, result.content[0].text).toBe(false);
      history.set(request.conversation.id, JSON.parse(result.content[0].text));
    },
  });
  await f.service.groupTools.start();
  const { GroupService } = await import("../groups/service.js");
  const primaryStore = new RuntimeStorage(join(f.root, "group-primary.sqlite"));
  const group = new GroupService({
    store: primaryStore,
    remotes: f.manager,
    assertWritable() {},
    write: (operation) => operation(),
    fault(error) {
      throw error;
    },
    admit: () => false,
    bindLocal() {},
    create(_input, value, members) {
      primaryStore.groups.create(value, members);
    },
  });
  cleanup.push(async () => {
    await group.seal();
    primaryStore.close();
  });
  primaryStore.createAgent({ id: "local", engine: "codex", name: "同名" });
  primaryStore.createAgent({ id: "peer", engine: "codex", name: "保留成员" });
  group.create({
    id: "g",
    name: "群",
    members: [
      { id: "local-member", agentId: "local", conversationId: "local-c", cwd: f.directory },
      { id: "peer-member", agentId: "peer", conversationId: "peer-c", cwd: f.directory },
    ],
  });
  f.service.createAgent({ id: "worker", engine: "codex", name: "同名" });
  configureFixtureAgent(f.service, "worker");
  const old = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const member = {
    id: "worker-member",
    agentId: "worker",
    conversationId: "worker-old",
    hostId: f.hostId,
    instanceId: f.instanceId,
    selectionId: old.selectionId,
  };
  await expect(group.addRemote("g", member)).rejects.toMatchObject({ statusCode: 409 });
  group.post("g", { id: "before-join", text: "prior private to this binding", mentions: [] });
  const added = await group.addRemote("g", { ...member, alias: "Worker 独立别名" });
  expect(added.remote?.state).toBe("ready");
  group.post("g", { id: "old-background", text: "old visible history", mentions: [] });
  group.post("g", { id: "old-task", text: "old task", mentions: [member.id] });
  group.post("g", { id: "after-old-task", text: "beyond the old cutoff", mentions: [] });
  const next = join(f.root, "worker next");
  await mkdir(next);
  const selected = await f.manager.selectDirectory(f.hostId, f.instanceId, next);
  const switched = await group.manage("g", {
    action: "move",
    memberId: member.id,
    conversationId: "worker-new",
    expectedRevision: group.snapshot("g").group.revision,
    instanceId: f.instanceId,
    selectionId: selected.selectionId,
  });
  expect(switched.members).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: member.id, conversationId: "worker-new", alias: "Worker 独立别名" }),
    ]),
  );
  group.post("g", { id: "new-background", text: "new visible history", mentions: [] });
  group.post("g", { id: "next-task", text: "new task", mentions: [member.id] });
  group.post("g", { id: "after-next-task", text: "beyond the new cutoff", mentions: [] });
  await vi.waitFor(
    () => {
      group.tick();
      expect(group.snapshot("g").deliveries.map((item) => [item.state, item.error])).not.toContainEqual(
        expect.arrayContaining(["failed"]),
      );
      expect(
        group.snapshot("g").deliveries.map((item) => item.state),
        JSON.stringify(group.snapshot("g").deliveries.map((item) => ({ state: item.state, error: item.error }))),
      ).toEqual(["completed", "completed"]);
    },
    { timeout: 7000 },
  );
  expect(
    group
      .snapshot("g")
      .messages.filter((message) => message.author === "member")
      .map((message) => message.authorCwd),
  ).toEqual([f.directory, next]);
  expect(f.store.conversation("worker-old")?.cwd).toBe(f.directory);
  expect(f.store.conversation("worker-new")?.cwd).toBe(next);
  expect(
    history
      .get("worker-old")
      ?.messages.map(({ id }) => id)
      .filter((id) => !/^[a-f0-9-]{36}$/.test(id)),
  ).toEqual(["old-background", "old-task"]);
  expect(history.get("worker-new")?.messages.map(({ id }) => id)).toEqual(["new-background", "next-task"]);

  const source = group.snapshot("g").deliveries.find((item) => item.triggerMessageId === "old-task")!;
  const remote = added.remote!;
  await waitForHostIdle(f.manager, f.hostId);
  const originalBinding = await f.manager.groupBinding(f.hostId, f.instanceId, remote.bindingId, remote.coordinatorId);
  await group.manage("g", {
    action: "remove",
    memberId: "local-member",
    expectedRevision: group.snapshot("g").group.revision,
  });
  const { groupActionHash } = await import("../groups/publication.js");
  const action = { kind: "send" as const, text: "no partial publication", memberIds: ["local-member", "peer-member"] };
  const outboxId = randomUUID();
  f.store.groups.createOutbox({
    ...action,
    id: outboxId,
    groupId: "g",
    memberId: member.id,
    coordinatorId: remote.coordinatorId,
    bindingId: remote.bindingId,
    dataId: originalBinding.dataId,
    executionId: source.executionId,
    attempt: 1,
    requestId: "worker-old-binding-publication",
    requestHash: groupActionHash(action),
    acknowledged: false,
    context: source.toolContext!,
    createdAt: new Date().toISOString(),
  });
  expect(f.store.groups.outbox(outboxId)?.publication).toBeUndefined();
  await vi.waitFor(
    () => {
      group.tick();
      expect(f.store.groups.outbox(outboxId)?.publication).toEqual({ state: "rejected", reason: "member-left" });
    },
    { timeout: 5000 },
  );
  expect(primaryStore.groups.outboxPublication(outboxId)).toEqual({ state: "rejected", reason: "member-left" });
  expect(primaryStore.groups.message(outboxId)).toBeUndefined();
  expect(group.snapshot("g").deliveries.filter((item) => item.triggerMessageId === outboxId)).toEqual([]);
}, 12000);

it("publishes one Worker summary from the original remote assistant over the authenticated group bridge", async () => {
  const observed: string[] = [];
  let releaseTarget!: () => void;
  const targetGate = new Promise<void>((resolve) => {
    releaseTarget = resolve;
  });
  const f = await setup(undefined, {
    onStart: async (request, service) => {
      const input = JSON.parse(request.execution.input);
      observed.push(input.summary ? "summary" : request.conversation.id);
      if (request.conversation.id === "remote-target") {
        await targetGate;
        return;
      }
      if (input.summary || request.conversation.id !== "remote-assistant") return;
      const native = service.groupTools.compose(request, {}, []).mcpServers.cwb_internal_group;
      if (native.transport !== "http") throw new Error("Expected HTTP");
      const rpc = async (method: string, params: object) => {
        const response = await fetch(native.url, {
          method: "POST",
          headers: { ...native.headers, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        return (await response.json()).result;
      };
      await rpc("initialize", { protocolVersion: "2025-11-25" });
      const submitted = await rpc("tools/call", {
        name: "dispatch",
        arguments: { requestId: "remote-summary", memberIds: ["target"], summarize: true },
      });
      expect(submitted.isError, submitted.content[0].text).toBe(false);
      expect(JSON.parse(submitted.content[0].text)).toMatchObject({ status: "worker-recorded", summarize: true });
    },
  });
  await f.service.groupTools.start();
  const { GroupService } = await import("../groups/service.js");
  const path = join(f.root, "summary-primary.sqlite");
  let primary = new RuntimeStorage(path);
  const open = () =>
    new GroupService({
      store: primary,
      remotes: f.manager,
      assertWritable() {},
      write: (operation) => operation(),
      fault(error) {
        throw error;
      },
      admit: () => false,
      bindLocal() {},
      create(_input, value, members) {
        primary.groups.create(value, members);
      },
    });
  let group = open();
  cleanup.push(async () => {
    releaseTarget();
    await group.seal();
    primary.close();
  });
  group.create({ id: "g", name: "Remote summary", members: [] });
  for (const [id, conversationId] of [
    ["assistant", "remote-assistant"],
    ["target", "remote-target"],
  ]) {
    f.service.createAgent({ id, engine: "codex", name: id });
    configureFixtureAgent(f.service, id);
    const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
    await group.addRemote("g", {
      id,
      agentId: id,
      conversationId,
      hostId: f.hostId,
      instanceId: f.instanceId,
      selectionId: selection.selectionId,
    });
  }
  group.configureRouting("g", group.snapshot("g").group.revision, "assistant", "assistant");
  group.post("g", { id: "need-summary", text: "Original question", mentions: [] });
  await vi.waitFor(
    () => {
      group.tick();
      expect(observed).toEqual(["remote-assistant", "remote-target"]);
      expect(group.snapshot("g").summaries).toMatchObject([{ state: "waiting" }]);
    },
    { timeout: 4000 },
  );
  const direct = group.snapshot("g").summaries![0].dispatchMessageId;
  await group.seal();
  primary.close();
  primary = new RuntimeStorage(path);
  group = open();
  expect(group.snapshot("g").summaries).toMatchObject([{ state: "waiting", dispatchMessageId: direct }]);
  releaseTarget();
  await vi.waitFor(
    () => {
      group.tick();
      expect(group.snapshot("g").summaries).toMatchObject([{ state: "completed", replyMessageId: expect.any(String) }]);
    },
    { timeout: 8000 },
  );
  expect(observed).toEqual(["remote-assistant", "remote-target", "summary"]);
  const state = group.snapshot("g");
  const reply = state.messages.find(({ id }) => id === state.summaries?.[0].replyMessageId)!;
  expect(reply).toMatchObject({ memberId: "assistant", mentions: [] });
  expect(state.deliveries.find(({ id }) => id === reply.deliveryId)).toMatchObject({
    source: "assistant-summary",
    conversationId: "remote-assistant",
  });
}, 12000);

it("reads a Worker group response and a lost steering acknowledgement without replaying the native call", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const onSteer = vi.fn(async () => {});
  const onRespond = vi.fn(async () => {});
  const f = await setup(undefined, {
    onStart: async () => gate,
    onSteer,
    onRespond,
  });
  await f.service.groupTools.start();
  const { GroupService } = await import("../groups/service.js");
  const local = new RuntimeStorage(join(f.root, "interactive-primary.sqlite"));
  const group = new GroupService({
    store: local,
    remotes: f.manager,
    assertWritable() {},
    write: (operation) => operation(),
    fault(error) {
      throw error;
    },
    admit: () => false,
    bindLocal() {},
    create(_input, value, members) {
      local.groups.create(value, members);
    },
  });
  cleanup.push(async () => {
    release();
    await group.seal();
    local.close();
  });
  group.create({ id: "group", name: "Worker actions", members: [] });
  f.service.createAgent({ id: "worker", engine: "codex" });
  configureFixtureAgent(f.service, "worker");
  const grant = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const member = await group.addRemote("group", {
    id: "member",
    agentId: "worker",
    conversationId: "group-worker",
    hostId: f.hostId,
    instanceId: f.instanceId,
    selectionId: grant.selectionId,
  });
  group.post("group", { id: "task", text: "worker task", mentions: ["member"] });
  const delivery = group.snapshot("group").deliveries[0];
  await vi.waitFor(() => {
    group.tick();
    expect(f.store.execution(delivery.executionId)?.status).toBe("running");
  });
  f.store.bindNativeThread("group-worker", "worker-thread");
  f.store.bindNativeTurn(delivery.executionId, "worker-turn");
  f.store.savePending({
    executionId: delivery.executionId,
    conversationId: "group-worker",
    requestId: "worker-ask",
    attempt: 1,
    nativeTurnId: "worker-turn",
    kind: "input",
    method: "user.questions",
    params: { questions: [] },
  });
  await vi.waitFor(() => {
    group.tick();
    expect(group.snapshot("group").deliveries[0].requests).toMatchObject({ pendingInput: true });
  });
  await waitForHostIdle(f.manager, f.hostId);
  const respond = await f.manager.mutateRuntime(f.hostId, f.instanceId, randomUUID(), "respond", {
    response: {
      executionId: delivery.executionId,
      requestId: "worker-ask",
      attempt: 1,
      nativeTurnId: "worker-turn",
      answers: { q: ["private-worker-answer"] },
    },
  });
  expect(respond.operation.state).toBe("accepted");
  expect(onRespond).toHaveBeenCalledOnce();
  f.store.resolvePending(delivery.executionId, "worker-ask", { attempt: 1, nativeTurnId: "worker-turn" });
  await vi.waitFor(() => {
    group.tick();
    expect(group.snapshot("group").deliveries[0].requests).toMatchObject({ answeredInput: true, pendingInput: false });
  });
  expect(JSON.stringify(group.snapshot("group"))).not.toContain("private-worker-answer");

  await waitForHostIdle(f.manager, f.hostId);

  const remoteSteering = f.manager.groupSteering.bind(f.manager);
  vi.spyOn(f.manager, "groupSteering").mockImplementation(async (...args) => {
    const receipt = await remoteSteering(...args);
    if (args[5]) throw new RemoteError("simulated lost acknowledgement", 502);
    return receipt;
  });
  const intent = {
    id: "interruption",
    groupId: "group",
    deliveryId: delivery.id,
    attempt: 1,
    nativeTurnId: "worker-turn",
    input: "single worker steer",
  };
  await expect(group.steer(intent)).resolves.toMatchObject({ state: "unknown" });
  await vi.waitFor(() => {
    group.tick();
    expect(group.snapshot("group").steering).toMatchObject([{ id: intent.id, state: "accepted" }]);
  });
  await expect(group.steer(intent)).resolves.toMatchObject({ state: "accepted" });
  expect(onSteer).toHaveBeenCalledExactlyOnceWith(delivery.executionId, 1, intent.nativeTurnId, intent.input);
  expect(group.snapshot("group").messages.filter(({ id }) => id === intent.id)).toMatchObject([
    { id: intent.id, steeringDeliveryId: delivery.id, mentions: [] },
  ]);
  expect(group.snapshot("group").deliveries.map(({ id }) => id)).toEqual([delivery.id]);
  expect(member.remote?.bindingId).toBe(group.snapshot("group").steering?.[0].bindingId);
});

it("sends both original same-named paths in order to local and Worker targets without copying or publishing them", async () => {
  const workerInputs: string[] = [];
  const f = await setup(undefined, {
    onStart: async ({ execution }) => {
      workerInputs.push(execution.input);
    },
  });
  await f.service.groupTools.start();
  const { GroupService } = await import("../groups/service.js");
  const { WorkspaceService } = await import("../workspaces/service.js");
  const store = new RuntimeStorage(join(f.root, "group-path-primary.sqlite"));
  const cwd = join(f.root, "primary workspace");
  await mkdir(cwd);
  await writeFile(join(cwd, "same.txt"), "LOCAL FILE NEVER COPIED");
  await writeFile(join(f.directory, "same.txt"), "WORKER FILE NEVER COPIED");
  store.createAgent({ id: "local", engine: "codex" });
  const workspaces = new WorkspaceService(() => store.conversations());
  let savedText = "PRIVATE KNOWLEDGE AT SEND";
  const readKnowledge = vi.fn(() => savedText);
  const group = new GroupService({
    readKnowledge,
    store,
    workspaces,
    remotes: f.manager,
    assertWritable() {},
    write: (operation) => operation(),
    fault(error) {
      throw error;
    },
    bindLocal() {},
    admit: (delivery) =>
      store.groups.admit(delivery, () => {
        store.createExecution({
          id: delivery.executionId,
          conversationId: delivery.conversationId!,
          agentId: "local",
          input: delivery.input!,
          status: "queued",
          attempts: 0,
        });
      }),
    create(_input, value, members) {
      for (const member of members)
        store.createConversation({
          id: member.conversationId,
          agentId: member.agentId,
          cwd: member.cwd!,
          purpose: { kind: "group-member", groupId: value.id, memberId: member.id },
        });
      store.groups.create(value, members);
    },
  });
  cleanup.push(async () => {
    await group.seal();
    await workspaces.close();
    store.close();
  });
  group.create({
    id: "g",
    name: "cross-device",
    members: [{ id: "local", agentId: "local", conversationId: "local-group", cwd }],
  });
  f.service.createAgent({ id: "worker", engine: "codex" });
  configureFixtureAgent(f.service, "worker");
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  await group.addRemote("g", {
    id: "worker",
    agentId: "worker",
    conversationId: "worker-group",
    hostId: f.hostId,
    instanceId: f.instanceId,
    selectionId: selection.selectionId,
    alias: "Worker member",
  });
  const local = await group.searchPaths({
    groupId: "g",
    memberId: "local",
    conversationId: "local-group",
    query: "same",
  });
  const remote = await group.searchPaths({
    groupId: "g",
    memberId: "worker",
    conversationId: "worker-group",
    query: "same",
  });
  expect(local.entries).toEqual(remote.entries);
  expect(local.scope.root).toBe(cwd);
  expect(remote.scope.root).toBe(f.directory);
  expect(group.pathTargets()).toMatchObject([{ memberId: "local" }]);
  expect(group.pathTargets(f.hostId, f.instanceId)).toMatchObject([{ memberId: "worker" }]);
  const refs = [
    {
      memberId: "worker",
      conversationId: "worker-group",
      scopeId: remote.scope.scopeId,
      path: "same.txt",
      kind: "file" as const,
    },
    {
      memberId: "local",
      conversationId: "local-group",
      scopeId: local.scope.scopeId,
      path: "same.txt",
      kind: "file" as const,
    },
  ];
  const message = {
    id: "cross-device-paths",
    text: "compare references",
    mentions: ["local", "worker"],
    paths: refs,
    knowledgeReferences: ["private-group-note.md"],
  };
  const published = await group.publish("g", message);
  expect(group.pathMessageProof("g", message)).toEqual({ accepted: true });
  expect(readKnowledge).toHaveBeenCalledExactlyOnceWith("private-group-note");
  savedText = "NEW CONTENT AFTER SEND";
  await expect(group.publish("g", message)).resolves.toEqual(published);
  expect(readKnowledge).toHaveBeenCalledTimes(1);
  await expect(group.publish("g", { ...message, knowledgeReferences: ["other.md"] })).rejects.toMatchObject({
    statusCode: 409,
  });
  await expect(group.publish("g", { ...message, paths: [...refs].reverse() })).rejects.toMatchObject({
    statusCode: 409,
  });
  await expect(
    group.publish("g", {
      ...message,
      id: "mixed-scope",
      paths: [{ ...refs[0], scopeId: local.scope.scopeId }],
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  await vi.waitFor(() => {
    group.tick();
    expect(workerInputs).toHaveLength(1);
    expect(store.executions()).toHaveLength(1);
  });
  const expected = [
    { kind: "file", path: join(f.directory, "same.txt"), sourceDevice: "remote", sourceHostId: f.hostId },
    { kind: "file", path: join(cwd, "same.txt"), sourceDevice: "主 Server" },
  ];
  expect(JSON.parse(workerInputs[0]).pathReferences).toEqual(expected);
  expect(JSON.parse(store.executions()[0].input).pathReferences).toEqual(expected);
  const originalKnowledge = [{ id: "private-group-note.md", text: "PRIVATE KNOWLEDGE AT SEND" }];
  expect(JSON.parse(workerInputs[0]).knowledgeReferences).toEqual(originalKnowledge);
  expect(JSON.parse(store.executions()[0].input).knowledgeReferences).toEqual(originalKnowledge);
  const workerExecution = f.service.store.executions().find((entry) => entry.conversationId === "worker-group")!;
  expect(f.service.projectExecution(workerExecution).input).not.toMatch(/private-group-note|PRIVATE KNOWLEDGE AT SEND/);
  const publicState = JSON.stringify(group.snapshot("g"));
  expect(publicState).not.toMatch(/same\.txt|NEVER COPIED|private-group-note|PRIVATE KNOWLEDGE/);
  expect(published.text).toBe("compare references");
  expect(group.snapshot("g").deliveries.every((delivery) => delivery.triggerMessageId === published.id)).toBe(true);
  group.configureRouting("g", group.snapshot("g").group.revision, "assistant", "worker");
  const assistantOnly = await group.publish("g", { id: "assistant-paths", text: "", mentions: [], paths: refs });
  expect(assistantOnly.routing).toMatchObject({ assistantMemberId: "worker" });
  await vi.waitFor(() => {
    group.tick();
    expect(workerInputs).toHaveLength(2);
  });
  expect(JSON.parse(workerInputs[1]).pathReferences).toEqual(expected);
  expect(JSON.parse(workerInputs[1]).knowledgeReferences).toBeUndefined();
  expect(
    group.snapshot("g").deliveries.filter((delivery) => delivery.triggerMessageId === "assistant-paths"),
  ).toMatchObject([{ memberId: "worker", source: "assistant-router" }]);
});

it("returns Worker Cron executions and Bash notices through the original group without disclosing command output in the system item", async () => {
  const f = await setup("worker-group-cron");
  await f.service.groupTools.start();
  const { GroupService } = await import("../groups/service.js");
  const primaryStore = new RuntimeStorage(join(f.root, "cron-primary.sqlite"));
  const group = new GroupService({
    store: primaryStore,
    remotes: f.manager,
    assertWritable() {},
    write: (operation) => operation(),
    fault(error) {
      throw error;
    },
    admit: () => false,
    bindLocal() {},
    create(_input, value, members) {
      primaryStore.groups.create(value, members);
    },
  });
  cleanup.push(async () => {
    await group.seal();
    primaryStore.close();
  });
  f.service.createAgent({ id: "worker", engine: "codex" });
  configureFixtureAgent(f.service, "worker");
  group.create({ id: "g", name: "定时群", members: [] });
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const member = await group.addRemote("g", {
    id: "member",
    agentId: "worker",
    conversationId: "member-chat",
    hostId: f.hostId,
    instanceId: f.instanceId,
    selectionId: selection.selectionId,
  });
  expect(member.remote?.state).toBe("ready");
  await group.pause("g", group.snapshot("g").group.revision, true);
  const plan = f.service.cron.create(
    {
      id: "shell",
      name: "private",
      localAt: "2031-12-09T10:00",
      action: {
        type: "bash",
        payload: {
          conversationId: "member-chat",
          command: "printf cron-private-result",
          retries: 0,
          timeoutSeconds: 5,
          failure: "pause",
          notify: "always",
        },
      },
    },
    true,
  );
  f.service.cron.start();
  const run = f.service.cron.runNow(plan.id, "manual", plan.revision);
  await vi.waitFor(
    () => {
      group.tick();
      const delivery = group.snapshot("g").deliveries[0];
      expect(delivery?.state, delivery?.error).toBe("completed");
      expect(delivery).toMatchObject({ source: "cron", conversationId: "member-chat" });
    },
    { timeout: 6500 },
  );
  const messages = group.snapshot("g").messages;
  expect(messages.filter((message) => message.cronSource)).toMatchObject([
    { author: "system", cronSource: { kind: "bash", runId: run.id } },
  ]);
  expect(messages.find((message) => message.author === "system" && message.cronSource)?.text).not.toContain(
    "cron-private-result",
  );
  expect(messages.at(-1)).toMatchObject({ author: "member", text: "fixture-completed", memberId: "member" });
  const notice = f.store.cronRun(run.id)?.bash?.notification;
  expect(notice?.executionId).toBe(group.snapshot("g").deliveries[0]?.executionId);
  expect(f.store.execution(notice!.executionId)).toMatchObject({
    cronSource: { planId: plan.id, runId: run.id, kind: "bash" },
    input: expect.stringContaining("cron-private-result"),
  });
  expect(f.store.execution(notice!.executionId)?.humanMessage).toBeUndefined();
  await f.manager.freezeGroupCron(f.hostId, f.instanceId, member.remote!.bindingId, member.remote!.coordinatorId, true);
  expect(f.store.cronPlans()[0]?.enabled).toBe(false);
  expect(() => f.service.cron.setEnabled(plan.id, true)).toThrow("冻结");
}, 12000);

it("publishes an atomic cross-device group only after every Worker is prepared and reuses an earlier binding", async () => {
  const f = await setup();
  f.service.createAgent({ id: "a", engine: "codex", name: "第一位" });
  f.service.createAgent({ id: "b", engine: "codex", name: "第二位" });
  const { GroupService } = await import("../groups/service.js");
  const primary = new RuntimeStorage(join(f.root, "atomic-create-primary.sqlite"));
  const group = new GroupService({
    store: primary,
    remotes: f.manager,
    assertWritable() {},
    write: (operation) => operation(),
    fault(error) {
      throw error;
    },
    admit: () => false,
    bindLocal() {},
    create(input, value, members, intentHash) {
      expect(primary.groups.group(input.id)).toBeUndefined();
      primary.groups.create(value, members, { intentHash: intentHash!, avatar: input.avatar });
    },
  });
  cleanup.push(async () => {
    await group.seal();
    primary.close();
  });
  const scope = { hostId: f.hostId, instanceId: f.instanceId };
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const target = (agentId: string, id: string) => ({
    ...scope,
    id,
    agentId,
    selectionId: selection.selectionId,
    cwd: selection.path,
    conversationId: `${id}-conversation`,
    alias: `成员 ${agentId}`,
  });
  const first = target("a", "member-a");
  const second = target("b", "member-b");
  const input = {
    id: "cross-device",
    name: "共同验收",
    members: [],
    remoteMembers: [first, second],
    assistantMemberId: second.id,
  };
  const mutate = f.manager.mutateRuntime.bind(f.manager);
  const operations = vi.spyOn(f.manager, "mutateRuntime").mockImplementation(async (...args) => {
    const { binding } = args[4] as { binding: { id: string } };
    if (binding.id === second.id) throw new RemoteError("synthetic disconnection", 409);
    return mutate(...args);
  });
  await expect(group.createPrepared(input)).rejects.toThrow("未能确认 Worker 成员");
  expect(group.list()).toEqual([]);
  expect(primary.groups.sidebar()).toEqual([]);
  expect(primary.groups.member(first.id)).toBeUndefined();
  expect(f.store.groups.workerBinding(first.id)).toMatchObject({ agentId: "a", groupId: input.id });
  expect(f.store.groups.workerBinding(second.id)).toBeUndefined();
  operations.mockImplementation(mutate);
  const renewed = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const retry = {
    ...input,
    remoteMembers: input.remoteMembers.map((member) => ({ ...member, selectionId: renewed.selectionId })),
  };
  const result = await group.createPrepared(retry);
  expect(result.group).toMatchObject({ id: input.id, mode: "assistant", assistantMemberId: second.id });
  expect(result.members.map((member) => [member.id, member.remote?.state])).toEqual([
    [first.id, "ready"],
    [second.id, "ready"],
  ]);
  expect(
    operations.mock.calls.filter((call) => (call[4] as { binding: { id: string } }).binding.id === first.id),
  ).toHaveLength(1);
  expect(await group.createPrepared(input)).toEqual(result);
  await expect(group.createPrepared({ ...input, name: "另一个请求" })).rejects.toThrow("创建身份已存在");
  expect(group.list()).toHaveLength(1);
});

it("fetches local and Worker directory attachments through the active Worker handshake without preloading original content", async () => {
  const results: string[] = [];
  const f = await setup(undefined, {
    onStart: async (request, service) => {
      const input = JSON.parse(request.execution.input);
      expect(input.localAttachments).toMatchObject([{ path: join(f.directory, "nested") }]);
      expect(input).not.toHaveProperty("pathReferences");
      const attachmentIds = (input.attachmentReferences as { id: string }[]).map(({ id }) => id);
      const native = service.groupTools.compose(request, {}, []).mcpServers.cwb_internal_group;
      if (native.transport !== "http") throw new Error("Expected HTTP");
      const rpc = async (method: string, params: unknown = {}) => {
        const response = await fetch(native.url, {
          method: "POST",
          headers: { ...native.headers, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        return (await response.json()).result;
      };
      await rpc("initialize", {});
      const forged = await rpc("tools/call", {
        name: "fetch_attachments",
        arguments: { attachmentIds: [randomUUID()] },
      });
      expect(forged.isError).toBe(true);
      const received = await rpc("tools/call", { name: "fetch_attachments", arguments: { attachmentIds } });
      if (received.isError) throw new Error(received.content[0].text);
      const files = JSON.parse(received.content[0].text) as { path: string }[];
      results.push(
        await readFile(join(files[0].path, "payload"), "utf8"),
        await readFile(join(files[1].path, "other"), "utf8"),
      );
    },
  });
  await f.service.groupTools.start();
  const { GroupService } = await import("../groups/service.js");
  const { GroupAttachmentAccessService } = await import("../groups/attachment-access.js");
  const { streamWorkspaceAttachment } = await import("../groups/attachment-files.js");
  const { WorkspaceService } = await import("../workspaces/service.js");
  const cwd = join(f.root, "local-files");
  await mkdir(join(cwd, "nested"), { recursive: true });
  await mkdir(join(f.directory, "nested"));
  const localPayload = "主端分段".repeat(50_000);
  const workerPayload = "Worker original contents";
  await writeFile(join(cwd, "nested", "payload"), localPayload);
  await writeFile(join(f.directory, "nested", "other"), workerPayload);
  const store = new RuntimeStorage(join(f.root, "attached-primary.sqlite"));
  const workspaces = new WorkspaceService(() => store.conversations());
  const attachments = new GroupAttachmentAccessService({
    store,
    knowledge: () => "",
    localWorkspace: () => undefined,
    workspace: async function* (groupId, reference) {
      const { member } = group.pathMember(groupId, reference.memberId, reference.conversationId);
      const source = await group.resolvePathReference(groupId, reference);
      yield* member.remote
        ? f.manager.groupAttachmentSource(member.remote, reference)
        : streamWorkspaceAttachment(source.path, source.kind);
    },
  });
  const group: InstanceType<typeof GroupService> = new GroupService({
    attachments,
    store,
    workspaces,
    remotes: f.manager,
    write: (operation) => operation(),
    assertWritable() {},
    fault(error) {
      throw error;
    },
    bindLocal() {},
    admit: () => false,
    create(_input, value, members) {
      for (const member of members)
        store.createConversation({
          id: member.conversationId,
          agentId: member.agentId,
          cwd: member.cwd!,
          purpose: { kind: "group-member", groupId: value.id, memberId: member.id },
        });
      store.groups.create(value, members);
    },
  });
  cleanup.push(async () => {
    await group.seal();
    await workspaces.close();
    store.close();
  });
  store.createAgent({ id: "local", engine: "codex" });
  group.create({
    id: "g",
    name: "attachment test",
    members: [{ id: "local", agentId: "local", conversationId: "local-group", cwd }],
  });
  f.service.createAgent({ id: "worker", engine: "codex" });
  configureFixtureAgent(f.service, "worker");
  const selection = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  await group.addRemote("g", {
    id: "worker",
    agentId: "worker",
    conversationId: "worker-group",
    hostId: f.hostId,
    instanceId: f.instanceId,
    selectionId: selection.selectionId,
    alias: "Worker",
  });
  const paths = await Promise.all(
    [
      ["local", "local-group"],
      ["worker", "worker-group"],
    ].map(async ([memberId, conversationId]) => {
      const scope = await group.searchPaths({ groupId: "g", memberId, conversationId, query: "nested" });
      return { memberId, conversationId, scopeId: scope.scope.scopeId, path: "nested", kind: "directory" as const };
    }),
  );
  const published = await group.publish("g", { id: "mixed", text: "", mentions: ["worker"], paths });
  expect(published.attachments).toMatchObject([
    { kind: "directory", path: "nested" },
    { kind: "directory", path: "nested" },
  ]);
  expect(results).toEqual([]);
  await vi.waitFor(
    () => {
      group.tick();
      expect(results).toEqual([localPayload, workerPayload]);
    },
    { timeout: 4000 },
  );
  expect(JSON.stringify(group.snapshot("g").messages)).not.toContain(cwd);
  expect(JSON.stringify(group.snapshot("g").deliveries)).not.toContain(cwd);
});

it("uses only a live Worker directory grant for first-message paths and verifies a lost receipt", async () => {
  const f = await setup();
  f.service.createAgent({ id: "first-paths", engine: "codex" });
  configureFixtureAgent(f.service, "first-paths");
  const directory = await f.manager.selectDirectory(f.hostId, f.instanceId, f.directory);
  const path = join(f.directory, "参考.txt");
  await writeFile(path, "test content never included in names");
  const draft = { id: randomUUID(), conversationId: randomUUID(), executionId: randomUUID() };
  expect(() =>
    f.manager.searchFirstConversationPaths(f.hostId, f.instanceId, randomUUID(), { ...draft, query: "参考" }),
  ).toThrow();
  const search = await f.manager.searchFirstConversationPaths(f.hostId, f.instanceId, directory.selectionId, {
    ...draft,
    query: "参考",
  });
  expect(search.entries).toEqual([{ path: "参考.txt", kind: "file" }]);
  expect(f.store.conversation(draft.conversationId)).toBeUndefined();

  const input = `路径引用（执行设备上的绝对路径，按 JSON 字符串表示）\n- 文件 ${JSON.stringify(path)}`;
  const fetch = globalThis.fetch;
  let writes = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (request, options) => {
    const response = await fetch(request, options);
    if (String(request).endsWith("/conversation-starts") && options?.method === "POST" && response.ok) {
      writes++;
      throw Error("simulated lost ACK");
    }
    return response;
  });
  const started = await f.manager.mutateRuntime(f.hostId, f.instanceId, draft.id, "startConversation", {
    ...draft,
    selectionId: directory.selectionId,
    agentId: "first-paths",
    input,
    pathReferences: { scopeId: search.scope.scopeId, entries: search.entries },
  });
  expect(started.operation.state).toBe("unknown");
  await f.manager.connect(f.hostId, "fixture-ssh-password");
  expect(await f.manager.runtimeConversationStartReceipt(f.hostId, f.instanceId, draft.id)).toMatchObject({
    state: "accepted",
    intent: { id: draft.id, cwd: f.directory, input },
    execution: { input },
  });
  expect(writes).toBe(1);
});
