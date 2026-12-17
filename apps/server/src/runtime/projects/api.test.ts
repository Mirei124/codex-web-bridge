import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineStartRequest, ProjectMutation } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
const token = "projects-fixture-local-token-at-least-thirty-two";
const headers = { authorization: `Bearer ${token}` };
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closes.splice(0).reverse()) await close();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-project-api-")),
    cwd = join(root, "project 'one'"),
    other = join(root, "project two");
  await mkdir(cwd);
  await mkdir(other);
  const path = join(root, "runtime.sqlite"),
    store = new RuntimeStorage(path);
  const starts: Array<{ request: EngineStartRequest; resolve(value: { output?: string; cancelled?: boolean }): void }> =
    [];
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(root, "agents"),
    adapterFactory: () => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start(request) {
        let resolve!: (value: { output?: string; cancelled?: boolean }) => void;
        const completion = new Promise<{ output?: string; cancelled?: boolean }>((ok) => {
          resolve = ok;
        });
        starts.push({ request, resolve });
        return { completion, cancel: async () => resolve({ cancelled: true }) };
      },
      async respondApproval() {},
      async respondUserInput() {},
    }),
  });
  service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(service, "a");
  const app = buildRuntimeApi({ service, token });
  closes.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const create = () => service.projects.create({ requestId: "create-p", id: "p", name: "Project", cwd, group: "Work" });
  return { root, cwd, other, path, store, service, app, starts, create };
}
describe("device-local projects", () => {
  it("persists historical receipts and returns them without revalidating a removed directory", async () => {
    const f = await setup();
    const original = await f.create();
    const updated = await f.service.projects.update("p", {
      requestId: "rename",
      expectedRevision: 1,
      name: "Renamed",
      group: null,
    });
    expect(updated.project).toMatchObject({ revision: 2, name: "Renamed" });
    expect(updated.project.group).toBeUndefined();
    await rm(f.cwd, { recursive: true });
    expect(await f.create()).toEqual(original);
    expect(
      await f.service.projects.update("p", { requestId: "rename", expectedRevision: 1, name: "Renamed", group: null }),
    ).toEqual(updated);
    expect(f.service.projects.read("p").revision).toBe(2);
    await expect(
      f.service.projects.create({ requestId: "create-p", id: "p", name: "Different", cwd: f.cwd }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      f.service.projects.update("p", { requestId: "rename", expectedRevision: 1, name: "Different" }),
    ).rejects.toMatchObject({ statusCode: 409 });
    const reader = new RuntimeStorage(f.path);
    try {
      expect(reader.projects.receipt("create-p")).toEqual(original);
      expect(reader.projects.get("p")).toEqual(updated.project);
    } finally {
      reader.close();
    }
    expect(f.service.health().healthy).toBe(true);
  });
  it("rejects invalid inputs and stale revisions without adding events or faulting the runtime", async () => {
    const f = await setup();
    await f.create();
    const cursor = f.store.latestSequence();
    const result = await f.app.inject({
      method: "POST",
      url: "/projects/p",
      headers,
      payload: { requestId: "bad", expectedRevision: 1, deviceId: "remote", name: "Wrong" },
    });
    expect(result.statusCode).toBe(400);
    await expect(
      f.service.projects.update("p", { requestId: "stale", expectedRevision: 9, archived: true }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(f.service.projects.update("p", { requestId: "empty", expectedRevision: 1 })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      f.service.projects.create({ requestId: "invalid", id: "bad", name: "Bad", cwd: join(f.root, "missing") }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect((await f.app.inject({ url: "/projects" })).statusCode).toBe(401);
    expect((await f.app.inject({ url: "/projects/operations/missing", headers })).statusCode).toBe(404);
    expect(f.store.latestSequence()).toBe(cursor);
    expect(f.service.health().healthy).toBe(true);
  });
  it("commits one of two concurrent directory updates and keeps one event for a duplicate request", async () => {
    const f = await setup();
    await f.create();
    const cursor = f.store.latestSequence();
    const input = { requestId: "move", expectedRevision: 1, cwd: f.other };
    const [first, duplicate] = await Promise.all([
      f.service.projects.update("p", input),
      f.service.projects.update("p", input),
    ]);
    expect(first).toEqual(duplicate);
    expect(f.store.eventsAfter(cursor)).toHaveLength(1);
    const results = await Promise.allSettled([
      f.service.projects.update("p", { requestId: "next-a", expectedRevision: 2, cwd: f.cwd }),
      f.service.projects.update("p", { requestId: "next-b", expectedRevision: 2, cwd: f.other }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({
      statusCode: 409,
    });
    expect(f.store.projects.get("p")?.revision).toBe(3);
  });
  it("uses current project defaults only for new conversations and permits an explicit independent cwd", async () => {
    const f = await setup();
    await f.create();
    const create = async (id: string, cwd?: string) =>
      f.app.inject({
        method: "POST",
        url: "/conversations",
        headers,
        payload: { id, agentId: "a", projectId: "p", ...(cwd ? { cwd } : {}) },
      });
    expect((await create("old")).json()).toMatchObject({ cwd: f.cwd, projectId: "p", agentId: "a" });
    f.store.bindNativeThread("old", "native-preserved");
    await f.service.projects.update("p", { requestId: "move-default", expectedRevision: 1, cwd: f.other });
    expect((await create("new")).json()).toMatchObject({ cwd: f.other, projectId: "p" });
    expect((await create("explicit", f.cwd)).json()).toMatchObject({ cwd: f.cwd, projectId: "p" });
    expect(f.store.conversations().find((x) => x.id === "old")?.cwd).toBe(f.cwd);
    expect(() => f.service.changeDirectory("old", f.other)).toThrow("会话工作目录已固定");
    expect(f.store.conversations().find((x) => x.id === "old")).toMatchObject({
      id: "old",
      cwd: f.cwd,
      agentId: "a",
      projectId: "p",
    });
    expect(f.store.nativeThreadId("old")).toBe("native-preserved");
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: "/conversations",
          headers,
          payload: { id: "plain", agentId: "a", cwd: f.cwd },
        })
      ).statusCode,
    ).toBe(201);
    expect(f.store.agents()).toHaveLength(1);
  });
  it("rejects a project revision change during asynchronous conversation-directory validation", async () => {
    const f = await setup();
    await f.create();
    const original = f.service.projects.read.bind(f.service.projects);
    let first = true;
    let mutation: Promise<ProjectMutation> | undefined;
    vi.spyOn(f.service.projects, "read").mockImplementation((id) => {
      const value = original(id);
      if (first) {
        first = false;
        queueMicrotask(() => {
          mutation = f.service.projects.update("p", {
            requestId: "validation-race",
            expectedRevision: 1,
            name: "Changed while validating",
          });
        });
      }
      return value;
    });
    const response = await f.app.inject({
      method: "POST",
      url: "/conversations",
      headers,
      payload: { id: "race", agentId: "a", projectId: "p" },
    });
    await mutation;
    expect(response.statusCode).toBe(409);
    expect(f.store.conversations()).toEqual([]);
  });
  it("archives and restores organization while active execution, queued cron and existing conversations keep running", async () => {
    const f = await setup();
    await f.create();
    f.service.createConversation({ id: "c", agentId: "a", cwd: f.cwd, projectId: "p" });
    f.service.submit({ id: "running", conversationId: "c", input: "hold" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(1));
    f.service.cron.create({
      id: "plan",
      name: "Scheduled",
      expression: "0 0 1 1 *",
      action: { type: "agent.message", payload: { conversationId: "c", input: "scheduled" } },
    });
    f.service.cron.start();
    const run = f.service.cron.runNow("plan", "manual");
    const beforePlan = f.store.cronPlans()[0];
    await f.service.projects.update("p", { requestId: "archive", expectedRevision: 1, archived: true });
    expect(f.store.execution("running")?.status).toBe("running");
    expect(f.store.execution(run.executionId)?.status).toBe("queued");
    expect(f.store.cronPlans()[0]).toEqual(beforePlan);
    f.starts[0]!.resolve({ output: "done" });
    await vi.waitFor(() => expect(f.starts).toHaveLength(2));
    expect(f.starts[1]!.request.conversation).toMatchObject({ id: "c", projectId: "p", cwd: f.cwd });
    await f.service.projects.update("p", { requestId: "restore", expectedRevision: 2, archived: false });
    expect(f.service.projects.read("p").archived).toBe(false);
  });
  it("exposes projects and receipts through authenticated HTTP with exact request identity", async () => {
    const f = await setup();
    const result = await f.app.inject({
      method: "POST",
      url: "/projects",
      headers,
      payload: { id: "p", requestId: "create-p", name: " Project ", cwd: f.cwd },
    });
    expect(result.statusCode).toBe(201);
    const receipt = result.json<ProjectMutation>();
    expect(receipt.project).toMatchObject({ name: "Project", revision: 1 });
    expect((await f.app.inject({ url: "/projects/operations/create-p", headers })).json()).toEqual(receipt);
    expect((await f.app.inject({ url: "/snapshot", headers })).json().projects).toEqual([receipt.project]);
    expect((await f.app.inject({ url: "/projects/p", headers })).json()).toEqual(receipt.project);
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: "/conversations",
          headers,
          payload: { id: "bad", agentId: "a", projectId: "absent" },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: "/conversations",
          headers,
          payload: { id: "bad", agentId: "a", projectId: "p", purpose: { kind: "group-member" } },
        })
      ).statusCode,
    ).toBe(400);
    expect(() =>
      f.service.createConversation({
        id: "purpose",
        agentId: "a",
        projectId: "p",
        cwd: f.cwd,
        purpose: { kind: "group-worker", groupId: "g", memberId: "m" },
      }),
    ).toThrow("群会话");
  });
});

it("moves only ordinary conversation membership through HTTP and keeps the running conversation and queued plan intact", async () => {
  const f = await setup();
  await f.create();
  f.service.createConversation({ id: "moving", agentId: "a", cwd: f.other, title: "Original" });
  f.store.bindNativeThread("moving", "same-native-thread");
  f.service.submit({ id: "running-move", conversationId: "moving", input: "hold" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  f.service.cron.create({
    id: "move-plan",
    name: "Existing plan",
    expression: "0 0 1 1 *",
    action: { type: "agent.message", payload: { conversationId: "moving", input: "scheduled" } },
  });
  f.service.cron.start();
  const run = f.service.cron.runNow("move-plan", "manual");
  const plan = f.store.cronPlans()[0];
  const submitted = f.store.execution("running-move");
  const move = (payload: object, id = "moving") =>
    f.app.inject({
      method: "POST",
      url: `/conversations/${id}/project`,
      headers,
      payload,
    });
  expect((await move({ expectedRevision: 0, projectId: null, cwd: f.cwd })).statusCode).toBe(400);
  expect((await move({ expectedRevision: 0, projectId: "unknown" })).statusCode).toBe(404);
  const joined = await move({ expectedRevision: 0, projectId: "p" });
  expect(joined.statusCode).toBe(200);
  expect(joined.json()).toMatchObject({
    id: "moving",
    agentId: "a",
    cwd: f.other,
    projectId: "p",
    projectRevision: 1,
    title: "Original",
  });
  expect((await move({ expectedRevision: 0, projectId: null })).statusCode).toBe(409);
  expect(f.store.execution("running-move")).toEqual(submitted);
  expect(f.store.execution(run.executionId)?.status).toBe("queued");
  expect(f.store.nativeThreadId("moving")).toBe("same-native-thread");
  expect(f.store.cronPlans()[0]).toEqual(plan);
  f.starts[0]!.resolve({ output: "done" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(2));
  expect(f.starts[1]?.request.conversation).toMatchObject({ id: "moving", cwd: f.other, projectId: "p" });
  await f.service.projects.update("p", { requestId: "archive-moved", expectedRevision: 1, archived: true });
  const left = await move({ expectedRevision: 1, projectId: null });
  expect(left.json()).toMatchObject({ id: "moving", cwd: f.other, projectRevision: 2 });
  expect(left.json()).not.toHaveProperty("projectId");
  expect((await move({ expectedRevision: 2, projectId: "p" })).statusCode).toBe(409);
  f.service.groups.create({
    id: "g",
    name: "Group",
    members: [{ id: "m", agentId: "a", cwd: f.cwd, conversationId: "group-only" }],
  });
  expect((await move({ expectedRevision: 0, projectId: null }, "group-only")).statusCode).toBe(409);
});

it("saves and clears device-local default Agents without rewriting historical receipts or conversations", async () => {
  const f = await setup();
  const post = (url: string, payload: object) => f.app.inject({ method: "POST", url, headers, payload });
  const create = {
    requestId: "default-create",
    id: "default-project",
    name: "Scoped",
    cwd: f.cwd,
    defaultAgentId: "a",
  };
  const result = await post("/projects", create);
  expect(result.statusCode).toBe(201);
  expect(result.json<ProjectMutation>().project.defaultAgentId).toBe("a");
  f.service.createAgent({ id: "b", engine: "codex" });
  f.service.createConversation({ id: "earlier", agentId: "a", cwd: f.cwd, projectId: create.id });
  const patch = { requestId: "default-edit", expectedRevision: 1, defaultAgentId: "b" };
  expect((await post("/projects/default-project", patch)).json<ProjectMutation>().project.defaultAgentId).toBe("b");
  expect(f.store.conversations().find(({ id }) => id === "earlier")?.agentId).toBe("a");
  expect(
    (
      await post("/projects/default-project", {
        ...patch,
        requestId: "foreign",
        expectedRevision: 2,
        defaultAgentId: "other-device",
      })
    ).statusCode,
  ).toBe(409);
  const cleared = await post("/projects/default-project", {
    ...patch,
    requestId: "clear",
    expectedRevision: 2,
    defaultAgentId: null,
  });
  expect(cleared.statusCode).toBe(200);
  expect(cleared.json<ProjectMutation>().project).not.toHaveProperty("defaultAgentId");
  expect((await post("/projects", create)).json()).toEqual(result.json());
  expect((await post("/projects", { ...create, defaultAgentId: "b" })).statusCode).toBe(409);
});
