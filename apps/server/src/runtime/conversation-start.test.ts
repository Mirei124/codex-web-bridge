import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ExecutionPreferencesConflict, RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "./service.js";
import { buildRuntimeApi } from "./api.js";
import { configureFixtureAgent } from "./engine-configuration/test-fixture.js";
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closes.splice(0).reverse()) await close();
});
async function setup(options: { claude?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "cwb-first-message-")),
    path = join(root, "runtime.sqlite"),
    store = new RuntimeStorage(path),
    starts = vi.fn();
  const service = new RuntimeService({
    store,
    // Enables capability registration only; this test never starts a Claude turn.
    ...(options.claude ? { claudeExecutable: process.execPath } : {}),
    // This fixture verifies atomic storage/queueing, not a native auxiliary model.
    titleFactory: () => ({ completion: Promise.resolve({ cancelled: true }), cancel: async () => {} }),
    agentDataDirectory: join(root, "agents"),
    adapterFactory: () => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      respondApproval: async () => {},
      respondUserInput: async () => {},
      start(request) {
        starts(request);
        return { completion: Promise.resolve({ output: "First reply" }), cancel: async () => {} };
      },
    }),
  });
  service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(service, "a");
  const defaults = service.workbenchPreferences();
  service.saveWorkbenchPreferences({
    expectedRevision: 0,
    defaultAgentId: "a",
    defaultCwd: defaults.defaultCwd,
    onboardingHandled: true,
  });
  const app = buildRuntimeApi({ service, token: "conversation-start-private-token-32-chars" }),
    headers = { authorization: "Bearer conversation-start-private-token-32-chars" };
  closes.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, path, store, service, app, headers, starts };
}
const input = {
  id: "start-1",
  conversationId: "conversation-1",
  executionId: "execution-1",
  preferencesRevision: 1,
  input: "中文 首条消息",
};
it("omits frozen prompts from ordinary HTTP and event projections while allowing explicit trace material", async () => {
  const f = await setup();
  const marker = "SYNTHETIC_R24_FROZEN_PROMPT";
  const original = f.service.saveAgentDocument("a", "prompt", f.service.agentDocuments("a").prompt.hash, marker);
  const events: unknown[] = [];
  f.service.subscribe((event) => events.push(event));
  await f.service.projects.create({ requestId: "project-intent", id: "project", name: "Project", cwd: f.root });
  const create = await f.app.inject({
    method: "POST",
    url: "/conversations",
    headers: f.headers,
    payload: { id: "project-chat", agentId: "a", projectId: "project" },
  });
  expect(create.statusCode).toBe(201);
  const first = await f.app.inject({ method: "POST", url: "/conversation-starts", headers: f.headers, payload: input });
  expect(first.statusCode).toBe(200);
  await vi.waitFor(() => expect(f.store.execution(input.executionId)?.status).toBe("completed"));
  const rename = await f.app.inject({
    method: "POST",
    url: "/conversations/project-chat/title",
    headers: f.headers,
    payload: { expectedRevision: 0, title: "Changed" },
  });
  const move = await f.app.inject({
    method: "POST",
    url: "/conversations/project-chat/project",
    headers: f.headers,
    payload: { expectedRevision: 0, projectId: null },
  });
  expect(rename.statusCode).toBe(200);
  expect(move.statusCode).toBe(200);
  const snapshot = await f.app.inject({ url: "/snapshot", headers: f.headers });
  const receipt = await f.app.inject({ url: "/conversation-starts/start-1", headers: f.headers });
  const history = await f.app.inject({ url: "/events?after=0&limit=100", headers: f.headers });
  for (const response of [snapshot, receipt, history]) expect(response.statusCode).toBe(200);
  for (const payload of [
    create.json(),
    first.json(),
    rename.json(),
    move.json(),
    snapshot.json(),
    receipt.json(),
    history.json(),
    events,
  ]) {
    expect(JSON.stringify(payload)).not.toContain(marker);
    expect(JSON.stringify(payload)).not.toContain('"promptSnapshot"');
  }
  expect(f.store.conversation(input.conversationId)?.promptSnapshot).toMatchObject({
    text: marker,
    hash: original.hash,
  });
  expect(f.starts.mock.calls[0]![0].conversation.promptSnapshot.text).toBe(marker);

  const traces = "/conversations/conversation-1/traces?executionId=execution-1";
  const detailed = traces + "&contextAttempt=1";
  expect((await f.app.inject({ url: "/snapshot" })).statusCode).toBe(401);
  expect((await f.app.inject({ url: detailed })).statusCode).toBe(401);
  expect((await f.app.inject({ url: traces, headers: f.headers })).body).not.toContain(marker);
  const context = await f.app.inject({ url: detailed, headers: f.headers });
  expect(context.statusCode).toBe(200);
  expect(context.json().context).toMatchObject({ applicationPrompt: true, prompt: { text: marker } });
});
it("atomically starts with Server defaults and receipt never reinterprets or replays the original intent", async () => {
  const f = await setup(),
    events: number[] = [];
  f.service.subscribe((event) => events.push(event.sequence));
  const response = await f.app.inject({
    method: "POST",
    url: "/conversation-starts",
    headers: f.headers,
    payload: input,
  });
  expect(response.statusCode).toBe(200);
  const receipt = response.json();
  expect(receipt).toMatchObject({
    state: "accepted",
    execution: { humanMessage: true },
    intent: input,
    resolved: { agentId: "a", cwd: join(f.root, "workspace"), title: "中文 首条消息" },
  });
  await vi.waitFor(() => expect(f.store.execution(input.executionId)?.status).toBe("completed"));
  expect(f.starts).toHaveBeenCalledTimes(1);
  expect(events).toEqual([...events].sort((a, b) => a - b));
  f.service.saveWorkbenchPreferences({
    expectedRevision: 1,
    defaultAgentId: null,
    defaultCwd: f.root,
    onboardingHandled: true,
  });
  expect(
    (
      await f.app.inject({
        method: "POST",
        url: "/conversation-starts",
        headers: f.headers,
        payload: { ...input, input: "changed" },
      })
    ).statusCode,
  ).toBe(409);
  const sequence = f.store.eventsAfter(0, 1000).at(-1)?.sequence;
  for (let i = 0; i < 3; i++)
    expect((await f.app.inject({ url: "/conversation-starts/start-1", headers: f.headers })).json()).toMatchObject({
      intent: input,
      resolved: { agentId: "a", cwd: join(f.root, "workspace") },
    });
  expect(f.store.eventsAfter(0, 1000).at(-1)?.sequence).toBe(sequence);
  expect(f.starts).toHaveBeenCalledTimes(1);
  expect(f.service.conversationStartReceipt("missing")).toEqual({ state: "not_found" });
});
it("freezes the saved Markdown at first send and keeps it for subsequent turns in that conversation", async () => {
  const f = await setup();
  const originalText = "# Original\n\n- First instruction\n";
  const updatedText = "# Revised\n\n- New instruction\n";
  const original = f.service.saveAgentDocument("a", "prompt", f.service.agentDocuments("a").prompt.hash, originalText);
  const start = (payload: typeof input) =>
    f.app.inject({ method: "POST", url: "/conversation-starts", headers: f.headers, payload });
  expect((await start(input)).statusCode).toBe(200);
  await vi.waitFor(() => expect(f.store.execution(input.executionId)?.status).toBe("completed"));

  f.service.saveAgentDocument("a", "prompt", original.hash, updatedText);
  f.service.submit({ id: "follow-up", conversationId: input.conversationId, input: "Follow up" });
  await vi.waitFor(() => expect(f.store.execution("follow-up")?.status).toBe("completed"));

  const next = { ...input, id: "start-2", conversationId: "conversation-2", executionId: "execution-2" };
  expect((await start(next)).statusCode).toBe(200);
  await vi.waitFor(() => expect(f.store.execution(next.executionId)?.status).toBe("completed"));
  expect(f.starts.mock.calls.map(([request]) => request.conversation.promptSnapshot.text)).toEqual([
    originalText,
    originalText,
    updatedText,
  ]);
});
it("rolls back receipt, conversation and queue together before any core scheduling on insert failure", async () => {
  const f = await setup();
  vi.spyOn(f.store, "createExecution").mockImplementationOnce(() => {
    throw Error("database failure");
  });
  await expect(f.service.startConversation(input)).rejects.toThrow("database failure");
  expect(f.store.conversationStart(input.id)).toBeUndefined();
  expect(f.store.conversations()).toHaveLength(0);
  expect(f.store.executions()).toHaveLength(0);
  expect(f.starts).not.toHaveBeenCalled();
});
it("project default directory wins over global; stale defaults and strict unknown/body/query fields reject before creating", async () => {
  const f = await setup(),
    projectDirectory = join(f.root, "project");
  await mkdir(projectDirectory);
  await f.service.projects.create({
    requestId: "project-request",
    id: "project",
    name: "Project",
    cwd: projectDirectory,
  });
  const result = await f.service.startConversation({ ...input, projectId: "project" });
  expect(result.state === "accepted" && result.resolved.cwd).toBe(projectDirectory);
  for (const payload of [
    { ...input, id: "other", conversationId: "other-c", executionId: "other-e", preferencesRevision: 0 },
    { ...input, id: "other", conversationId: "other-c", executionId: "other-e", unexpected: true },
  ])
    expect(
      (await f.app.inject({ method: "POST", url: "/conversation-starts", headers: f.headers, payload })).statusCode,
    ).toBe(payload.preferencesRevision === 0 ? 409 : 400);
  expect((await f.app.inject({ url: "/conversation-starts/start-1?extra=x", headers: f.headers })).statusCode).toBe(
    400,
  );
  expect(
    (await f.app.inject({ url: "/conversation-starts/start-1", headers: f.headers, payload: { extra: true } }))
      .statusCode,
  ).toBe(400);
  expect(f.store.conversations()).toHaveLength(1);
});
it("manual title CAS survives a refused directory change and rejects group conversation ownership", async () => {
  const f = await setup();
  await f.service.startConversation(input);
  await vi.waitFor(() => expect(f.store.execution(input.executionId)?.status).toBe("completed"));
  const renamed = f.service.renameConversation({
    conversationId: input.conversationId,
    expectedRevision: 0,
    title: "手动名称",
  });
  expect(renamed).toMatchObject({ title: "手动名称", titleRevision: 1, titleSource: "manual" });
  expect(() =>
    f.service.renameConversation({ conversationId: input.conversationId, expectedRevision: 0, title: "old" }),
  ).toThrow(/已改变/);
  expect(() => f.service.changeDirectory(input.conversationId, f.root)).toThrow("会话工作目录已固定");
  expect(f.store.conversations()[0]).toMatchObject({
    title: "手动名称",
    titleRevision: 1,
    titleSource: "manual",
  });
  vi.spyOn(f.store.groups, "conversation").mockReturnValue({ id: "member" } as never);
  expect(() =>
    f.service.renameConversation({ conversationId: input.conversationId, expectedRevision: 1, title: "forbidden" }),
  ).toThrow(/群专用/);
  expect(
    (
      await f.app.inject({
        method: "POST",
        url: `/conversations/${input.conversationId}/title`,
        headers: f.headers,
        payload: { expectedRevision: 1, title: "name", unexpected: true },
      })
    ).statusCode,
  ).toBe(400);
});

