import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EngineOutcomeUnknown, type EngineStartRequest } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
import { buildRuntimeApi } from "../api.js";
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});
const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
async function setup(coordinator = true) {
  const dir = await mkdtemp(join(tmpdir(), "cwb-group-tests-")),
    store = new RuntimeStorage(join(dir, "runtime.sqlite"));
  const starts: {
    request: EngineStartRequest;
    resolve: (v: { output?: string; cancelled?: boolean }) => void;
    reject: (e: unknown) => void;
  }[] = [];
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(dir, "agents"),
    groupCoordinator: coordinator,
    adapterFactory: () => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      start(request) {
        let resolve!: (v: { output?: string; cancelled?: boolean }) => void, reject!: (e: unknown) => void;
        const completion = new Promise<{ output?: string; cancelled?: boolean }>((ok, fail) => {
          resolve = ok;
          reject = fail;
        });
        starts.push({ request, resolve, reject });
        return {
          completion,
          async cancel() {
            resolve({ cancelled: true });
          },
        };
      },
      async respondApproval() {},
      async respondUserInput() {},
    }),
  });
  service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(service, "a");
  service.createConversation({ id: "private", agentId: "a", cwd: dir });
  const token = "group-test-token-at-least-thirty-two-characters",
    app = buildRuntimeApi({ service, token });
  const post = (url: string, payload: object) =>
    app.inject({ method: "POST", url, headers: { authorization: `Bearer ${token}` }, payload });
  cleanup.push(async () => {
    for (const start of starts) start.resolve({});
    await flush();
    try {
      await service.stopOwnedExecutions();
    } catch (e) {
      if (service.health().healthy) throw e;
    }
    await app.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const create = async () =>
    post("/groups", {
      id: "g",
      name: "群",
      members: [{ id: "m", agentId: "a", conversationId: "group-conv", cwd: dir }],
    });
  const message = (id: string, mentions = ["m"]) => post("/groups/g/messages", { id, text: `text-${id}`, mentions });
  return { service, store, starts, app, post, create, message, dir };
}
describe("local persistent group coordination", () => {
  it("creates dedicated conversations idempotently and refuses private bypass or foreign members", async () => {
    const f = await setup();
    expect((await f.create()).statusCode).toBe(201);
    expect((await f.create()).statusCode).toBe(201);
    expect(f.store.conversations()).toHaveLength(2);
    expect(() => f.service.submit({ id: "bypass", conversationId: "group-conv", input: "wrong" })).toThrow("群专用");
    expect((await f.message("bad", ["foreign"])).statusCode).toBe(400);
    expect(
      (await f.post("/groups/g/messages", { id: "forged", text: "bad", mentions: [], author: "member" })).statusCode,
    ).toBe(400);
    expect(
      (
        await f.post("/groups", {
          id: "other",
          name: "other",
          members: [{ id: "n", agentId: "a", conversationId: "private", cwd: f.dir }],
        })
      ).statusCode,
    ).toBe(409);
    expect(f.store.groups.groups()).toHaveLength(1);
  });
  it("delivers unread messages in order, filters own replies, and never skips concurrent later messages", async () => {
    const f = await setup();
    await f.create();
    await f.message("background", []);
    await f.message("first");
    f.service.groups.tick();
    await flush();
    const first = JSON.parse(f.starts[0].request.execution.input);
    expect(first.messages.map((m: { id: string }) => m.id)).toEqual(["background", "first"]);
    await f.message("later", []);
    f.starts[0].resolve({ output: "own reply" });
    await flush();
    f.service.groups.tick();
    expect(f.store.groups.member("m")?.completedThrough).toBe(f.store.groups.message("first")?.sequence);
    await f.message("second");
    f.service.groups.tick();
    await flush();
    const second = JSON.parse(f.starts[1].request.execution.input);
    expect(second.messages.map((m: { id: string }) => m.id)).toEqual(["later", "second"]);
    expect(second.replyingToMessageId).toBe("second");
    expect(f.store.groups.messages("g").filter((m) => m.author === "member")).toHaveLength(1);
  });
  it("preserves two paused triggers and allows already queued work through Agent FIFO", async () => {
    const f = await setup();
    await f.create();
    f.service.groups.pause("g", 1, true);
    await f.message("one");
    await f.message("two");
    f.service.groups.tick();
    await flush();
    expect(f.starts).toHaveLength(0);
    f.service.groups.pause("g", 2, false);
    f.service.groups.tick();
    await flush();
    expect(f.starts).toHaveLength(1);
    expect(JSON.parse(f.starts[0].request.execution.input).messages.map((m: { id: string }) => m.id)).toEqual(["one"]);
    f.service.groups.pause("g", 3, true);
    f.starts[0].resolve({ output: "one reply" });
    await flush();
    f.service.groups.tick();
    expect(f.starts).toHaveLength(1);
    f.service.groups.pause("g", 4, false);
    f.service.groups.tick();
    await flush();
    expect(JSON.parse(f.starts[1].request.execution.input).messages.map((m: { id: string }) => m.id)).toEqual(["two"]);
  });
  it("does not let a reentrant observer overtake the durable group FIFO admission", async () => {
    const f = await setup();
    await f.create();
    let once = false;
    f.service.subscribe((event) => {
      if (!once && event.event.type === "execution.stored" && event.event.conversationId === "group-conv") {
        once = true;
        f.service.submit({ id: "observer-private", conversationId: "private", input: "private" });
      }
    });
    await f.message("first");
    f.service.groups.tick();
    await flush();
    expect(f.starts[0].request.conversation.id).toBe("group-conv");
    f.starts[0].resolve({});
    await flush();
    expect(f.starts[1].request.conversation.id).toBe("private");
  });
  it("keeps duplicate message identities read-only and rejects changed intent", async () => {
    const f = await setup();
    await f.create();
    expect((await f.message("same")).statusCode).toBe(200);
    expect((await f.message("same")).statusCode).toBe(200);
    expect((await f.post("/groups/g/messages", { id: "same", text: "changed", mentions: ["m"] })).statusCode).toBe(409);
    f.service.groups.tick();
    await flush();
    expect(f.starts).toHaveLength(1);
    expect(f.store.groups.deliveries("g")).toHaveLength(1);
  });
  it("keeps unknown execution identity and blocks later member delivery without replay", async () => {
    const f = await setup();
    await f.create();
    await f.message("unknown");
    f.service.groups.tick();
    await flush();
    f.starts[0].reject(new EngineOutcomeUnknown("transport lost"));
    await flush();
    f.service.groups.tick();
    expect(f.store.groups.deliveries("g")[0].state).toBe("unknown");
    await f.message("later");
    f.service.groups.tick();
    await flush();
    expect(f.starts).toHaveLength(1);
    expect(f.store.groups.deliveries("g")[1].state).toBe("pending");
    expect(f.store.groups.member("m")?.completedThrough).toBe(0);
  });
  it("rolls back failed admission, seals the background worker and exposes unhealthy state", async () => {
    const f = await setup();
    await f.create();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(f.store, "createExecution").mockImplementation(() => {
      throw new Error("disk failure");
    });
    await f.message("failure");
    await vi.advanceTimersByTimeAsync(250);
    expect(f.service.health().healthy).toBe(false);
    expect(f.service.groups.snapshot("g").error).toContain("核对");
    expect(f.store.executions()).toHaveLength(0);
    expect(f.starts).toHaveLength(0);
    expect(f.store.groups.deliveries("g")[0].state).toBe("pending");
  });
  it("does not truncate an oversized unread range or advance its completion boundary", async () => {
    const f = await setup();
    await f.create();
    expect(
      (await f.post("/groups/g/messages", { id: "large-background", text: "x".repeat(600_000), mentions: [] }))
        .statusCode,
    ).toBe(200);
    expect(
      (await f.post("/groups/g/messages", { id: "large-trigger", text: "y".repeat(600_000), mentions: ["m"] }))
        .statusCode,
    ).toBe(200);
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.deliveries("g")[0]).toMatchObject({
      state: "failed",
      error: expect.stringContaining("未截断"),
    });
    expect(f.store.groups.member("m")?.completedThrough).toBe(0);
    expect(f.starts).toHaveLength(0);
  });
  it("allows a core-queued group execution to finish after the group is paused", async () => {
    const f = await setup();
    await f.create();
    f.service.submit({ id: "private-first", conversationId: "private", input: "private" });
    await flush();
    await f.message("group-next");
    f.service.groups.tick();
    await flush();
    const delivery = f.store.groups.deliveries("g")[0];
    expect(f.store.execution(delivery.executionId)?.status).toBe("queued");
    f.service.groups.pause("g", 1, true);
    f.starts[0].resolve({ output: "private result" });
    await flush();
    expect(f.starts[1].request.conversation.id).toBe("group-conv");
    f.starts[1].resolve({ output: "group result" });
    await flush();
    f.service.groups.tick();
    expect(f.store.groups.delivery(delivery.id)?.state).toBe("completed");
    expect(f.service.groups.snapshot("g").group.paused).toBe(true);
  });
  it("explicitly rejects managed-remote coordination instead of acknowledging an inert worker", async () => {
    const f = await setup(false);
    expect((await f.create()).statusCode).toBe(409);
    expect(f.store.groups.groups()).toHaveLength(0);
  });
});
