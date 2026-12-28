import { request as httpRequest } from "node:http";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import type {
  GroupWorkerBinding,
  GroupWorkerDelivery,
  RemoteMutation,
  RemoteMutationResult,
  RemoteState,
} from "@cwb/runtime-core";
import { RemoteError } from "../remotes/types.js";
import { requestHash } from "../remotes/runtime-actions.js";
import { contextHash } from "./context.js";
import { groupInputHash } from "./worker.js";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EngineFailure, EngineOutcomeUnknown, type EngineStartRequest } from "@cwb/runtime-core";
import { SqliteDatabase } from "@cwb/storage";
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
  const nativeSteer = vi.fn(async (_executionId: string, _attempt: number, _turn: string, _input: string) => {});
  const nativeRespond = vi.fn(
    async (_executionId: string, _requestId: string | number, _answers: Record<string, string[]>) => {},
  );
  let observedNative: { status: string; output?: string } | undefined;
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
      respondUserInput: nativeRespond,
      steerExecution: nativeSteer,
      async inspectTurn() {
        return observedNative;
      },
    }),
  });
  await service.groupTools.start();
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
  return {
    service,
    store,
    starts,
    app,
    post,
    create,
    message,
    dir,
    nativeSteer,
    nativeRespond,
    token,
    observeNative(value: typeof observedNative) {
      observedNative = value;
    },
  };
}
async function groupMcp(service: RuntimeService, request: EngineStartRequest) {
  const native = service.groupTools.compose(request, {}, []).mcpServers.cwb_internal_group;
  if (native.transport !== "http") throw new Error("Expected HTTP group tools");
  const rpc = async (method: string, params: unknown = {}) => {
    const response = await fetch(native.url, {
      method: "POST",
      headers: { ...native.headers, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await response.json()).result;
  };
  await rpc("initialize", { protocolVersion: "2025-11-25" });
  return rpc;
}
async function remoteSetup() {
  const f = await setup();
  await f.create();
  const hostId = randomUUID(),
    instanceId = randomUUID(),
    dataId = randomUUID();
  const bindings = new Map<string, GroupWorkerBinding>();
  let binding!: GroupWorkerBinding, gate: (() => Promise<void>) | undefined;
  const posts: string[] = [],
    journals = new Map<string, RemoteMutation>(),
    receipts = new Map<string, GroupWorkerDelivery>();
  const state: RemoteState = {
    hostId,
    phase: "connected",
    runtime: { role: "worker" as const, instanceId, phase: "ready", healthy: true, cron: "suspended" },
  };
  vi.spyOn(f.service.remotes, "state").mockImplementation(() => state);
  vi.spyOn(f.service.remotes, "selectedGroupDirectory").mockReturnValue(f.dir);
  vi.spyOn(f.service.remotes, "runtimeSnapshot").mockResolvedValue({
    hostId,
    instanceId,
    snapshot: { agents: [{ id: "a", name: "远端 A" }] },
  });
  vi.spyOn(f.service.remotes, "freezeGroupCron").mockResolvedValue(true);
  vi.spyOn(f.service.remotes.store, "runtimeOperation").mockImplementation((id) => journals.get(id));
  vi.spyOn(f.service.remotes, "groupBinding").mockImplementation(async (_host, _instance, id) => {
    const value = bindings.get(id);
    if (!value) throw new RemoteError("binding absent", 404);
    return value;
  });
  vi.spyOn(f.service.remotes, "groupOutbox").mockImplementation(async (_h, _i, id) => ({
    binding: bindings.get(id)!,
    entries: [],
    more: false,
  }));
  vi.spyOn(f.service.remotes, "groupDelivery").mockImplementation(async (_host, _instance, _binding, id) => {
    const receipt = receipts.get(id);
    if (!receipt) throw new RemoteError("receipt absent", 404);
    return receipt;
  });
  vi.spyOn(f.service.remotes, "mutateRuntime").mockImplementation(
    async (hostId, instanceId, requestId, action, input, parameter, beforeDispatch): Promise<RemoteMutationResult> => {
      if (action === "deliverGroup") await gate?.();
      beforeDispatch?.();
      posts.push(action);
      let result: unknown;
      if (action === "createGroupBinding") {
        const value = (input as { binding: Omit<GroupWorkerBinding, "dataId" | "cwd"> }).binding;
        const created = { ...value, cwd: f.dir, dataId };
        bindings.set(created.id, created);
        binding ??= created;
        result = created;
      } else {
        const value = (
          input as {
            delivery: {
              id: string;
              executionId: string;
              input: string;
              toolContext?: import("@cwb/runtime-core").GroupToolContext;
            };
          }
        ).delivery;
        const target = bindings.get(parameter!)!;
        const receipt: GroupWorkerDelivery = {
          id: value.id,
          bindingId: parameter!,
          dataId,
          coordinatorId: target.coordinatorId,
          groupId: target.groupId,
          memberId: target.memberId,
          agentId: target.agentId,
          conversationId: target.conversationId,
          executionId: value.executionId,
          inputHash: groupInputHash(value.input),
          toolContext: value.toolContext,
          contextHash: contextHash(value.toolContext),
          execution: {
            id: value.executionId,
            conversationId: target.conversationId,
            agentId: target.agentId,
            status: "completed",
            attempts: 1,
            output: "remote result",
          },
        };
        receipts.set(value.id, receipt);
        result = receipt;
      }
      const operation: RemoteMutation = {
        hostId,
        instanceId,
        requestId,
        action,
        target: "target",
        requestHash: "a".repeat(64),
        state: "accepted",
        createdAt: "now",
        updatedAt: "now",
      };
      journals.set(requestId, operation);
      return { operation, result, state };
    },
  );
  const input = {
    id: "remote-member",
    hostId,
    instanceId,
    agentId: "a",
    conversationId: "remote-conversation",
    selectionId: randomUUID(),
  };
  await f.service.groups.addRemote("g", input);
  return {
    ...f,
    hostId,
    instanceId,
    dataId,
    posts,
    journals,
    receipts,
    input,
    state,
    binding: () => binding,
    setBinding: (value: GroupWorkerBinding) => {
      bindings.set(value.id, value);
      binding = value;
    },
    setGate: (value?: () => Promise<void>) => {
      gate = value;
    },
  };
}
describe("local persistent group coordination", () => {
  it("creates dedicated conversations idempotently and refuses private bypass or foreign members", async () => {
    const f = await setup();
    const marker = "SYNTHETIC_R24_GROUP_PROMPT";
    f.service.saveAgentDocument("a", "prompt", f.service.agentDocuments("a").prompt.hash, marker);
    const events: unknown[] = [];
    f.service.subscribe((event) => events.push(event));
    const created = await f.create();
    expect(created.statusCode).toBe(201);
    expect(created.body).not.toContain(marker);
    expect((await f.create()).statusCode).toBe(201);
    expect(f.store.conversations()).toHaveLength(2);
    expect(f.store.conversation("group-conv")?.promptSnapshot?.text).toBe(marker);
    expect(f.service.conversationProjection().find((item) => item.id === "group-conv")).toMatchObject({
      purpose: { kind: "group-member", groupId: "g", memberId: "m" },
    });
    expect(JSON.stringify(f.service.conversationProjection())).not.toContain(marker);
    expect(JSON.stringify(events)).not.toContain(marker);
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
    expect(
      first.messages.filter((m: { author: string }) => m.author !== "system").map((m: { id: string }) => m.id),
    ).toEqual(["background", "first"]);
    await f.message("later", []);
    f.starts[0].resolve({ output: "own reply" });
    await flush();
    f.service.groups.tick();
    expect(f.store.groups.member("m")?.completedThrough).toBe(f.store.groups.message("first")?.sequence);
    await f.message("second");
    f.service.groups.tick();
    await flush();
    const second = JSON.parse(f.starts[1].request.execution.input);
    expect(
      second.messages.filter((m: { author: string }) => m.author !== "system").map((m: { id: string }) => m.id),
    ).toEqual(["later", "second"]);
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
    expect(
      JSON.parse(f.starts[0].request.execution.input)
        .messages.filter((m: { author: string }) => m.author !== "system")
        .map((m: { id: string }) => m.id),
    ).toEqual(["one"]);
    f.service.groups.pause("g", 3, true);
    f.starts[0].resolve({ output: "one reply" });
    await flush();
    f.service.groups.tick();
    expect(f.starts).toHaveLength(1);
    f.service.groups.pause("g", 4, false);
    f.service.groups.tick();
    await flush();
    expect(
      JSON.parse(f.starts[1].request.execution.input)
        .messages.filter((m: { author: string }) => m.author !== "system")
        .map((m: { id: string }) => m.id),
    ).toEqual(["two"]);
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
  it("searches only the chosen group cwd and keeps path receipts private through move and departure", async () => {
    const f = await setup();
    const { mkdir, writeFile, symlink } = await import("node:fs/promises");
    const oldCwd = join(f.dir, "old-cwd"),
      newCwd = join(f.dir, "new-cwd");
    await mkdir(join(oldCwd, "nested"), { recursive: true });
    await mkdir(newCwd);
    await writeFile(join(oldCwd, "nested", "same.txt"), "LOCAL_SOURCE");
    await writeFile(join(newCwd, "same.txt"), "OTHER_SOURCE");
    await symlink(newCwd, join(oldCwd, "link"));
    expect(
      (
        await f.post("/groups", {
          id: "g",
          name: "paths",
          members: [{ id: "m", agentId: "a", conversationId: "group-conv", cwd: oldCwd }],
        })
      ).statusCode,
    ).toBe(201);
    const headers = { authorization: `Bearer ${f.token}` };
    expect((await f.app.inject({ url: "/workspaces/group-conv", headers })).statusCode).toBe(404);
    const groups = await f.app.inject({ url: "/groups/path-targets", headers });
    expect(groups.json()).toMatchObject([{ groupId: "g", memberId: "m", conversationId: "group-conv" }]);
    const view = await f.post("/groups/g/path-search", { memberId: "m", conversationId: "group-conv", query: "same" });
    expect(view.statusCode, view.body).toBe(200);
    expect(view.json().entries).toEqual([{ path: "nested/same.txt", kind: "file" }]);
    const ref = {
      memberId: "m",
      conversationId: "group-conv",
      scopeId: view.json().scope.scopeId,
      path: "nested/same.txt",
      kind: "file",
    };
    const message = { id: "with-path", text: "正文", mentions: ["m"], paths: [ref] };
    const bad = await f.post("/groups/g/messages", {
      ...message,
      id: "link",
      paths: [{ ...ref, path: "link/same.txt" }],
    });
    expect(bad.statusCode).toBe(403);
    expect(
      (await f.post("/groups/g/messages", { ...message, id: "foreign", paths: [{ ...ref, scopeId: "a".repeat(64) }] }))
        .statusCode,
    ).toBe(409);
    await f.service.groups.pause("g", f.store.groups.group("g")!.revision, true);
    const sent = await f.post("/groups/g/messages", message);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json()).toMatchObject({ id: "with-path", text: "正文", mentions: ["m"] });
    expect(sent.json().attachments).toMatchObject([{ kind: "file", path: "nested/same.txt" }]);
    expect(sent.body).not.toContain(oldCwd);
    expect((await f.post("/groups/g/messages/proof", message)).json()).toEqual({ accepted: true });
    expect(
      (await f.post("/groups/g/messages/proof", { ...message, paths: [{ ...ref, path: "different.txt" }] })).statusCode,
    ).toBe(409);
    const unaddressed = await f.post("/groups/g/messages", { ...message, id: "notes", mentions: [] });
    expect(unaddressed.statusCode, unaddressed.body).toBe(200);
    expect(f.store.groups.deliveries("g")).toHaveLength(1);
    const moved = await f.post("/groups/g/membership", {
      action: "move",
      memberId: "m",
      conversationId: "after-move",
      cwd: newCwd,
      expectedRevision: f.store.groups.group("g")!.revision,
    });
    expect(moved.statusCode, moved.body).toBe(200);
    expect((await f.post("/groups/g/messages", { ...message, id: "stale" })).statusCode).toBe(409);
    expect((await f.post("/groups/g/messages", message)).json()).toEqual(sent.json());
    await f.service.groups.pause("g", f.store.groups.group("g")!.revision, false);
    f.service.groups.tick();
    await flush();
    expect(f.starts[0].request.conversation.id).toBe("group-conv");
    const deliveredInput = JSON.parse(f.starts[0].request.execution.input);
    expect(deliveredInput.pathReferences).toBeUndefined();
    expect(deliveredInput.localAttachments).toBeUndefined();
    expect(deliveredInput.attachmentReferences).toMatchObject([{ kind: "file", path: "nested/same.txt" }]);
    const publicSnapshot = JSON.stringify(f.service.groups.snapshot("g"));
    expect(publicSnapshot).toContain("nested/same.txt");
    expect(publicSnapshot).not.toContain(join(oldCwd, "nested", "same.txt"));
    const rpc = await groupMcp(f.service, f.starts[0].request);
    expect(
      JSON.parse(
        (
          await rpc("tools/call", {
            name: "history",
            arguments: { keyword: "same.txt" },
          })
        ).content[0].text,
      ).messages,
    ).toEqual([]);
    const removed = await f.post("/groups/g/membership", {
      action: "remove",
      memberId: "m",
      expectedRevision: f.store.groups.group("g")!.revision,
    });
    expect(removed.statusCode).toBe(200);
    expect(
      (await f.post("/groups/g/path-search", { memberId: "m", conversationId: "after-move", query: "same" }))
        .statusCode,
    ).toBe(409);
    expect(f.store.groups.messages("g").some((entry) => entry.id === "stale")).toBe(false);
  });

  it("keeps targeted steering, replies, approvals and trace reads on the original group execution", async () => {
    const f = await setup();
    await f.create();
    await f.message("question", []);
    expect(f.service.groups.snapshot("g").deliveries).toHaveLength(0);
    expect(f.store.pending()).toHaveLength(0);
    await f.message("task");
    await f.message("waiting");
    f.service.groups.tick();
    await flush();
    const [active, waiting] = f.store.groups.deliveries("g");
    const executionId = active.executionId;
    const nativeTurnId = "native-group-turn";
    f.store.bindNativeThread("group-conv", "native-group-thread");
    f.store.bindNativeTurn(executionId, nativeTurnId);
    f.store.traces.save(
      {
        executionId,
        attempt: 1,
        nativeTurnId,
        nativeThreadId: "native-group-thread",
        conversationId: "group-conv",
        agentId: "a",
        itemId: "trace",
        revision: 1,
        kind: "tool",
        toolKind: "command",
        state: "failed",
        name: "fixture",
        output: "private-trace-marker",
        observedAt: "2026-12-09T00:00:00Z",
        truncatedFields: [],
      },
      "trace-event",
    );
    const headers = { authorization: `Bearer ${f.token}` };
    const read = (url: string) => f.app.inject({ url, headers });
    const trace = await read(`/conversations/group-conv/traces?executionId=${executionId}`);
    expect(trace.json().items).toMatchObject([{ item: { executionId, output: "private-trace-marker" } }]);
    expect((await read(`/conversations/private/traces?executionId=${executionId}`)).statusCode).toBe(404);
    const rpc = await groupMcp(f.service, f.starts[0].request);
    expect(
      JSON.parse(
        (
          await rpc("tools/call", {
            name: "history",
            arguments: { keyword: "private-trace-marker" },
          })
        ).content[0].text,
      ).messages,
    ).toEqual([]);
    expect((await rpc("tools/call", { name: "trace", arguments: { executionId } })).isError).toBe(true);

    f.store.savePending({
      executionId,
      conversationId: "group-conv",
      requestId: "question-id",
      attempt: 1,
      nativeTurnId,
      kind: "input",
      method: "user.questions",
      params: { questions: [{ id: "q", question: "Private question" }] },
    });
    expect(f.service.groups.snapshot("g").deliveries[0].requests).toMatchObject({ pendingInput: true });
    expect((await f.post("/groups/g/sidebar-preferences", { muted: true })).statusCode).toBe(200);
    const sidebar = await read("/groups/sidebar");
    expect(sidebar.json()).toContainEqual(
      expect.objectContaining({
        group: expect.objectContaining({ id: "g" }),
        preferences: expect.objectContaining({ muted: true }),
        pending: true,
      }),
    );
    expect(sidebar.body).not.toMatch(/private-trace-marker|Private question|question-id|group-conv/);
    const response = {
      executionId,
      requestId: "question-id",
      attempt: 1,
      nativeTurnId,
      answers: { q: ["private-answer"] },
    };
    expect((await f.post("/requests/respond", { ...response, executionId: waiting.executionId })).statusCode).toBe(409);
    expect((await f.post("/requests/respond", response)).statusCode).toBe(200);
    expect(f.nativeRespond).toHaveBeenCalledExactlyOnceWith(
      executionId,
      "question-id",
      { q: ["private-answer"] },
      expect.anything(),
    );
    f.store.resolvePending(executionId, "question-id", { attempt: 1, nativeTurnId });
    expect(f.service.groups.snapshot("g").deliveries[0].requests).toMatchObject({
      answeredInput: true,
      pendingInput: false,
    });
    expect(JSON.stringify(f.service.groups.snapshot("g"))).not.toMatch(/private-answer|Private question/);
    expect((await read("/groups/sidebar")).json()).toContainEqual(
      expect.objectContaining({
        group: expect.objectContaining({ id: "g" }),
        pending: false,
      }),
    );

    const intent = { id: "public-steer", attempt: 1, nativeTurnId, input: "one public interruption @without dispatch" };
    expect((await f.post("/steering", { ...intent, executionId, conversationId: "group-conv" })).statusCode).toBe(409);
    expect((await f.post(`/groups/other/deliveries/${active.id}/steering`, intent)).statusCode).toBe(404);
    const route = `/groups/g/deliveries/${active.id}/steering`;
    const accepted = await f.post(route, intent);
    expect(accepted.json()).toMatchObject({ state: "accepted", executionId });
    expect((await f.post(route, intent)).json()).toEqual(accepted.json());
    expect(f.nativeSteer).toHaveBeenCalledExactlyOnceWith(executionId, 1, nativeTurnId, intent.input);
    expect(f.store.groups.message(intent.id)).toMatchObject({
      steeringDeliveryId: active.id,
      mentions: [],
      text: intent.input,
    });
    expect(f.store.groups.deliveries("g")).toHaveLength(2);
    f.nativeSteer.mockRejectedValueOnce(new Error("native result unknown"));
    const uncertain = { ...intent, id: "uncertain-steer", input: "never publish without proof" };
    expect((await f.post(route, uncertain)).json()).toMatchObject({ state: "unknown" });
    expect((await f.post(route, uncertain)).json()).toMatchObject({ state: "unknown" });
    expect(f.nativeSteer).toHaveBeenCalledTimes(2);
    expect(f.store.groups.message(uncertain.id)).toBeUndefined();

    expect((await f.post(`/groups/g/deliveries/${active.id}/withdraw`, {})).statusCode).toBe(409);
    expect((await f.post(`/groups/g/deliveries/${waiting.id}/withdraw`, {})).json()).toMatchObject({
      state: "cancelled",
    });
    expect((await f.post(`/executions/${executionId}/cancel`, {})).json()).toMatchObject({ status: "cancelled" });
    f.service.groups.tick();
    expect(f.starts).toHaveLength(1);
    expect(f.store.groups.message("waiting")).toBeDefined();
  });

  it("rejects the entire post if any target has departed and preserves an earlier accepted quoted post", async () => {
    const f = await setup();
    f.service.createAgent({ id: "b", engine: "codex", name: "Another" });
    configureFixtureAgent(f.service, "b");
    expect(
      (
        await f.post("/groups", {
          id: "g",
          name: "group",
          members: [
            { id: "m", agentId: "a", conversationId: "group-conv", cwd: f.dir },
            { id: "n", agentId: "b", conversationId: "group-n", cwd: f.dir },
          ],
        })
      ).statusCode,
    ).toBe(201);
    expect((await f.post("/groups", { id: "other-group", name: "Other", members: [] })).statusCode).toBe(201);
    expect(
      (await f.post("/groups/other-group/messages", { id: "foreign", text: "other group only", mentions: [] }))
        .statusCode,
    ).toBe(200);
    await f.service.groups.pause("g", 1, true);
    await f.message("original", []);
    const accepted = { id: "accepted", text: "follow-up", mentions: ["m", "n"], quoteMessageId: "original" };
    expect((await f.post("/groups/g/messages", { ...accepted, quoteMessageId: "foreign" })).statusCode).toBe(400);
    const receipt = await f.post("/groups/g/messages", accepted);
    expect(receipt.statusCode, receipt.body).toBe(200);
    expect(receipt.json().quote).toMatchObject({ messageId: "original", text: "text-original" });
    expect(
      (
        await f.post("/groups/g/membership", {
          action: "remove",
          memberId: "n",
          expectedRevision: f.store.groups.group("g")!.revision,
        })
      ).statusCode,
    ).toBe(200);
    const rejected = await f.post("/groups/g/messages", { ...accepted, id: "rejected" });
    expect(rejected.statusCode).toBe(400);
    expect(f.store.groups.message("rejected")).toBeUndefined();
    expect(f.store.groups.deliveries("g")).toMatchObject([
      { triggerMessageId: "accepted", memberId: "m", state: "pending" },
      { triggerMessageId: "accepted", memberId: "n", state: "cancelled" },
    ]);
    expect((await f.post("/groups/g/messages", accepted)).json()).toEqual(receipt.json());
  });
  it("reads the frozen public history across turns without revealing pre-join quotes or later messages", async () => {
    const f = await setup();
    await f.create();
    const old = (
      await f.post("/groups/g/messages", {
        id: "old",
        text: "shared " + "x".repeat(2000) + " secret tail",
        mentions: [],
      })
    ).json();
    f.service.createAgent({ id: "b", engine: "codex", name: "Later" });
    configureFixtureAgent(f.service, "b");
    expect(
      (
        await f.post("/groups/g/membership", {
          action: "add",
          expectedRevision: f.store.groups.group("g")!.revision,
          id: "later",
          agentId: "b",
          conversationId: "group-later",
          cwd: f.dir,
        })
      ).statusCode,
    ).toBe(200);
    const background = (
      await f.post("/groups/g/messages", {
        id: "background",
        text: "find-me " + "⛵".repeat(175_000),
        mentions: [],
      })
    ).json();
    const first = await f.post("/groups/g/messages", {
      id: "first",
      text: "y".repeat(600_000),
      mentions: ["later"],
      quoteMessageId: "old",
    });
    expect(first.statusCode, first.statusCode === 200 ? undefined : first.body).toBe(200);
    await f.message("after-first", []);
    f.service.groups.tick();
    await flush();
    const entry = f.starts[0];
    const input = JSON.parse(entry.request.execution.input);
    expect(input.messages.map((message: { id: string }) => message.id)).toEqual(["first"]);
    expect(input.messages[0].quote.text).not.toContain("secret tail");
    expect(input.omitted.through).toBe(background.sequence);
    const client = async (start: typeof entry) => {
      const native = f.service.groupTools.compose(start.request, {}, []).mcpServers.cwb_internal_group;
      if (native.transport !== "http") throw new Error("Expected HTTP");
      const rpc = async (method: string, params: unknown = {}) => {
        const response = await fetch(native.url, {
          method: "POST",
          headers: { ...native.headers, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        return { status: response.status, result: (await response.json().catch(() => undefined))?.result };
      };
      await rpc("initialize", { protocolVersion: "2025-11-25" });
      return rpc;
    };
    const rpc = await client(entry);
    const call = async (rpc: Awaited<ReturnType<typeof client>>, args: object) =>
      JSON.parse((await rpc("tools/call", { name: "history", arguments: args })).result.content[0].text);
    for (const [arguments_, field] of [
      [{ from: 2, through: 1 }, "through"],
      [{ keyword: " " }, "keyword"],
      [{ keyword: "private-marker", cursor: { sequence: 2, offset: 1 } }, "cursor.offset"],
    ] as const) {
      const { result } = await rpc("tools/call", { name: "history", arguments: arguments_ });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(field);
      expect(result.content[0].text).not.toContain("private-marker");
    }
    expect(await call(rpc, { from: old.sequence, through: old.sequence })).toEqual({ messages: [] });
    expect(await call(rpc, { keyword: "secret tail" })).toEqual({ messages: [] });
    expect(await call(rpc, { keyword: "shared" })).toMatchObject({
      messages: [{ id: "first", quoted: true, quote: { messageId: "old", truncated: true } }],
    });
    expect(await call(rpc, { keyword: "after-first" })).toEqual({ messages: [] });
    expect(await call(rpc, { keyword: "find-me" })).toMatchObject({ messages: [{ id: "background", partial: true }] });
    const page = await call(rpc, { from: background.sequence, through: background.sequence });
    expect(page).toMatchObject({
      messages: [{ id: "background", offset: 0, partial: true }],
      next: { sequence: background.sequence },
    });
    const more = await call(rpc, { from: background.sequence, through: background.sequence, cursor: page.next });
    expect(more.messages[0].offset).toBe(page.messages[0].text.length);
    expect(more.messages[0].text).toBe(
      background.text.slice(more.messages[0].offset, more.messages[0].offset + more.messages[0].text.length),
    );
    entry.resolve({ output: "first turn done" });
    await flush();
    expect((await rpc("tools/list")).status).toBe(401);
    f.service.groups.tick();
    await f.message("second", ["later"]);
    f.service.groups.tick();
    await flush();
    const secondTurn = f.starts[1];
    expect(secondTurn.request.execution.input).not.toContain("find-me");
    expect(await call(await client(secondTurn), { keyword: "find-me" })).toMatchObject({
      messages: [{ id: "background" }],
    });
  });
  it("continues an empty bounded keyword page to find a later in-range hit", async () => {
    const f = await setup();
    await f.create();
    for (let n = 0; n < 33; n++) await f.message(`skip-${n}`, []);
    await f.message("literal-hit", ["m"]);
    await f.message("literal-hit-outside", []);
    f.service.groups.tick();
    await flush();
    const { groupHistoryPage } = await import("./history.js");
    const turn = f.store.groups.deliveryForExecution(f.starts[0].request.execution.id)!;
    const first = groupHistoryPage(f.store, turn, { keyword: "literal-hit" });
    expect(first.messages).toEqual([]);
    expect(first.next).toBeDefined();
    const last = groupHistoryPage(f.store, turn, { keyword: "literal-hit", cursor: first.next });
    expect(last.messages.map(({ id }) => id)).toEqual(["literal-hit"]);
    expect(last.next).toBeUndefined();
  });
  it("preserves complete recent background and the trigger within the input budget without advancing the cursor", async () => {
    const f = await setup();
    await f.create();
    expect(
      (await f.post("/groups/g/messages", { id: "large-background", text: "x".repeat(600_000), mentions: [] }))
        .statusCode,
    ).toBe(200);
    expect((await f.message("recent-background", [])).statusCode).toBe(200);
    expect(
      (await f.post("/groups/g/messages", { id: "large-trigger", text: "y".repeat(600_000), mentions: ["m"] }))
        .statusCode,
    ).toBe(200);
    f.service.groups.tick();
    await flush();
    const delivery = f.store.groups.deliveries("g")[0];
    expect(delivery.state).toBe("active");
    const input = f.starts[0].request.execution.input;
    const turn = JSON.parse(input);
    expect(Buffer.byteLength(input)).toBeLessThanOrEqual(1_000_000);
    expect(turn.messages.map((message: { id: string }) => message.id)).toEqual(["recent-background", "large-trigger"]);
    expect(turn.messages.at(-1).text).toBe("y".repeat(600_000));
    expect(turn.omitted.through).toBe(f.store.groups.message("large-background")?.sequence);
    expect(f.store.groups.member("m")?.completedThrough).toBe(0);
  });
  it("refuses a new group member for an archived Agent while continuing established group dispatch", async () => {
    const f = await setup();
    expect((await f.create()).statusCode).toBe(201);
    f.service.setAgentArchived("a", true);
    const refused = await f.post("/groups", {
      id: "new-g",
      name: "New",
      members: [{ id: "new-m", agentId: "a", conversationId: "new-c", cwd: f.dir }],
    });
    expect(refused.statusCode).toBe(409);
    await f.message("existing-group");
    f.service.groups.tick();
    await flush();
    expect(f.starts[0]?.request.conversation.id).toBe("group-conv");
    f.starts[0]?.resolve({ output: "handled" });
    await flush();
  });
  it("admits group work to a manually paused Agent without starting it until resume", async () => {
    const f = await setup();
    await f.create();
    f.service.setAgentPaused("a", true);
    await f.message("group-next");
    f.service.groups.tick();
    await flush();
    const delivery = f.store.groups.deliveries("g")[0];
    expect(f.store.execution(delivery.executionId)).toMatchObject({ status: "queued", attempts: 0 });
    expect(f.starts).toHaveLength(0);
    f.service.setAgentPaused("a", false);
    await flush();
    expect(f.starts[0]?.request.execution.id).toBe(delivery.executionId);
    f.starts[0]?.resolve({ output: "group result" });
    await flush();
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
  it("executes only a worker binding's fixed conversation and deduplicates delivery receipts", async () => {
    const f = await setup(false);
    const workerPost = (path: string, payload: object) =>
      f.app.inject({
        method: "POST",
        url: path,
        headers: {
          authorization: `Bearer group-test-token-at-least-thirty-two-characters`,
          "x-cwb-runtime-instance": f.service.instanceId,
        },
        payload,
      });
    const input = {
      id: "binding",
      coordinatorId: "coordinator",
      groupId: "remote-group",
      memberId: "remote-member",
      agentId: "a",
      conversationId: "worker-conversation",
      cwd: f.dir,
    };
    const created = await workerPost("/group-workers/bindings", input);
    expect(created.statusCode).toBe(201);
    const binding = created.json();
    expect(binding.dataId).toBe(f.store.groups.identity());
    expect((await workerPost("/group-workers/bindings", input)).statusCode).toBe(201);
    f.service.setAgentArchived("a", true);
    expect((await workerPost("/group-workers/bindings", input)).statusCode).toBe(201);
    expect(
      (
        await workerPost("/group-workers/bindings", {
          ...input,
          id: "archived-binding",
          memberId: "archived-member",
          conversationId: "archived-conversation",
        })
      ).statusCode,
    ).toBe(409);
    expect(() =>
      f.service.submit({ id: "bypass-worker", conversationId: input.conversationId, input: "wrong" }),
    ).toThrow("群专用");
    expect(() => f.service.changeDirectory(input.conversationId, "/tmp")).toThrow("worker");
    const delivery = {
      id: "delivery",
      dataId: binding.dataId,
      coordinatorId: "coordinator",
      groupId: input.groupId,
      memberId: input.memberId,
      executionId: "worker-execution",
      input: "worker input",
    };
    expect(
      (await workerPost("/group-workers/bindings/binding/deliveries", { ...delivery, coordinatorId: "wrong" }))
        .statusCode,
    ).toBe(409);
    expect((await workerPost("/group-workers/bindings/binding/deliveries", delivery)).statusCode).toBe(202);
    expect((await workerPost("/group-workers/bindings/binding/deliveries", delivery)).statusCode).toBe(202);
    await flush();
    expect(f.starts).toHaveLength(1);
    expect(
      (await workerPost("/group-workers/bindings/binding/deliveries", { ...delivery, input: "different" })).statusCode,
    ).toBe(409);
    f.starts[0].resolve({ output: "worker result" });
    await flush();
    const receipt = f.service.groupWorkers.delivery("binding", "delivery", "coordinator");
    expect(receipt.execution).toMatchObject({ status: "completed", output: "worker result" });
    expect(receipt).not.toHaveProperty("input");
    expect(() => f.service.groupWorkers.binding("binding", "wrong")).toThrow("协调器");
    const conversation = f.store.conversations().find((c) => c.id === input.conversationId)!;
    f.store.updateConversation({ ...conversation, cwd: "/tmp/changed" });
    expect(() => f.service.groupWorkers.binding("binding", "coordinator")).toThrow("目录或身份");
  });
  it("requires the explicit worker instance and rolls back a failed worker receipt insertion", async () => {
    const f = await setup(false),
      input = {
        id: "binding",
        coordinatorId: "owner",
        groupId: "g",
        memberId: "m",
        agentId: "a",
        conversationId: "worker",
        cwd: f.dir,
      };
    expect((await f.post("/group-workers/bindings", input)).statusCode).toBe(409);
    const binding = f.service.groupWorkers.create(input);
    vi.spyOn(f.store.groups, "createWorkerDelivery").mockImplementation(() => {
      throw new Error("receipt failure");
    });
    expect(() =>
      f.service.groupWorkers.deliver("binding", {
        id: "d",
        dataId: binding.dataId,
        coordinatorId: "owner",
        groupId: "g",
        memberId: "m",
        executionId: "e",
        input: "message",
      }),
    ).toThrow("receipt failure");
    expect(f.store.execution("e")).toBeUndefined();
    expect(f.store.groups.workerDelivery("d")).toBeUndefined();
    expect(f.starts).toHaveLength(0);
    expect(f.service.health().healthy).toBe(false);
  });

  it("keeps a known unsent remote admission pending across pause and sends it once after resume", async () => {
    const f = await remoteSetup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.setGate(() => gate);
    await f.post("/groups/g/messages", { id: "remote-trigger", text: "remote", mentions: ["remote-member"] });
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.deliveries("g")[0].state).toBe("active");
    const paused = f.service.groups.pause("g", f.service.groups.snapshot("g").group.revision, true);
    release();
    await paused;
    await flush();
    expect(f.store.groups.deliveries("g")[0].state).toBe("pending");
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(0);
    expect(f.posts.filter((action) => action === "deliverGroup")).toHaveLength(0);
    f.setGate();
    await f.service.groups.pause("g", f.service.groups.snapshot("g").group.revision, false);
    f.service.groups.tick();
    await flush();
    expect(f.posts.filter((action) => action === "deliverGroup")).toHaveLength(1);
    expect(f.store.groups.deliveries("g")[0].state).toBe("completed");
  });
  it("freezes offline backlog at each queued trigger when the Worker reconnects", async () => {
    const f = await remoteSetup();
    f.state.phase = "disconnected";
    await f.message("offline-background", []);
    const first = (await f.message("offline-first", ["remote-member"])).json();
    await f.message("offline-later", []);
    const second = (await f.message("offline-second", ["remote-member"])).json();
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.deliveries("g").map(({ state }) => state)).toEqual(["pending", "pending"]);
    expect(f.posts).toEqual(["createGroupBinding"]);
    f.state.phase = "connected";
    for (let n = 0; n < 4; n++) {
      f.service.groups.tick();
      await flush();
    }
    const [old, next] = f.store.groups.deliveries("g");
    expect(old.toolContext?.history?.through).toBe(first.sequence);
    expect(next.toolContext?.history?.through).toBe(second.sequence);
    expect(next.toolContext?.history?.after).toBe(old.toolContext?.history?.after);
    expect(old.input).toContain("offline-background");
    expect(old.input).not.toContain("offline-later");
    expect(next.input).toContain("offline-later");
    expect(next.input).not.toContain("offline-background");
  });
  it("keeps old unknown remote work unknown when a read fails even without a local mutation journal", async () => {
    const f = await remoteSetup();
    await f.post("/groups/g/messages", { id: "unknown", text: "remote", mentions: ["remote-member"] });
    const delivery = f.store.groups.deliveries("g")[0];
    f.store.groups.save({ ...delivery, state: "unknown", input: "frozen" });
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.delivery(delivery.id)?.state).toBe("unknown");
    expect(f.posts.filter((action) => action === "deliverGroup")).toHaveLength(0);
  });
  it("blocks a replacement remote data identity without recreating the worker binding or sending", async () => {
    const f = await remoteSetup();
    f.setBinding({ ...f.binding(), dataId: randomUUID() });
    await f.post("/groups/g/messages", { id: "changed-data", text: "remote", mentions: ["remote-member"] });
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.deliveries("g")[0].state).toBe("pending");
    expect(f.posts).toEqual(["createGroupBinding"]);
  });
  it("does not wait for a different group's remote admission when pausing a local group", async () => {
    const f = await remoteSetup();
    await f.post("/groups", { id: "other-group", name: "other", members: [] });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.setGate(() => gate);
    await f.post("/groups/g/messages", { id: "remote-pending", text: "remote", mentions: ["remote-member"] });
    f.service.groups.tick();
    await flush();
    expect((await f.service.groups.pause("other-group", 1, true)).paused).toBe(true);
    release();
    await flush();
  });

  it("does not open a new remote read after seal while reconciliation was waiting on a host flight", async () => {
    const f = await remoteSetup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.setGate(() => gate);
    await f.post("/groups/g/messages", { id: "seal-pending", text: "remote", mentions: ["remote-member"] });
    f.service.groups.tick();
    await flush();
    const reads = vi.mocked(f.service.remotes.groupBinding).mock.calls.length;
    const waiting = f.service.groups.reconcileRemote("g", "remote-member");
    const observed = waiting.catch((error) => error);
    const sealing = f.service.groups.seal();
    release();
    await sealing;
    expect(await observed).toMatchObject({ statusCode: 503 });
    expect(vi.mocked(f.service.remotes.groupBinding).mock.calls).toHaveLength(reads);
  });
  it("classifies setup refused by the shutdown pre-send guard as known unsent", async () => {
    const f = await remoteSetup();
    await f.post("/groups", { id: "other", name: "other", members: [] });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(f.service.remotes.mutateRuntime).mockImplementationOnce(
      async (_host, _instance, _request, _action, _input, _parameter, beforeDispatch) => {
        await gate;
        beforeDispatch?.();
        throw new Error("must not dispatch after guard");
      },
    );
    const setup = f.service.groups.addRemote("other", {
      ...f.input,
      id: "other-member",
      conversationId: "other-conversation",
    });
    await flush();
    const sealing = f.service.groups.seal();
    release();
    await sealing;
    expect((await setup).remote?.state).toBe("rejected");
    expect(f.service.health().healthy).toBe(true);
  });
  it("keeps worker binding inspection read-only and refuses missing data identity without recreating it", async () => {
    const f = await setup(false);
    f.service.groupWorkers.create({
      id: "binding",
      coordinatorId: "owner",
      groupId: "g",
      memberId: "m",
      agentId: "a",
      conversationId: "worker-readonly",
      cwd: f.dir,
    });
    const raw = new SqliteDatabase(join(f.dir, "runtime.sqlite"));
    try {
      const before = raw.db.prepare("PRAGMA data_version").get();
      f.service.groupWorkers.binding("binding", "owner");
      expect(raw.db.prepare("PRAGMA data_version").get()).toEqual(before);
      raw.db.prepare("DELETE FROM runtime_metadata WHERE key='group-data-id'").run();
      expect(() => f.service.groupWorkers.binding("binding", "owner")).toThrow("identity");
      expect(raw.db.prepare("SELECT value FROM runtime_metadata WHERE key='group-data-id'").get()).toBeUndefined();
    } finally {
      raw.close();
    }
  });
  it("lets another Agent on the same device complete while the first remote member is unknown", async () => {
    const f = await remoteSetup();
    await f.service.groups.addRemote("g", {
      ...f.input,
      id: "remote-other",
      agentId: "other-agent",
      conversationId: "other-remote-conversation",
      selectionId: randomUUID(),
    });
    await f.post("/groups/g/messages", { id: "unknown-a", text: "remote A", mentions: ["remote-member"] });
    const a = f.store.groups.deliveries("g")[0];
    f.store.groups.save({ ...a, state: "unknown", input: "unknown original" });
    await f.post("/groups/g/messages", { id: "fresh-b", text: "remote B", mentions: ["remote-other"] });
    f.service.groups.tick();
    await flush();
    await flush();
    expect(f.store.groups.delivery(a.id)?.state).toBe("unknown");
    expect(f.store.groups.deliveries("g")[1].state).toBe("completed");
  });
  it("does not overtake an earlier unsent trigger for the same remote member", async () => {
    const f = await remoteSetup();
    vi.mocked(f.service.remotes.mutateRuntime).mockImplementationOnce(async () => {
      throw new RemoteError("host busy before send", 409);
    });
    await f.post("/groups/g/messages", { id: "first-remote", text: "first", mentions: ["remote-member"] });
    await f.post("/groups/g/messages", { id: "second-remote", text: "second", mentions: ["remote-member"] });
    f.service.groups.tick();
    await flush();
    const deliveries = f.store.groups.deliveries("g");
    expect(deliveries.map((d) => d.state)).toEqual(["pending", "pending"]);
    expect(f.receipts.size).toBe(0);
    f.service.groups.tick();
    await flush();
    expect(f.receipts.has(deliveries[0].id)).toBe(true);
    expect(f.receipts.has(deliveries[1].id)).toBe(false);
    f.service.groups.tick();
    await flush();
    expect(f.receipts.has(deliveries[1].id)).toBe(true);
    const second = JSON.parse(f.store.groups.delivery(deliveries[1].id)!.input!);
    expect(
      second.messages.filter((m: { author: string }) => m.author !== "system").map((m: { id: string }) => m.id),
    ).toEqual(["second-remote"]);
  });
  it("does not let a duplicate human message reset a reserved reply budget", async () => {
    const f = await setup();
    await f.create();
    await f.message("human");
    f.service.groups.tick();
    await flush();
    const before = f.service.groups.snapshot("g").group.rounds;
    expect(before?.used).toBe(0);
    await f.message("human");
    expect(f.service.groups.snapshot("g").group.rounds).toEqual(before);
  });
  it("permits the fiftieth remote reservation through its own automatic pause gate", async () => {
    const f = await remoteSetup();
    await f.post("/groups/g/messages", { id: "fiftieth", text: "remote", mentions: ["remote-member"] });
    const raw = new SqliteDatabase(join(f.dir, "runtime.sqlite"));
    try {
      const group = f.service.groups.snapshot("g").group;
      raw.db
        .prepare("UPDATE runtime_groups SET payload=? WHERE id='g'")
        .run(JSON.stringify({ ...group, rounds: { ...group.rounds, used: 49 } }));
    } finally {
      raw.close();
    }
    for (const delivery of f.store.groups.deliveries("g"))
      f.store.groups.save({ ...delivery, source: "agent-mention" });
    f.service.groups.tick();
    await flush();
    await flush();
    expect(f.posts.filter((action) => action === "deliverGroup")).toHaveLength(1);
    expect(f.store.groups.deliveries("g")[0].state).toBe("completed");
    expect(f.service.groups.snapshot("g").group).toMatchObject({
      paused: true,
      rounds: { used: 50, limitPaused: true },
    });
    await f.post("/groups/g/messages", { id: "new-human-epoch", text: "continue", mentions: [] });
    expect(f.service.groups.snapshot("g").group).toMatchObject({
      paused: false,
      rounds: { used: 0, limitPaused: false },
    });
    await f.service.groups.pause("g", f.service.groups.snapshot("g").group.revision, true);
    await f.post("/groups/g/messages", { id: "manual-human", text: "new message", mentions: [] });
    expect(f.service.groups.snapshot("g").group).toMatchObject({
      paused: true,
      rounds: { used: 0, manualPaused: true, limitPaused: false },
    });
  });
  it("counts a logical reply once across an explicitly safe native retry", async () => {
    const f = await setup();
    await f.create();
    await f.message("retry");
    for (const delivery of f.store.groups.deliveries("g"))
      f.store.groups.save({ ...delivery, source: "agent-mention" });
    f.service.groups.tick();
    await flush();
    f.starts[0].reject(new EngineFailure("safe startup retry", true));
    await flush();
    expect(f.starts).toHaveLength(2);
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(1);
    f.starts[1].resolve({ output: "retried" });
    await flush();
    f.service.groups.tick();
    expect(f.store.groups.deliveries("g")[0].state).toBe("completed");
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(1);
  });
  it("retains a remote unknown reservation without decrementing or counting it twice", async () => {
    const f = await remoteSetup();
    vi.mocked(f.service.remotes.mutateRuntime).mockImplementationOnce(
      async (hostId, instanceId, requestId, action, _body, _binding, beforeDispatch) => {
        beforeDispatch?.();
        const operation: RemoteMutation = {
          hostId,
          instanceId,
          requestId,
          action,
          target: "target",
          requestHash: "a".repeat(64),
          state: "unknown",
          createdAt: "now",
          updatedAt: "now",
        };
        f.journals.set(requestId, operation);
        return { operation, state: f.state };
      },
    );
    await f.post("/groups/g/messages", { id: "remote-unknown-budget", text: "unknown", mentions: ["remote-member"] });
    for (const delivery of f.store.groups.deliveries("g"))
      f.store.groups.save({ ...delivery, source: "agent-mention" });
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.deliveries("g")[0].state).toBe("unknown");
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(1);
    f.service.groups.tick();
    await flush();
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(1);
  });
  it("releases a confirmed remote rejection without a duplicate queued execution", async () => {
    const f = await remoteSetup();
    vi.mocked(f.service.remotes.mutateRuntime).mockImplementationOnce(
      async (hostId, instanceId, requestId, action, _body, _binding, beforeDispatch) => {
        beforeDispatch?.();
        const operation: RemoteMutation = {
          hostId,
          instanceId,
          requestId,
          action,
          target: "target",
          requestHash: "a".repeat(64),
          state: "rejected",
          createdAt: "now",
          updatedAt: "now",
        };
        f.journals.set(requestId, operation);
        return { operation, state: f.state };
      },
    );
    await f.post("/groups/g/messages", { id: "remote-rejected-budget", text: "rejected", mentions: ["remote-member"] });
    for (const delivery of f.store.groups.deliveries("g"))
      f.store.groups.save({ ...delivery, source: "agent-mention" });
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.deliveries("g")[0].state).toBe("failed");
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(0);
    expect(f.store.groups.roundSlot(f.store.groups.deliveries("g")[0].id)?.state).toBe("released");
  });
  it("records scoped tool actions once, rejects content conflicts without fault, drains after completion and revokes the attempt", async () => {
    const f = await setup();
    await f.create();
    f.service.createAgent({ id: "b", engine: "codex" });
    configureFixtureAgent(f.service, "b");
    // Second local member, with a genuinely separate native conversation.
    f.service.createConversation({ id: "other-group-conv", agentId: "b", cwd: f.dir });
    f.store.groups.addMember({
      id: "other",
      groupId: "g",
      agentId: "b",
      conversationId: "other-group-conv",
      completedThrough: 0,
    });
    await f.message("source");
    f.service.groups.tick();
    await flush();
    const native = f.service.groupTools.compose(f.starts[0].request, {}, []),
      server = native.mcpServers.cwb_internal_group;
    if (server.transport !== "http") throw new Error("Expected HTTP");
    const rpc = async (method: string, params: unknown = {}) => {
      const response = await fetch(server.url, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      return { status: response.status, body: await response.json().catch(() => undefined) };
    };
    expect((await rpc("initialize", { protocolVersion: "2099-01-01" })).body.result.protocolVersion).toBe("2025-11-25");
    const action = {
      name: "send_to_members",
      arguments: { requestId: "stable", text: "please check", memberIds: ["other"], quoteMessageId: "source" },
    };
    for (const [patch, field] of [
      [{ requestId: "private-marker!" }, "requestId"],
      [{ memberIds: ["other", "other"] }, "memberIds"],
      [{ text: "密".repeat(22000) }, "text"],
    ] as const) {
      const { body } = await rpc("tools/call", { ...action, arguments: { ...action.arguments, ...patch } });
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toContain(field);
      expect(body.result.content[0].text).not.toContain("private-marker");
    }
    await f.message("later-unread", []);
    expect(
      (
        await rpc("tools/call", {
          ...action,
          arguments: { ...action.arguments, quoteMessageId: "later-unread" },
        })
      ).body.result.isError,
    ).toBe(true);
    expect((await rpc("tools/call", action)).body.result.isError).toBe(false);
    expect((await rpc("tools/call", action)).body.result.isError).toBe(false);
    expect(
      (await rpc("tools/call", { ...action, arguments: { ...action.arguments, text: "changed" } })).body.result.isError,
    ).toBe(true);
    expect(f.service.health().healthy).toBe(true);
    expect(
      (await rpc("tools/call", { ...action, arguments: { ...action.arguments, requestId: "second" } })).body.result
        .isError,
    ).toBe(false);
    expect(f.store.groups.pendingOutbox()).toHaveLength(0);
    const publications = f.store.groups.messages("g").filter((message) => message.text === "please check");
    expect(publications).toHaveLength(2);
    for (const message of publications) {
      expect(
        f.store.groups.deliveries("g").filter((delivery) => delivery.triggerMessageId === message.id),
      ).toMatchObject([{ memberId: "other" }]);
    }
    expect(
      (
        await rpc("tools/call", {
          name: "receipt",
          arguments: { requestId: "stable" },
        })
      ).body.result.content[0].text,
    ).toContain('"status":"published"');
    const unauthorized = await fetch(server.url, {
      method: "POST",
      headers: { ...server.headers, Origin: "https://example.com" },
      body: "{}",
    });
    expect(unauthorized.status).toBe(403);
    expect((await fetch(server.url, { headers: server.headers })).status).toBe(405);
    expect(
      (
        await fetch(server.url, {
          method: "POST",
          headers: { ...server.headers, "mcp-protocol-version": "2099-01-01" },
          body: "{}",
        })
      ).status,
    ).toBe(400);
    expect(
      (await fetch(server.url, { method: "POST", headers: server.headers, body: "x".repeat(128001) })).status,
    ).toBe(413);
    f.starts[0].resolve({ output: "done" });
    await flush();
    expect((await rpc("tools/list")).status).toBe(401);
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.pendingOutbox()).toHaveLength(0);
    expect(f.store.groups.messages("g").filter((message) => message.text === "please check")).toHaveLength(2);
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(1);
    expect(f.service.health().healthy).toBe(true);
  });
  it("persists tool preparation rejection before native launch and lets the group reach a terminal state", async () => {
    const f = await setup();
    await f.create();
    await f.message("prepare-rejected");
    vi.spyOn(f.service.groupTools, "prepare").mockImplementation(() => {
      throw new Error("invalid scoped context");
    });
    f.service.groups.tick();
    await flush();
    f.service.groups.tick();
    const delivery = f.store.groups.deliveries("g")[0];
    expect(f.starts).toHaveLength(0);
    expect(f.store.execution(delivery.executionId)?.status).toBe("failed");
    expect(delivery.state).toBe("failed");
    expect(f.service.health().healthy).toBe(true);
  });

  it.each([false, true])(
    "drains a remote source while paused and retries a lost ACK without importing twice (all: %s)",
    async (all) => {
      const f = await remoteSetup();
      if (all) {
        vi.mocked(f.service.remotes.groupBinding).mockImplementation(async () => ({
          ...f.binding(),
          supportsGroupMentionAll: true,
        }));
        f.service.groups.configureRouting("g", f.store.groups.group("g")!.revision, "assistant", "remote-member");
      }
      await f.post("/groups/g/messages", { id: "remote-source", text: "send", mentions: ["remote-member"] });
      f.service.groups.tick();
      await flush();
      await flush();
      const source = f.store.groups.deliveries("g")[0],
        member = f.store.groups.member("remote-member")!;
      expect(source.toolContext?.canMentionAll).toBe(all ? true : undefined);
      const entry: import("@cwb/runtime-core").GroupOutboxEntry = {
        id: randomUUID(),
        bindingId: member.remote!.bindingId,
        dataId: member.remote!.dataId!,
        coordinatorId: f.store.groups.identity(),
        groupId: "g",
        memberId: member.id,
        executionId: source.executionId,
        attempt: 1,
        requestId: "remote-tool",
        context: source.toolContext!,
        kind: "send",
        text: "remote delegated",
        memberIds: all ? [] : ["m"],
        ...(all ? { all: true } : {}),
        requestHash: requestHash({
          kind: "send",
          text: "remote delegated",
          memberIds: all ? [] : ["m"],
          ...(all ? { all: true } : {}),
        }),
        acknowledged: false,
        createdAt: new Date().toISOString(),
      };
      vi.mocked(f.service.remotes.groupOutbox).mockResolvedValue({
        binding: f.binding(),
        entries: [entry],
        more: false,
      });
      const ack = vi
        .spyOn(f.service.remotes, "acknowledgeGroupOutbox")
        .mockRejectedValueOnce(new RemoteError("lost ACK", 502))
        .mockResolvedValue({ ...entry, acknowledged: true, publication: { state: "published" } });
      await f.service.groups.pause("g", f.service.groups.snapshot("g").group.revision, true);
      f.service.groups.tick();
      await flush();
      await flush();
      expect(f.store.groups.messages("g").filter((m) => m.id === entry.id)).toHaveLength(1);
      expect(f.store.groups.member(member.id)?.remote?.outboxError).toBe("lost ACK");
      expect(f.starts).toHaveLength(0);
      expect(
        f.store.groups
          .deliveries("g")
          .filter(({ triggerMessageId }) => triggerMessageId === entry.id)
          .map(({ memberId }) => memberId),
      ).toEqual(["m"]);
      if (all) {
        f.service.createAgent({ id: "later", engine: "codex" });
        configureFixtureAgent(f.service, "later");
        f.service.createConversation({ id: "later-group-conv", agentId: "later", cwd: f.dir });
        f.store.groups.addMember({
          id: "later",
          groupId: "g",
          agentId: "later",
          conversationId: "later-group-conv",
          completedThrough: 0,
        });
      }
      f.service.groups.tick();
      await flush();
      await flush();
      expect(ack.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(ack.mock.calls.every((call) => call[5]?.state === "published")).toBe(true);
      expect(f.store.groups.messages("g").filter((m) => m.id === entry.id)).toHaveLength(1);
      expect(f.store.groups.member(member.id)?.remote?.outboxError).toBeUndefined();
      expect(
        f.store.groups
          .deliveries("g")
          .filter(({ triggerMessageId }) => triggerMessageId === entry.id)
          .map(({ memberId }) => memberId),
      ).toEqual(["m"]);
      await f.service.groups.pause("g", f.service.groups.snapshot("g").group.revision, false);
      f.service.groups.tick();
      await flush();
      expect(f.starts).toHaveLength(1);
    },
  );
  it("summarizes direct success and failure once in the original assistant despite a follow-up and pending indirect help", async () => {
    const f = await setup();
    await f.create();
    for (const [id, alias] of [
      ["b", "First target"],
      ["c", "Next assistant"],
      ["d", "Indirect helper"],
    ]) {
      f.service.createAgent({ id, engine: "codex", name: alias });
      configureFixtureAgent(f.service, id);
      const response = await f.post("/groups/g/membership", {
        action: "add",
        expectedRevision: f.store.groups.group("g")!.revision,
        id,
        agentId: id,
        conversationId: `group-${id}`,
        cwd: f.dir,
      });
      expect(response.statusCode).toBe(200);
    }
    const routing = async (assistantMemberId: string) =>
      f.post("/groups/g/routing", {
        mode: "assistant",
        assistantMemberId,
        expectedRevision: f.store.groups.group("g")!.revision,
      });
    expect((await routing("m")).statusCode).toBe(200);
    await f.message("original-task", []);
    f.service.groups.tick();
    await flush();
    const rpc = await groupMcp(f.service, f.starts[0].request);
    const action = {
      name: "dispatch",
      arguments: { requestId: "summary-request", memberIds: ["b", "c"], summarize: true },
    };
    const receipt = JSON.parse((await rpc("tools/call", action)).content[0].text);
    expect(receipt).toMatchObject({ status: "published", summarize: true });
    expect(JSON.parse((await rpc("tools/call", action)).content[0].text).id).toBe(receipt.id);
    expect((await rpc("tools/call", { ...action, arguments: { ...action.arguments, summarize: false } })).isError).toBe(
      true,
    );
    expect(f.service.groups.snapshot("g").summaries).toEqual([{ dispatchMessageId: receipt.id, state: "waiting" }]);
    f.starts[0].resolve({ output: "delegated" });
    await flush();
    f.service.groups.tick();
    await flush();
    const first = f.starts.find(({ request }) => request.conversation.id === "group-b")!;
    const second = f.starts.find(({ request }) => request.conversation.id === "group-c")!;
    const directRpc = await groupMcp(f.service, first.request);
    expect(
      (
        await directRpc("tools/call", {
          name: "send_to_members",
          arguments: { requestId: "indirect", memberIds: ["d"], text: "please reproduce" },
        })
      ).isError,
    ).toBe(false);
    const question = await f.post("/groups/g/messages", {
      id: "progress",
      text: "how far did we get?",
      mentions: ["m"],
    });
    expect(question.statusCode).toBe(200);
    expect((await routing("c")).statusCode).toBe(200);
    f.service.groups.tick();
    await flush();
    const followup = f.starts.find(({ request }) => request.execution.input.includes("how far did we get?"))!;
    followup.resolve({ output: "still waiting" });
    await flush();
    expect(f.starts.some(({ request }) => request.conversation.id === "group-d")).toBe(true);
    first.resolve({ output: "asked helper; verification pending" });
    await flush();
    f.service.groups.tick();
    expect(f.service.groups.snapshot("g").summaries?.[0].state).toBe("waiting");
    f.store.bindNativeTurn(second.request.execution.id, "direct-native-turn");
    second.reject(new EngineOutcomeUnknown("unknown direct result"));
    await flush();
    f.service.groups.tick();
    f.service.groups.tick();
    const pendingDirect = f.store.groups.deliveryForExecution(second.request.execution.id);
    expect(pendingDirect?.state).toBe("unknown");
    expect(f.service.groups.snapshot("g").summaries?.[0].state).toBe("waiting");
    f.observeNative({ status: "failed" });
    expect((await f.service.reconcile(second.request.execution.id)).status).toBe("failed");
    await f.service.groups.pause("g", f.store.groups.group("g")!.revision, true);
    f.service.groups.tick();
    f.service.groups.tick();
    const summary = f.service.groups.snapshot("g").summaries?.[0];
    expect(summary).toMatchObject({ state: "pending", reason: "群已暂停。" });
    const frozen = f.store.groups.deliveries("g").find(({ source }) => source === "assistant-summary")!;
    expect(frozen.conversationId).toBe("group-conv");
    const input = JSON.parse(frozen.input!);
    expect(input.originalTask).toMatchObject({ id: "original-task", text: "text-original-task" });
    expect(input.summary.directTargets).toMatchObject([
      { memberId: "b", state: "completed", reply: { text: "asked helper; verification pending" } },
      { memberId: "c", state: "failed" },
    ]);
    await f.message("after-cutoff", ["d"]);
    const db = new SqliteDatabase(join(f.dir, "runtime.sqlite"));
    try {
      const value = f.store.groups.group("g")!;
      db.db.prepare("UPDATE runtime_groups SET payload=? WHERE id='g'").run(
        JSON.stringify({
          ...value,
          rounds: { ...value.rounds, used: 50, limitPaused: true },
        }),
      );
    } finally {
      db.close();
    }
    await f.service.groups.pause("g", f.store.groups.group("g")!.revision, false);
    f.service.groups.tick();
    await flush();
    expect(f.service.groups.snapshot("g").summaries?.[0]).toMatchObject({
      state: "pending",
      reason: "群达到自动回合上限。",
    });
    expect(f.store.execution(frozen.executionId)).toBeUndefined();
    f.service.groups.continue("g", f.store.groups.group("g")!.revision);
    f.service.groups.tick();
    await flush();
    const turn = f.starts.find(({ request }) => request.execution.id === frozen.executionId)!;
    expect(turn.request.execution.input).toBe(frozen.input);
    expect(turn.request.execution.input).not.toContain("after-cutoff");
    const summaryRpc = await groupMcp(f.service, turn.request);
    expect((await summaryRpc("tools/list")).tools.map(({ name }: { name: string }) => name)).not.toContain(
      "send_to_members",
    );
    turn.reject(new EngineFailure("proven safe summary startup failure", true));
    await flush();
    const attempts = f.starts.filter(({ request }) => request.execution.id === frozen.executionId);
    expect(attempts.map(({ request }) => request.execution.attempts)).toEqual([1, 2]);
    expect(attempts[1].request.execution.input).toBe(frozen.input);
    f.store.bindNativeTurn(frozen.executionId, "summary-native-turn");
    attempts[1].reject(new EngineOutcomeUnknown("summary result uncertain"));
    await flush();
    f.service.groups.tick();
    f.service.groups.tick();
    expect(f.service.groups.snapshot("g").summaries?.[0].state).toBe("unknown");
    expect(f.starts.filter(({ request }) => request.execution.id === frozen.executionId)).toHaveLength(2);
    expect(f.store.groups.replyForDelivery(frozen.id)).toBeUndefined();
    f.observeNative({ status: "completed", output: "Summary once: still pending verification." });
    expect((await f.service.reconcile(frozen.executionId)).status).toBe("completed");
    f.service.groups.tick();
    f.service.groups.tick();
    const status = f.service.groups.snapshot("g").summaries?.[0];
    expect(status).toMatchObject({ state: "completed", replyMessageId: expect.any(String) });
    expect(status?.reason).toBeUndefined();
    expect(f.store.groups.message(status!.replyMessageId!)).toMatchObject({ deliveryId: frozen.id, mentions: [] });
    expect(
      f.store.groups.deliveries("g").filter(({ triggerMessageId }) => triggerMessageId === status?.replyMessageId),
    ).toEqual([]);
    const reopened = new RuntimeStorage(join(f.dir, "runtime.sqlite"));
    try {
      expect(reopened.groups.groupSummaries("g")).toMatchObject([{ state: "scheduled", deliveryId: frozen.id }]);
      expect(reopened.groups.waitingSummaries()).toHaveLength(0);
      expect(reopened.groups.replyForDelivery(frozen.id)?.id).toBe(status?.replyMessageId);
    } finally {
      reopened.close();
    }
  });

  it.each(["move", "remove"] as const)(
    "records no automatic summary when the original assistant members %s",
    async (kind) => {
      const f = await setup();
      await f.create();
      f.service.createAgent({ id: "b", engine: "codex", name: "Peer" });
      configureFixtureAgent(f.service, "b");
      await f.post("/groups/g/membership", {
        action: "add",
        expectedRevision: 1,
        id: "b",
        agentId: "b",
        conversationId: "group-b",
        cwd: f.dir,
      });
      await f.post("/groups/g/routing", {
        mode: "assistant",
        assistantMemberId: "m",
        expectedRevision: f.store.groups.group("g")!.revision,
      });
      await f.message("original", []);
      f.service.groups.tick();
      await flush();
      const rpc = await groupMcp(f.service, f.starts[0].request);
      expect(
        (
          await rpc("tools/call", {
            name: "dispatch",
            arguments: { requestId: "summary", memberIds: ["b"], summarize: true },
          })
        ).isError,
      ).toBe(false);
      await f.service.groups.pause("g", f.store.groups.group("g")!.revision, true);
      const next = join(f.dir, "next directory");
      await (await import("node:fs/promises")).mkdir(next);
      const response = await f.post("/groups/g/membership", {
        memberId: "m",
        expectedRevision: f.store.groups.group("g")!.revision,
        ...(kind === "move" ? { action: "move", conversationId: "next", cwd: next } : { action: "remove" }),
      });
      expect(response.statusCode, response.body).toBe(200);
      f.service.groups.tick();
      expect(f.service.groups.snapshot("g").summaries).toMatchObject([
        {
          state: "skipped",
          reason: kind === "move" ? "原助理成员已更换会话。" : "原助理成员已离群。",
        },
      ]);
      expect(f.store.groups.deliveries("g").filter(({ source }) => source === "assistant-summary")).toEqual([]);
    },
  );

  it("freezes assistant routing and dispatches an old trigger with an explicit reference after the target advanced", async () => {
    const f = await setup();
    await f.create();
    f.service.createAgent({ id: "b", engine: "codex" });
    configureFixtureAgent(f.service, "b");
    f.service.createConversation({ id: "target", agentId: "b", cwd: f.dir });
    f.store.groups.addMember({
      id: "other",
      groupId: "g",
      agentId: "b",
      conversationId: "target",
      completedThrough: 0,
    });
    let group = f.service.groups.snapshot("g").group;
    expect(
      (
        await f.post("/groups/g/routing", {
          expectedRevision: group.revision,
          mode: "assistant",
          assistantMemberId: "foreign",
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await f.post("/groups/g/routing", {
          expectedRevision: group.revision,
          mode: "assistant",
          assistantMemberId: "m",
        })
      ).statusCode,
    ).toBe(200);
    await f.message("original", []);
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.messages("g").find((message) => message.author === "user")?.routing).toEqual({
      mode: "assistant",
      assistantMemberId: "m",
    });
    const router = f.starts[0];
    expect(f.store.groups.deliveries("g")[0].source).toBe("assistant-router");
    const native = f.service.groupTools.compose(router.request, {}, []),
      server = native.mcpServers.cwb_internal_group;
    if (server.transport !== "http") throw new Error("Expected HTTP");
    const rpc = async (method: string, params: unknown = {}) => {
      const response = await fetch(server.url, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      return response.json();
    };
    await rpc("initialize", { protocolVersion: "2025-11-25" });
    expect((await rpc("tools/list")).result.tools.some((tool: { name: string }) => tool.name === "dispatch")).toBe(
      true,
    );
    await f.message("later", ["other"]);
    f.service.groups.tick();
    await flush();
    f.starts[1].resolve({ output: "later answered" });
    await flush();
    f.service.groups.tick();
    const before = f.store.groups.member("other")!.completedThrough;
    group = f.service.groups.snapshot("g").group;
    await f.post("/groups/g/routing", { expectedRevision: group.revision, mode: "mentions" });
    const action = { name: "dispatch", arguments: { requestId: "decision", memberIds: ["other"] } };
    expect((await rpc("tools/call", action)).result.isError).toBe(false);
    expect((await rpc("tools/call", action)).result.isError).toBe(false);
    expect(
      (await rpc("tools/call", { ...action, arguments: { ...action.arguments, requestId: "another" } })).result.isError,
    ).toBe(true);
    f.service.groups.tick();
    await flush();
    expect(f.starts).toHaveLength(3);
    const input = JSON.parse(f.starts[2].request.execution.input);
    expect(
      input.messages.some(
        (message: { text: string }) =>
          message.text.includes('"sourceMessageId":"original"') && message.text.includes("text-original"),
      ),
    ).toBe(true);
    expect(f.store.groups.member("other")!.completedThrough).toBe(before);
    f.starts[2].resolve({ output: "delegated answered" });
    router.resolve({ output: "routed" });
    await flush();
    f.service.groups.tick();
    await flush();
    expect(f.store.groups.member("other")!.completedThrough).toBeGreaterThan(before);
    expect(f.starts).toHaveLength(3); // Neither ordinary final reawakens the assistant.
    expect(f.service.groups.snapshot("g").group.rounds?.used).toBe(1);
    expect(f.service.health().healthy).toBe(true);
  });

  it("revokes a capability while an HTTP body is still parsing without faulting healthy storage", async () => {
    const f = await setup();
    await f.create();
    await f.message("cancel-parse");
    f.service.groups.tick();
    await flush();
    const start = f.starts[0],
      native = f.service.groupTools.compose(start.request, {}, []),
      server = native.mcpServers.cwb_internal_group;
    if (server.transport !== "http") throw new Error("Expected HTTP");
    await fetch(server.url, {
      method: "POST",
      headers: { ...server.headers, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-11-25" } }),
    });
    let entered!: () => void;
    const received = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const original = f.store.execution.bind(f.store);
    vi.spyOn(f.store, "execution").mockImplementation((id) => {
      if (id === start.request.execution.id) entered();
      return original(id);
    });
    let request!: ReturnType<typeof httpRequest>;
    const response = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      request = httpRequest(
        server.url,
        { method: "POST", headers: { ...server.headers, "content-type": "application/json" } },
        (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            body += chunk;
          });
          response.on("end", () => resolve({ status: response.statusCode!, body: JSON.parse(body) }));
        },
      );
      request.on("error", reject);
      request.write('{"jsonrpc":"2.0",');
    });
    await received;
    await f.service.cancel(start.request.execution.id);
    request.end('"id":1,"method":"tools/call","params":{"name":"roster","arguments":{}}}');
    const result = await response;
    expect(result.status).toBe(200);
    expect((result.body as { result: { isError: boolean } }).result.isError).toBe(true);
    expect(f.store.groups.pendingOutbox()).toHaveLength(0);
    expect(f.service.health().healthy).toBe(true);
  });
  it("keeps a queued routing snapshot after mode changes and allows direct assistant answers", async () => {
    const f = await setup();
    await f.create();
    let group = f.service.groups.snapshot("g").group;
    await f.service.groups.pause("g", group.revision, true);
    group = f.service.groups.snapshot("g").group;
    f.service.groups.configureRouting("g", group.revision, "assistant", "m");
    await f.message("queued-router", []);
    group = f.service.groups.snapshot("g").group;
    f.service.groups.configureRouting("g", group.revision, "mentions");
    await f.message("plain", []);
    group = f.service.groups.snapshot("g").group;
    await f.service.groups.pause("g", group.revision, false);
    f.service.groups.tick();
    await flush();
    expect(f.starts).toHaveLength(1);
    expect(f.store.groups.deliveries("g")[0].purpose).toBe("router");
    f.starts[0].resolve({ output: "direct assistant answer" });
    await flush();
    f.service.groups.tick();
    expect(f.store.groups.messages("g").filter((message) => message.text === "direct assistant answer")).toHaveLength(
      1,
    );
    expect(f.starts).toHaveLength(1);
    await f.message("explicit");
    f.service.groups.tick();
    await flush();
    const native = f.service.groupTools.compose(f.starts[1].request, {}, []),
      server = native.mcpServers.cwb_internal_group;
    if (server.transport !== "http") throw new Error("Expected HTTP");
    const rpc = async (method: string, params: unknown = {}) =>
      (
        await fetch(server.url, {
          method: "POST",
          headers: { ...server.headers, "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        })
      ).json();
    await rpc("initialize", { protocolVersion: "2025-11-25" });
    expect((await rpc("tools/list")).result.tools.some((tool: { name: string }) => tool.name === "dispatch")).toBe(
      false,
    );
  });
  it("projects every dedicated group/worker conversation as read-only in snapshots and live/replayed events and refuses cron binding", async () => {
    const f = await setup(),
      events: import("@cwb/runtime-core").RuntimeEventEnvelope[] = [];
    f.service.subscribe((event) => events.push(event));
    await f.create();
    f.service.groupWorkers.create({
      id: "worker-binding",
      coordinatorId: "other-coordinator",
      groupId: "foreign-group",
      memberId: "worker-member",
      agentId: "a",
      conversationId: "worker-conversation",
      cwd: f.dir,
    });
    const headers = { authorization: "Bearer group-test-token-at-least-thirty-two-characters" };
    const snapshot = (await f.app.inject({ method: "GET", url: "/snapshot", headers })).json();
    expect(
      snapshot.conversations.find((conversation: { id: string }) => conversation.id === "private").purpose,
    ).toBeUndefined();
    expect(
      snapshot.conversations.find((conversation: { id: string }) => conversation.id === "group-conv").purpose,
    ).toEqual({ kind: "group-member", groupId: "g", memberId: "m" });
    expect(
      snapshot.conversations.find((conversation: { id: string }) => conversation.id === "worker-conversation").purpose,
    ).toEqual({ kind: "group-worker", groupId: "foreign-group", memberId: "worker-member" });
    for (const id of ["group-conv", "worker-conversation"]) {
      const live = events.find(
        ({ event }) => event.type === "conversation.created" && event.conversation.id === id,
      )!.event;
      if (live.type !== "conversation.created") throw new Error("Unexpected event");
      expect(live.conversation.purpose).toBeDefined();
      const raw = f.store.conversations().find((conversation) => conversation.id === id)!;
      f.store.updateConversation({ ...raw, title: "updated" });
      const replay = (await f.app.inject({ method: "GET", url: "/events?after=0", headers })).json().events;
      expect(
        replay
          .filter(
            ({ event }: import("@cwb/runtime-core").RuntimeEventEnvelope) =>
              (event.type === "conversation.created" || event.type === "conversation.updated") &&
              event.conversation.id === id,
          )
          .every(
            ({ event }: { event: { conversation: import("@cwb/runtime-core").Conversation } }) =>
              !!event.conversation.purpose,
          ),
      ).toBe(true);
      expect(
        (
          await f.post("/cron/plans", {
            id: "cron-" + id,
            name: "bad group cron",
            expression: "0 9 * * *",
            action: { type: "agent.message", payload: { conversationId: id, input: "bypass" } },
          })
        ).statusCode,
      ).toBe(409);
    }
    expect(f.service.health().healthy).toBe(true);
  });
});

it("keeps local member identity through renames and directory changes, and prevents rejoin from inheriting old work", async () => {
  const f = await setup();
  const { mkdir } = await import("node:fs/promises");
  const newCwd = join(f.dir, "new directory");
  await mkdir(newCwd);
  const membership = (input: object) =>
    f.post("/groups/g/membership", {
      ...input,
      expectedRevision: f.store.groups.group("g")!.revision,
    });
  const create = await f.create();
  expect(create.statusCode).toBe(201);
  expect(f.store.groups.messages("g")).toMatchObject([{ author: "system" }]);
  await f.message("first");
  f.service.groups.tick();
  await flush();
  expect(f.starts[0].request.conversation.cwd).toBe(f.dir);
  f.starts[0].resolve({ output: "original signature" });
  await flush();
  f.service.groups.tick();
  const authorName = f.store.groups.messages("g").find((message) => message.text === "original signature")?.authorName;
  await f.message("old-binding");
  const renamed = await membership({ action: "edit", memberId: "m", alias: "新名字", duty: "检查结果", paused: false });
  expect(renamed.statusCode, renamed.body).toBe(200);
  expect(f.store.groups.messages("g").find((message) => message.text === "original signature")?.authorName).toBe(
    authorName,
  );
  expect(f.store.groups.messages("g")).toEqual(
    expect.arrayContaining([expect.objectContaining({ author: "system", text: `${authorName} 更名为 新名字。` })]),
  );
  expect(f.store.groups.deliveries("g")).toHaveLength(2);

  const timestamp = new Date().toISOString();
  f.store.createCronPlan({
    id: "old-plan",
    name: "old plan",
    createdAt: timestamp,
    updatedAt: timestamp,
    enabled: true,
    expression: "0 * * * *",
    revision: 1,
    nextDue: timestamp,
    cursorTimezone: "UTC",
    action: { type: "agent.message", payload: { conversationId: "group-conv", input: "old scheduled task" } },
  });
  const moved = await membership({ action: "move", memberId: "m", conversationId: "next-conv", cwd: newCwd });
  expect(moved.statusCode, moved.body).toBe(200);
  expect(moved.json().members[0]).toMatchObject({ id: "m", conversationId: "next-conv", alias: "新名字" });
  expect(f.store.cronPlans()).toMatchObject([
    { id: "old-plan", enabled: false, action: { payload: { conversationId: "group-conv" } } },
  ]);
  await f.message("new-binding");
  f.service.groups.tick();
  await flush();
  expect(f.starts[1].request.conversation.cwd).toBe(f.dir);
  f.starts[1].resolve({ output: "returned from old" });
  await flush();
  f.service.groups.tick();
  await flush();
  expect(f.starts[2].request.conversation.cwd).toBe(newCwd);
  const next = JSON.parse(f.starts[2].request.execution.input);
  expect(next.messages.map((message: { id: string }) => message.id)).toContain("new-binding");
  expect(next.messages.map((message: { id: string }) => message.id)).not.toContain("old-binding");
  expect(f.store.groups.messages("g")).toEqual(
    expect.arrayContaining([expect.objectContaining({ text: "returned from old", authorCwd: f.dir, memberId: "m" })]),
  );

  await f.message("must-cancel");
  const group = f.store.groups.group("g")!;
  await f.post("/groups/g/routing", { mode: "assistant", assistantMemberId: "m", expectedRevision: group.revision });
  const removed = await membership({ action: "remove", memberId: "m" });
  expect(removed.statusCode, removed.body).toBe(200);
  expect(removed.json()).toMatchObject({
    group: { mode: "mentions" },
    members: [],
    formerMembers: [{ id: "m", alias: "新名字" }],
  });
  expect(f.store.groups.deliveries("g").find((delivery) => delivery.triggerMessageId === "must-cancel")?.state).toBe(
    "cancelled",
  );
  const rejoined = await membership({
    action: "add",
    id: "m-new",
    agentId: "a",
    conversationId: "brand-new",
    cwd: f.dir,
    alias: "新名字",
  });
  expect(rejoined.statusCode, rejoined.body).toBe(200);
  expect(rejoined.json().members).toMatchObject([{ id: "m-new", conversationId: "brand-new" }]);
  expect((await f.message("wrong-target")).statusCode).toBe(400);
  expect(f.store.groups.message("wrong-target")).toBeUndefined();
  f.starts[2].resolve({ output: "finished after leaving" });
  await flush();
  f.service.groups.tick();
  await f.message("new-only", ["m-new"]);
  f.service.groups.tick();
  await flush();
  expect(f.starts[3].request.conversation.id).toBe("brand-new");
  expect(f.store.groups.messages("g")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: "finished after leaving", authorCwd: newCwd, memberId: "m" }),
    ]),
  );
});

it("keeps local Cron bound to the original member, permits explicit copy after move, and rejects rejoin copy", async () => {
  const f = await setup();
  expect((await f.create()).statusCode).toBe(201);
  const membership = (input: object) =>
    f.post("/groups/g/membership", {
      ...input,
      expectedRevision: f.service.groups.snapshot("g").group.revision,
    });
  const plan = f.service.cron.create(
    {
      id: "bound-plan",
      name: "Old plan",
      localAt: "2031-12-09T10:00",
      action: { type: "agent.message", payload: { conversationId: "group-conv", input: "private planned task" } },
    },
    true,
  );
  await f.service.groups.pause("g", f.service.groups.snapshot("g").group.revision, true);
  f.service.cron.start();
  const original = f.service.cron.runNow(plan.id, "old-run");
  f.service.groups.tick();
  await vi.waitFor(() => expect(f.starts[0]?.request.execution.id).toBe(original.executionId));
  const newCwd = join(f.dir, "new");
  await mkdir(newCwd);
  expect((await membership({ action: "move", memberId: "m", conversationId: "moved", cwd: newCwd })).statusCode).toBe(
    200,
  );
  expect(f.store.cronPlans()[0]).toMatchObject({ id: plan.id, enabled: false });
  expect(() => f.service.cron.setEnabled(plan.id, true)).toThrow(/冻结|更换目录/);
  expect(f.starts[0]?.request.conversation.cwd).toBe(f.dir);
  f.starts[0]?.resolve({ output: "original result" });
  await vi.waitFor(() => {
    f.service.groups.tick();
    expect(f.store.groups.messages("g").at(-1)).toMatchObject({
      author: "member",
      memberId: "m",
      authorCwd: f.dir,
      text: "original result",
    });
  });
  const movedExecution = { ...f.store.execution(original.executionId)!, conversationId: "moved" };
  expect(f.service.cronManagement.call(movedExecution, "cron_copy", { sourceId: plan.id, id: "copied" })).toMatchObject(
    {
      enabled: true,
      action: { payload: { conversationId: "moved" } },
    },
  );
  expect((await membership({ action: "remove", memberId: "m" })).statusCode).toBe(200);
  expect(
    (await membership({ action: "add", id: "rejoined", agentId: "a", conversationId: "rejoined-chat", cwd: newCwd }))
      .statusCode,
  ).toBe(200);
  expect(() =>
    f.service.cronManagement.call({ ...movedExecution, conversationId: "rejoined-chat" }, "cron_copy", {
      sourceId: plan.id,
      id: "bad-copy",
    }),
  ).toThrow("同一成员");
});

it("projects public sidebar data and persists independent, monotonic preferences", async () => {
  const f = await setup();
  expect((await f.create()).statusCode).toBe(201);
  expect((await f.post("/groups", { id: "other", name: "另一个群", members: [] })).statusCode).toBe(201);
  const first = f.store.groups.system("g", "一条通知");
  const unrelated = f.store.groups.system("other", "其他群通知");
  const last = f.store.groups.post(
    {
      id: "sidebar-message",
      groupId: "g",
      author: "member",
      memberId: "m",
      authorCwd: "/private-marker",
      text: "公开内容".repeat(70),
      mentions: [],
      createdAt: "2026-12-28T01:00:00Z",
    },
    [],
  );
  const get = () =>
    f.app.inject({ method: "GET", url: "/groups/sidebar", headers: { authorization: `Bearer ${f.token}` } });
  const patch = (body: object) => f.post("/groups/g/sidebar-preferences", body);
  expect((await get()).json().find(({ group }: { group: { id: string } }) => group.id === "g").unread).toBe(1);
  expect((await get()).json().find(({ group }: { group: { id: string } }) => group.id === "other").unread).toBe(0);
  expect((await patch({ muted: "true" })).statusCode).toBe(400);
  expect((await patch({ muted: true, revision: 1 })).statusCode).toBe(400);
  expect((await patch({ readThrough: unrelated.sequence })).statusCode).toBe(400);
  const revision = f.service.groups.snapshot("g").group.revision;
  expect((await patch({ pinned: true, muted: true, archived: true })).statusCode).toBe(200);
  expect((await patch({ readThrough: last.sequence })).statusCode).toBe(200);
  expect((await patch({ readThrough: first.sequence })).statusCode).toBe(200);

  const response = await get();
  expect(response.statusCode).toBe(200);
  const row = response.json().find(({ group }: { group: { id: string } }) => group.id === "g");
  expect(row).toMatchObject({
    group: { revision },
    preferences: { pinned: true, muted: true, archived: true, readThrough: last.sequence },
    unread: 0,
    latest: { sequence: last.sequence, author: "member", createdAt: last.createdAt },
    members: [{ agentId: "a" }],
  });
  expect(row.latest.text.length).toBeLessThan(last.text.length);
  expect(response.body).not.toContain("/private-marker");
  expect(response.body).not.toContain("group-conv");
  const reopened = new RuntimeStorage(join(f.dir, "runtime.sqlite"));
  try {
    expect(reopened.groups.sidebar().find(({ group }) => group.id === "g")?.preferences).toEqual(row.preferences);
  } finally {
    reopened.close();
  }
});

it("saves group name and image atomically, checks conflicts, and projects the image only to the workbench profile and sidebar", async () => {
  const f = await setup();
  expect((await f.create()).statusCode).toBe(201);
  const initial = f.service.groups.snapshot("g");
  const groupRoute = "/groups/g/profile";
  const headers = { authorization: `Bearer ${f.token}` };
  const read = (url = groupRoute) => f.app.inject({ url, headers });
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=";
  const request = { requestId: "profile-1", expectedRevision: initial.group.revision, name: "新的群名称", avatar: png };
  expect((await f.post(groupRoute, { ...request, paused: true })).statusCode).toBe(400);
  expect(
    (await f.post(groupRoute, { ...request, expectedRevision: String(request.expectedRevision) })).statusCode,
  ).toBe(400);
  expect((await f.post(groupRoute, { ...request, avatar: "🐼" })).statusCode).toBe(400);
  expect((await f.post(groupRoute, { ...request, name: " " })).statusCode).toBe(400);

  const accepted = await f.post(groupRoute, request);
  expect(accepted.statusCode).toBe(200);
  expect(accepted.json()).toEqual({
    name: request.name,
    avatar: png,
    lastRequestId: request.requestId,
    revision: request.expectedRevision + 1,
  });
  expect((await f.post(groupRoute, request)).json()).toEqual(accepted.json());
  expect((await f.post(groupRoute, { ...request, name: "another rename" })).statusCode).toBe(409);
  expect((await f.post(groupRoute, { ...request, requestId: "stale" })).statusCode).toBe(409);
  expect((await read()).json()).toEqual(accepted.json());

  const current = f.service.groups.snapshot("g");
  expect(current.group).toEqual({ ...initial.group, name: request.name, revision: initial.group.revision + 1 });
  expect(current.messages).toEqual(initial.messages);
  expect(current.members).toEqual(initial.members);
  expect(JSON.stringify(current)).not.toContain(png);
  expect((await read("/groups/sidebar")).json()[0]).toMatchObject({
    group: { id: "g", name: request.name },
    avatar: png,
  });
  expect((await f.create()).statusCode).toBe(201);

  const reopened = new RuntimeStorage(join(f.dir, "runtime.sqlite"));
  try {
    expect(reopened.groups.profile("g")).toEqual(accepted.json());
  } finally {
    reopened.close();
  }
  const restored = await f.post(groupRoute, {
    ...request,
    requestId: "profile-2",
    expectedRevision: current.group.revision,
    avatar: null,
  });
  expect(restored.statusCode).toBe(200);
  expect(restored.json().avatar).toBeNull();
  expect((await read("/groups/sidebar")).json()[0]).not.toHaveProperty("avatar");
});

it("publishes a knowledge preview, resolves current content by key and proves attachment identity without replay", async () => {
  const f = await setup();
  await f.create();
  const id = randomUUID();
  const marker = "SYNTHETIC PRIVATE GROUP ATTACHMENT";
  const saved = f.service.knowledge.create(id, `# Public title\n${"preview ".repeat(45)}\n${marker}`);
  const posting = { id: "knowledge-attachment", text: "", mentions: ["m"], knowledgeReferences: [`${id}.md`] };
  expect((await f.post("/groups/g/messages", { ...posting, id: "public-only", mentions: [] })).statusCode).toBe(200);
  expect(f.store.groups.deliveries("g")).toHaveLength(0);
  expect(
    (await f.post("/groups/g/messages", { ...posting, knowledgeReferences: [f.dir + "/private.md"] })).statusCode,
  ).toBe(400);
  expect((await f.post("/groups/g/messages", { ...posting, knowledgeReferences: ["unavailable.md"] })).statusCode).toBe(
    409,
  );
  expect(f.store.groups.message(posting.id)).toBeUndefined();
  await f.service.groups.pause("g", f.store.groups.group("g")!.revision, true);
  const published = await f.post("/groups/g/messages", posting);
  expect(published.statusCode, published.body).toBe(200);
  expect(published.json().attachments).toMatchObject([{ kind: "knowledge", title: "Public title" }]);
  expect(published.body).not.toContain(id);
  expect(published.body).not.toContain(marker);
  f.service.knowledge.save(id, saved.hash, "changed after send");
  const proof = await f.post("/groups/g/messages/proof", posting);
  expect(proof.json()).toEqual({ accepted: true });
  expect((await f.post("/groups/g/messages", posting)).json()).toEqual(published.json());
  expect((await f.post("/groups/g/messages", { ...posting, knowledgeReferences: ["different.md"] })).statusCode).toBe(
    409,
  );
  await f.service.groups.pause("g", f.store.groups.group("g")!.revision, false);
  f.service.groups.tick();
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  const execution = f.starts[0]!.request.execution;
  const key = JSON.parse(execution.input).attachmentReferences[0].id;
  expect(key).not.toBe(published.json().attachments[0].id);
  const localAttachments = JSON.parse(execution.input).localAttachments;
  expect(localAttachments).toMatchObject([{ id: key, path: expect.any(String) }]);
  expect(await readFile(localAttachments[0].path, "utf8")).toBe("changed after send");
  const rpc = await groupMcp(f.service, f.starts[0].request);
  const response = await rpc("tools/call", { name: "fetch_attachments", arguments: { attachmentIds: [key] } });
  expect(response.isError).toBe(false);
  const files = JSON.parse(response.content[0].text);
  expect(await readFile(files[0].path, "utf8")).toBe("changed after send");
  expect(
    (await rpc("tools/call", { name: "fetch_attachments", arguments: { attachmentIds: [randomUUID()] } })).isError,
  ).toBe(true);
  for (const url of ["/snapshot", `/executions/${execution.id}`, "/events?after=0"]) {
    const view = await f.app.inject({ url, headers: { authorization: `Bearer ${f.token}` } });
    expect(view.statusCode).toBe(200);
    expect(view.body).not.toContain(marker);
    expect(view.body).not.toContain(localAttachments[0].path);
    expect(view.body).not.toContain("attachmentReferences");
  }
});

it("persists explicit mention positions as display metadata and checks the same positions on replay", async () => {
  const f = await setup();
  await f.create();
  const route = "/groups/g/messages";
  const text = "🙂 @伪装\n@助手 和 @助手";
  const start = text.indexOf("@助手");
  const last = text.lastIndexOf("@助手");
  const first = { memberId: "m", start, end: start + 3 };
  const second = { memberId: "m", start: last, end: last + 3 };
  const input = { id: "explicit-ranges", text, mentions: ["m"], mentionRanges: [first, second] };
  for (const mentionRanges of [
    [second, first],
    [first, first],
    [{ ...first, memberId: "extra" }],
    [{ ...first, start: 1 }],
    [{ ...first, end: text.length + 1 }],
    [{ ...first, end: String(first.end) }],
    [{ ...first, private: true }],
  ])
    expect((await f.post(route, { ...input, mentionRanges })).statusCode).toBe(400);
  expect(f.store.groups.message(input.id)).toBeUndefined();
  const response = await f.post(route, input);
  expect(response.statusCode).toBeLessThan(300);
  expect(response.json().mentionRanges).toEqual(input.mentionRanges);
  expect(f.store.groups.message(input.id)?.mentionRanges).toEqual(input.mentionRanges);
  expect((await f.post(route + "/proof", input)).json()).toEqual({ accepted: true });
  expect((await f.post(route + "/proof", { ...input, mentionRanges: [first] })).statusCode).toBe(409);
  expect((await f.post(route, { ...input, mentionRanges: [first] })).statusCode).toBe(409);
  expect((await f.post(route, input)).json()).toEqual(response.json());
  const old = await f.post(route, { id: "old-format", text, mentions: ["m"] });
  expect(old.json()).not.toHaveProperty("mentionRanges");
  f.service.groups.tick();
  await flush();
  const execution = f.starts.find(({ request }) => request.execution.input.includes(input.id));
  expect(execution).toBeDefined();
  const modelMessage = JSON.parse(execution!.request.execution.input).messages.find(
    ({ id }: { id: string }) => id === input.id,
  );
  expect(modelMessage).toMatchObject({ text, mentions: ["m"] });
  expect(modelMessage).not.toHaveProperty("mentionRanges");
});

it("creates configured group details in one explicit request and rejects changed replays before writing", async () => {
  const f = await setup();
  const avatar =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=";
  const input = {
    id: "configured",
    name: "原子建群",
    members: [{ id: "m-configured", agentId: "a", conversationId: "dedicated-configured", cwd: f.dir }],
    remoteMembers: [],
    assistantMemberId: "m-configured",
    avatar,
  };
  expect((await f.post("/groups", { ...input, assistantMemberId: "other" })).statusCode).toBe(400);
  expect((await f.post("/groups", { ...input, remoteMembers: [{ id: 42 }] })).statusCode).toBe(400);
  expect(f.store.groups.group(input.id)).toBeUndefined();
  expect(f.store.conversation(input.members[0]!.conversationId)).toBeUndefined();
  const result = await f.post("/groups", input);
  expect(result.statusCode).toBe(201);
  expect(result.json().group).toMatchObject({ name: input.name, mode: "assistant", assistantMemberId: "m-configured" });
  expect(f.store.groups.profile(input.id)).toMatchObject({ avatar, revision: 1, lastRequestId: input.id });
  expect(f.store.conversation(input.members[0]!.conversationId)).toBeDefined();
  expect((await f.post("/groups", input)).json()).toEqual(result.json());
  expect((await f.post("/groups", { ...input, assistantMemberId: undefined })).statusCode).toBe(409);
  expect(JSON.parse(result.body)).not.toHaveProperty("avatar");
});

it("keeps archived muted groups hidden while new work and unread replies continue until manual restoration", async () => {
  const f = await setup();
  await f.create();
  f.service.groups.updateSidebar("g", { archived: true, pinned: true, muted: true });
  expect((await f.message("queued-after-archive")).statusCode).toBe(200);
  f.service.groups.tick();
  await flush();
  expect(f.starts).toHaveLength(1);
  f.starts[0]!.resolve({ output: "completed while archived" });
  await vi.waitFor(() => expect(f.service.groups.snapshot("g").deliveries[0]?.state).toBe("completed"));
  expect(f.service.groups.sidebar().find(({ group }) => group.id === "g")).toMatchObject({
    preferences: { archived: true, muted: true, pinned: true, readThrough: 0 },
    unread: 1,
    latest: { author: "member", text: "completed while archived" },
  });
  const state = f.service.groups.snapshot("g").group;
  expect(state.paused).toBe(false);
  const reopened = new RuntimeStorage(join(f.dir, "runtime.sqlite"));
  try {
    expect(reopened.groups.sidebar().find(({ group }) => group.id === "g")?.preferences).toMatchObject({
      archived: true,
      pinned: true,
      muted: true,
    });
  } finally {
    reopened.close();
  }
  f.service.groups.updateSidebar("g", { archived: false });
  expect(f.service.groups.sidebar().find(({ group }) => group.id === "g")).toMatchObject({
    group: state,
    preferences: { archived: false, pinned: true, muted: true },
    unread: 1,
  });
});

it("freezes a human structured all mention without routing literal text or replaying to new members", async () => {
  const f = await setup();
  await f.create();
  expect((await f.post("/groups/g/messages", { id: "literal-all", text: "@所有人", mentions: [] })).statusCode).toBe(
    200,
  );
  expect(f.service.groups.snapshot("g").deliveries).toHaveLength(0);
  f.service.createAgent({ id: "b", engine: "codex" });
  configureFixtureAgent(f.service, "b");
  f.service.createConversation({ id: "extra-group-conv", agentId: "b", cwd: f.dir });
  f.store.groups.addMember({
    id: "all",
    groupId: "g",
    agentId: "b",
    conversationId: "extra-group-conv",
    completedThrough: 0,
  });
  const intent = { id: "structured-all", text: "@所有人", mentions: ["m"], mentionAll: true };
  expect((await f.post("/groups/g/messages", { ...intent, mentionAll: "true" })).statusCode).toBe(400);
  expect((await f.post("/groups/g/messages", intent)).statusCode).toBe(200);
  expect((await f.post("/groups/g/messages", intent)).statusCode).toBe(200);
  expect(
    (await f.post("/groups/g/messages", { id: intent.id, text: intent.text, mentions: intent.mentions })).statusCode,
  ).toBe(409);
  expect(
    f.service.groups
      .snapshot("g")
      .deliveries.filter(({ triggerMessageId }) => triggerMessageId === intent.id)
      .map(({ memberId }) => memberId),
  ).toEqual(["m", "all"]);
});

it("checks the current assistant for all even on a reply and keeps the original request identity", async () => {
  const f = await setup();
  await f.create();
  f.service.createAgent({ id: "b", engine: "codex" });
  configureFixtureAgent(f.service, "b");
  f.service.createConversation({ id: "other-group-conv", agentId: "b", cwd: f.dir });
  f.store.groups.addMember({
    id: "all",
    groupId: "g",
    agentId: "b",
    conversationId: "other-group-conv",
    completedThrough: 0,
  });
  f.service.groups.configureRouting("g", f.store.groups.group("g")!.revision, "assistant", "m");
  expect((await f.message("assistant-reply")).statusCode).toBe(200);
  f.service.groups.tick();
  await flush();
  const rpc = await groupMcp(f.service, f.starts[0]!.request);
  const send = async (requestId: string, all: boolean | undefined = true) => {
    const response = await rpc("tools/call", {
      name: "send_to_members",
      arguments: { requestId, text: "Please review independently.", memberIds: ["all"], all },
    });
    return {
      error: response.isError,
      receipt: response.isError ? response.content[0].text : JSON.parse(response.content[0].text),
    };
  };
  const first = await send("broadcast");
  expect(first).toMatchObject({ error: false, receipt: { all: true, status: "published" } });
  expect(
    f.service.groups
      .snapshot("g")
      .deliveries.filter(({ triggerMessageId }) => triggerMessageId === first.receipt.id)
      .map(({ memberId }) => memberId),
  ).toEqual(["all"]);
  f.service.groups.configureRouting("g", f.store.groups.group("g")!.revision, "mentions");
  expect(await send("broadcast")).toEqual(first);
  expect((await send("stale-assistant")).error).toBe(true);
  expect((await send("ordinary", false)).error).toBe(true);
});

it("publishes an unaddressed image with a bounded thumbnail and proves the original attachment intent", async () => {
  const f = await setup();
  await f.create();
  const id = randomUUID();
  const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwAB/6X7cAAAAABJRU5ErkJggg==";
  const thumbnail = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=";
  const route = `/groups/g/messages/image-only/images/${id}`;
  const intent = { id: "image-only", text: "", mentions: [], imageIds: [id] };
  expect((await f.post("/groups/g/messages", intent)).statusCode).toBe(400);
  expect((await f.post(route, { data: image, thumbnail })).statusCode).toBe(200);
  expect((await f.post(route, { data: image, thumbnail })).statusCode).toBe(200);
  const posted = await f.post("/groups/g/messages", intent);
  expect(posted.statusCode, posted.body).toBe(200);
  expect(posted.json()).toMatchObject({ attachments: [{ kind: "image", id }] });
  expect(posted.body).not.toContain(image);
  expect(f.store.groups.deliveries("g")).toHaveLength(0);
  const preview = await f.app.inject({ url: route, headers: { authorization: `Bearer ${f.token}` } });
  expect(preview.statusCode).toBe(200);
  expect(preview.json()).toEqual({ mimeType: "image/png", data: thumbnail });
  expect((await f.post("/groups/g/messages/proof", intent)).json()).toEqual({ accepted: true });
  expect((await f.post("/groups/g/messages/proof", { ...intent, imageIds: [randomUUID()] })).statusCode).toBe(409);
});