it("initial preferences share the first-message transaction and original proof remains historical after menu changes", async () => {
  const f = await setup();
  const first = {
    ...input,
    initialExecutionPreferences: { model: "custom/initial", reasoningEffort: "engine-default" },
  };
  const accepted = await f.service.startConversation(first);
  expect(accepted.state === "accepted" && accepted.resolved.executionPreferences).toEqual({
    revision: 0,
    ...first.initialExecutionPreferences,
  });
  expect(f.service.executionPreferences.read(input.conversationId)).toEqual({
    revision: 0,
    ...first.initialExecutionPreferences,
  });
  const saved = f.service.executionPreferences.save({
    id: "options-1",
    conversationId: input.conversationId,
    expectedRevision: 0,
    model: "custom/latest",
    reasoningEffort: "high",
  });
  expect(saved.applied.revision).toBe(1);
  const receipt = f.service.conversationStartReceipt(first.id);
  expect(receipt.state === "accepted" && receipt.intent).toEqual(first);
  expect(receipt.state === "accepted" && receipt.resolved.executionPreferences).toEqual({
    revision: 0,
    ...first.initialExecutionPreferences,
  });
  expect(receipt.state === "accepted" && receipt.conversation.executionPreferences).toEqual(saved.applied);
  await expect(f.service.startConversation(first)).rejects.toMatchObject({ statusCode: 409 });
  expect(f.service.executionPreferences.receipt("missing")).toEqual({ state: "not_found" });
  await vi.waitFor(() => expect(f.store.execution(input.executionId)?.status).toBe("completed"));
  f.service.renameConversation({
    conversationId: input.conversationId,
    expectedRevision: 0,
    title: "Preserve options",
  });
  expect(() => f.service.changeDirectory(input.conversationId, f.root)).toThrow("会话工作目录已固定");
  expect(f.store.conversations()[0].executionPreferences).toEqual(saved.applied);
});
it("rolls initial preferences back with failed first-message commit", async () => {
  const f = await setup();
  vi.spyOn(f.store, "createExecution").mockImplementationOnce(() => {
    throw Error("initial write failed");
  });
  await expect(
    f.service.startConversation({ ...input, initialExecutionPreferences: { model: "custom", reasoningEffort: "low" } }),
  ).rejects.toThrow("initial write failed");
  expect(f.store.conversations()).toEqual([]);
  expect(f.store.conversationStart(input.id)).toBeUndefined();
  expect(f.starts).not.toHaveBeenCalled();
});
it("preference conflicts, bad fields and group ownership rejection do not poison subsequent saves", async () => {
  const f = await setup();
  await f.service.startConversation(input);
  const save = {
    id: "preferences",
    conversationId: input.conversationId,
    expectedRevision: 0,
    model: null,
    reasoningEffort: "low",
  };
  f.service.executionPreferences.save(save);
  expect(() => f.service.executionPreferences.save({ ...save, id: "stale" })).toThrow(/已改变/);
  expect(() => f.service.executionPreferences.save({ ...save, engine: "claude" } as never)).toThrow(/不支持/);
  vi.spyOn(f.store.executionPreferences, "apply").mockImplementationOnce(() => {
    throw new ExecutionPreferencesConflict("CAS changed");
  });
  expect(() => f.service.executionPreferences.save({ ...save, id: "raced", expectedRevision: 1 })).toThrow(
    "CAS changed",
  );
  expect(f.service.health().healthy).toBe(true);
  const next = f.service.executionPreferences.save({ ...save, id: "next", expectedRevision: 1, model: "custom/model" });
  expect(next.applied.revision).toBe(2);
  expect(f.service.executionPreferences.save(save).applied.revision).toBe(1);
  const group = vi.spyOn(f.store.groups, "conversation").mockReturnValue({ id: "member" } as never);
  expect(() => f.service.executionPreferences.save({ ...save, id: "group", expectedRevision: 2 })).toThrow(/群专用/);
  group.mockRestore();
  expect(f.service.health().healthy).toBe(true);
  expect(
    f.service.executionPreferences.save({ ...save, id: "after-group", expectedRevision: 2 }).applied.revision,
  ).toBe(3);
});

it("real HTTP rejects unknown nested initial/settings fields and never accepts execution option overrides", async () => {
  const f = await setup({ claude: true }),
    origin = await f.app.listen({ host: "127.0.0.1", port: 0 });
  const post = (path: string, payload: unknown) =>
    fetch(origin + path, {
      method: "POST",
      headers: { ...f.headers, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  const initial = { ...input, initialExecutionPreferences: { model: null, reasoningEffort: null } };
  const bad = await post("/conversation-starts", {
    ...initial,
    initialExecutionPreferences: { ...initial.initialExecutionPreferences, credentials: "forbidden" },
  });
  expect(bad.status).toBe(400);
  expect(f.store.conversations()).toEqual([]);
  expect((await post("/conversation-starts", initial)).status).toBe(200);
  const save = {
    id: "http-preferences",
    conversationId: input.conversationId,
    expectedRevision: 0,
    model: "custom/explicit",
    reasoningEffort: "engine-default",
  };
  for (const patch of [
    { agentId: "other" },
    { credentials: "forbidden" },
    { model: { name: "nested" } },
    { expectedRevision: "0" },
  ])
    expect((await post("/conversation-execution-preferences", { ...save, ...patch })).status).toBe(400);
  const accepted = await post("/conversation-execution-preferences", save);
  expect(accepted.status).toBe(200);
  const original = await accepted.json();
  expect(
    (
      await post("/conversation-execution-preferences", {
        ...save,
        id: "latest",
        expectedRevision: 1,
        model: "changed",
      })
    ).status,
  ).toBe(200);
  const historical = await fetch(origin + "/conversation-execution-preferences/" + save.id, { headers: f.headers });
  expect(await historical.json()).toEqual(original);
  expect(
    (
      await post("/executions", {
        id: "must-not-run",
        conversationId: input.conversationId,
        input: "text",
        model: "bypass",
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await post("/executions", {
        id: "must-not-run",
        conversationId: input.conversationId,
        input: "text",
        reasoningEffort: "high",
      })
    ).status,
  ).toBe(400);
  expect(f.store.execution("must-not-run")).toBeUndefined();
  f.service.createAgent({ id: "claude", engine: "claude" });
  f.service.createConversation({ id: "claude-c", agentId: "claude", cwd: f.root });
  expect(
    (
      await post("/conversation-execution-preferences", {
        ...save,
        id: "claude-unsupported",
        conversationId: "claude-c",
        reasoningEffort: "high",
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await post("/conversation-execution-preferences", {
        ...save,
        id: "claude-model",
        conversationId: "claude-c",
        model: "claude-custom-explicit",
        reasoningEffort: null,
      })
    ).status,
  ).toBe(200);

  expect(f.service.health().healthy).toBe(true);
});

it("archives and restores without losing accepted receipts, existing conversation rights or a new default", async () => {
  const f = await setup();
  const request = (url: string, payload: object) => f.app.inject({ method: "POST", url, headers: f.headers, payload });
  expect((await request("/conversation-starts", input)).statusCode).toBe(200);
  await vi.waitFor(() => expect(f.store.execution(input.executionId)?.status).toBe("completed"));
  const preferenceRevision = f.service.workbenchPreferences().revision;
  f.service.setAgentPaused("a", true);
  expect((await request("/agents/a/archive", { archived: true })).json()).toMatchObject({
    archived: true,
    manuallyPaused: true,
  });
  expect(f.service.workbenchPreferences()).toMatchObject({ revision: preferenceRevision + 1, defaultAgentId: null });
  const blocked = await request("/conversation-starts", {
    ...input,
    id: "archived",
    conversationId: "blocked-c",
    executionId: "blocked-e",
    agentId: "a",
    preferencesRevision: undefined,
    cwd: f.root,
  });
  expect(blocked.statusCode).toBe(409);
  expect(blocked.body).toContain("已归档");
  expect(f.service.conversationStartReceipt(input.id)).toMatchObject({ state: "accepted" });
  expect(f.service.conversationStartReceipt("archived")).toMatchObject({ state: "not_found" });
  f.service.setAgentPaused("a", false);
  f.service.submit({ id: "existing-send", conversationId: input.conversationId, input: "existing" });
  await vi.waitFor(() => expect(f.store.execution("existing-send")?.status).toBe("completed"));
  f.service.cron.create({
    id: "existing-cron",
    name: "Existing conversation statement",
    expression: "0 9 * * *",
    action: { type: "agent.message", payload: { conversationId: input.conversationId, input: "cron" } },
  });
  f.service.cron.start();
  const scheduled = f.service.cron.runNow("existing-cron", "archived-manual");
  await vi.waitFor(() => expect(f.store.execution(scheduled.executionId)?.status).toBe("completed"));
  const reopened = new RuntimeStorage(f.path);
  try {
    expect(reopened.agents()[0]).toMatchObject({ archived: true, manuallyPaused: false });
    expect(reopened.workbenchPreferences()?.defaultAgentId).toBeNull();
  } finally {
    reopened.close();
  }

  f.service.createAgent({ id: "b", engine: "codex" });
  const current = f.service.workbenchPreferences();
  expect(() =>
    f.service.saveWorkbenchPreferences({
      expectedRevision: current.revision,
      defaultAgentId: "a",
      defaultCwd: current.defaultCwd,
      onboardingHandled: true,
    }),
  ).toThrow();
  f.service.saveWorkbenchPreferences({
    expectedRevision: current.revision,
    defaultAgentId: "b",
    defaultCwd: current.defaultCwd,
    onboardingHandled: true,
  });
  expect((await request("/agents/a/archive", { archived: false })).json()).toMatchObject({ archived: false });
  expect(f.service.workbenchPreferences().defaultAgentId).toBe("b");
});

it("searches a draft directory without creating a conversation and sends only verified references", async () => {
  const f = await setup();
  const directory = join(f.root, "workspace");
  await mkdir(join(directory, "docs"), { recursive: true });
  await symlink(f.root, join(directory, "outside"));
  const { preferencesRevision: _, input: __, ...draft } = input;
  const search = await f.app.inject({
    method: "GET",
    url: "/conversation-start-paths",
    query: { ...draft, cwd: directory, query: "docs" },
    headers: f.headers,
  });
  expect(search.statusCode).toBe(200);
  expect(f.store.conversations()).toEqual([]);
  const { scope, entries } = search.json();
  expect(entries).toEqual([{ kind: "directory", path: "docs" }]);
  const message = `路径引用（执行设备上的绝对路径，按 JSON 字符串表示）\n- 目录 ${JSON.stringify(join(directory, "docs"))}`;
  const payload = {
    ...draft,
    agentId: "a",
    cwd: directory,
    input: message,
    pathReferences: { scopeId: scope.scopeId, entries },
  };
  const start = (body: unknown) =>
    f.app.inject({ method: "POST", url: "/conversation-starts", payload: body as object, headers: f.headers });
  expect((await start({ ...payload, id: "another-draft" })).statusCode).toBe(409);
  expect(f.store.conversations()).toEqual([]);
  expect(
    (
      await start({
        ...payload,
        pathReferences: { scopeId: scope.scopeId, entries: [{ kind: "directory", path: "../other" }] },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await start({
        ...payload,
        pathReferences: { scopeId: scope.scopeId, entries: [{ kind: "directory", path: "outside" }] },
      })
    ).statusCode,
  ).toBe(403);
  expect((await start({ ...payload, cwd: f.root })).statusCode).toBe(409);
  expect((await start({ ...payload, input: "not the selected directory" })).statusCode).toBe(400);
  expect(f.store.conversations()).toEqual([]);
  const sent = await start(payload);
  expect(sent.statusCode).toBe(200);
  expect(sent.json()).toMatchObject({
    state: "accepted",
    conversation: { cwd: directory },
    execution: { input: message },
  });
});
