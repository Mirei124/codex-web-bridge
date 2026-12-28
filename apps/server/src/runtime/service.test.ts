import { mkdir, mkdtemp, rm, symlink, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EngineOutcomeUnknown,
  EngineFailure,
  type NativeToolCompletion,
  type NativeTraceObservation,
  type EngineStartRequest,
} from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { LocalCodexAdapter, StdioCodexTransport, type LocalCodexOptions } from "@cwb/codex-runtime";
import { NativeActionRejected } from "@cwb/runtime-core";
import { AgentFiles, contentHash } from "./agent-files.js";
import { RuntimeService } from "./service.js";
import { configureFixtureAgent } from "./engine-configuration/test-fixture.js";
import { buildRuntimeApi } from "./api.js";

const secret = "local-test-token-at-least-thirty-two-characters";
const headers = { authorization: `Bearer ${secret}` };
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
it("withholds split secret prefixes from running and unknown trace snapshots before SQLite and WAL writes", async () => {
  const f = await setup();
  await f.create();
  const secret = "CANARY_TRACE_STREAM_WITHHELD_PRIVATE_VALUE",
    prefix = secret.slice(0, 24);
  configureFixtureAgent(f.service, "a", secret);
  await f.post("/executions", { id: "e", conversationId: "c", input: "run" });
  await flush();
  const callbacks = f.callbacks();
  await callbacks.sessions.save("c", "thread");
  await callbacks.onTurnStarted!("e", "thread", "turn");
  const identity = {
    executionId: "e",
    attempt: 1,
    nativeThreadId: "thread",
    nativeTurnId: "turn",
    revision: 1,
    state: "running" as const,
  };
  const assertPrivate = async () => {
    const bytes = (await readFile(f.path)).toString("utf8") + (await readFile(f.path + "-wal")).toString("utf8");
    expect(bytes).not.toContain(prefix);
    expect(JSON.stringify(f.service.tracePage("c"))).not.toContain(prefix);
  };
  callbacks.onTrace!({ ...identity, itemId: "r", eventId: "r1", kind: "reasoning", text: `thinking ${prefix}` });
  callbacks.onTrace!({
    ...identity,
    itemId: "tool",
    eventId: "t1",
    kind: "tool",
    toolKind: "command",
    input: `command ${prefix}`,
    output: `output ${prefix}`,
  });
  await assertPrivate();
  callbacks.onTrace!({
    ...identity,
    itemId: "r",
    eventId: "r2",
    revision: 2,
    kind: "reasoning",
    text: `thinking ${secret} finished`,
  });
  callbacks.onTrace!({
    ...identity,
    itemId: "tool",
    eventId: "t2",
    revision: 2,
    kind: "tool",
    toolKind: "command",
    state: "completed",
    input: `command ${secret} finished`,
    output: `output ${secret} finished`,
  });
  await assertPrivate();
  callbacks.onTrace!({
    ...identity,
    itemId: "r",
    eventId: "r3",
    revision: 3,
    state: "unknown",
    kind: "reasoning",
    text: `cancelled ${prefix}`,
  });
  await assertPrivate();
  f.starts[0]!.result.resolve({ cancelled: true });
  await flush();
});
it("persists only exact active trace identities with pre-storage redaction and metadata-only notifications", async () => {
  const f = await setup();
  await f.create();
  const longSecret = "TRACE_PERSISTENCE_PRIVATE_CANARY";
  configureFixtureAgent(f.service, "a", longSecret);
  configureFixtureAgent(f.service, "a", "key");
  await f.post("/executions", { id: "e", conversationId: "c", input: "run" });
  await flush();
  const callbacks = f.callbacks();
  await callbacks.sessions.save("c", "thread-key");
  await callbacks.onTurnStarted!("e", "thread-key", "turn-key");
  const base: NativeTraceObservation = {
    executionId: "e",
    attempt: 1,
    nativeThreadId: "thread-key",
    nativeTurnId: "turn-key",
    itemId: "item-key",
    eventId: "event-key",
    revision: 1,
    kind: "tool",
    toolKind: "command",
    state: "completed",
    input: `trace-only-marker key ${longSecret}`,
  };
  for (const patch of [
    { attempt: 2 },
    { nativeThreadId: "other" },
    { nativeTurnId: "old" },
    { executionId: "missing" },
  ])
    callbacks.onTrace!({ ...base, ...patch });
  callbacks.onTrace!({ ...base, conversationId: "other" } as NativeTraceObservation);
  expect(f.service.tracePage("c").availability).toBe("unavailable");
  callbacks.onTrace!(base);
  callbacks.onTrace!({ ...base, input: "duplicate must not replace" });
  const page = f.service.tracePage("c");
  expect(page.items).toHaveLength(1);
  const read = await f.app.inject({ url: "/conversations/c/traces?executionId=e&limit=1", headers });
  expect(read.statusCode).toBe(200);
  expect(read.json().items).toHaveLength(1);
  expect((await f.app.inject({ url: "/conversations/c/traces?url=/snapshot", headers })).statusCode).toBe(400);
  expect((await f.app.inject({ url: "/conversations/c/traces?after=-1", headers })).statusCode).toBe(400);
  expect((await f.app.inject({ url: "/conversations/c/traces?executionId=missing", headers })).statusCode).toBe(404);
  expect(
    (
      await f.app.inject({
        url: "/conversations/c/traces",
        headers: { ...headers, "content-length": "1" },
        payload: "x",
      })
    ).statusCode,
  ).toBe(400);
  const item = page.items[0]!.item;
  expect(item).toMatchObject({
    conversationId: "c",
    agentId: "a",
    nativeThreadId: "thread-key",
    nativeTurnId: "turn-key",
    itemId: "item-key",
  });
  expect(item.input).toContain("[REDACTED]");
  expect(item.input).not.toContain(longSecret);
  expect(item.timing).toBeUndefined();
  const events = f.store.eventsAfter(0, 500).filter((row) => row.event.type === "trace.updated");
  expect(events).toHaveLength(1);
  expect(JSON.stringify(events)).not.toContain("trace-only-marker");
  expect(
    JSON.stringify({ conversations: f.service.conversationProjection(), executions: f.store.executions() }),
  ).not.toContain("trace-only-marker");
  expect(() => f.service.tracePage("c", { executionId: "missing" })).toThrow("所属会话或执行不存在");
  const dbBytes = (await readFile(f.path)).toString("utf8") + (await readFile(f.path + "-wal")).toString("utf8");
  expect(dbBytes).not.toContain(longSecret);
  f.starts[0]!.result.resolve({ output: "done" });
  await flush();
  callbacks.onTrace!({ ...base, revision: 2, eventId: "late" });
  expect(f.service.tracePage("c").items[0]!.item.revision).toBe(1);
});

it("reads only the Codex rollout proved for a requested attempt and persists only public tool names", async () => {
  const f = await setup();
  await f.create();
  await f.post("/conversations", { id: "other", agentId: "a", cwd: f.directory });
  const canary = "ROLL_OUT_CONFIGURATION_CANARY";
  configureFixtureAgent(f.service, "a", canary);
  await f.post("/executions", { id: "e", conversationId: "c", input: "run" });
  await flush();
  const callback = f.callbacks();
  await callback.sessions.save("c", "owned-thread");
  await callback.onTurnStarted!("e", "owned-thread", "owned-turn");
  const identity = { executionId: "e", attempt: 1, nativeThreadId: "owned-thread", nativeTurnId: "owned-turn" };
  callback.onTraceContext!({
    ...identity,
    nativeThreadId: "foreign",
    limited: false,
    tools: [{ name: "wrong", source: "codex-mcp", server: "m" }],
  });
  callback.onTraceContext!({
    ...identity,
    limited: false,
    tools: [
      { name: "allowed", source: "codex-mcp", server: "m" },
      { name: canary, source: "codex-mcp", server: "m" },
    ],
  });
  const sessions = join(f.directory, "codex-homes", "a", "sessions", "2026", "12", "17");
  await mkdir(sessions, { recursive: true });
  const rollout = join(sessions, "rollout-2026-12-17-owned-thread.jsonl");
  const first = (id: string, text: string) =>
    JSON.stringify({
      type: "session_meta",
      payload: { id, base_instructions: { text }, model_provider: "PRIVATE_PROVIDER_CONFIG" },
    }) +
    "\n" +
    JSON.stringify({ type: "message", payload: "LATER_RAW_NATIVE_MESSAGE" }) +
    "\n";
  await writeFile(rollout, first("owned-thread", `trace-rollout-only ${canary}`));
  const get = (conversation = "c", query = "executionId=e&contextAttempt=1&limit=1") =>
    f.app.inject({ url: `/conversations/${conversation}/traces?${query}`, headers });
  const result = await get();
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json().context).toMatchObject({
    engine: "codex",
    attempt: 1,
    applicationPrompt: false,
    attemptInfo: { cwd: f.directory, state: "running", nativeStarted: true, startedAt: expect.any(String) },
    limited: true,
    tools: [{ name: "allowed", source: "codex-mcp", server: "m" }],
    baseInstructions: { text: expect.stringContaining("trace-rollout-only"), truncated: false },
  });
  expect(result.body).not.toMatch(
    new RegExp([canary, "PRIVATE_PROVIDER_CONFIG", "LATER_RAW_NATIVE_MESSAGE", "wrong"].join("|")),
  );
  expect((await get("other")).statusCode).toBe(404);
  expect((await get("c", "contextAttempt=1")).statusCode).toBe(400);
  expect((await get("c", "executionId=e&contextAttempt=2")).statusCode).toBe(404);
  expect((await get("c", "executionId=e")).json().context).toBeUndefined();
  const db = (await readFile(f.path)).toString("utf8") + (await readFile(f.path + "-wal")).toString("utf8");
  expect(db).toContain("allowed");
  expect(db).not.toMatch(/trace-rollout-only|LATER_RAW_NATIVE_MESSAGE|PRIVATE_PROVIDER_CONFIG/);
  const projections = JSON.stringify({
    events: f.store.eventsAfter(0, 500),
    snapshot: (await f.app.inject({ url: "/snapshot", headers })).json(),
  });
  expect(projections).not.toMatch(/trace-rollout-only|allowed|LATER_RAW_NATIVE_MESSAGE/);

  await writeFile(rollout, first("another-session", "WRONG_THREAD_PROMPT"));
  expect((await get()).json().context.baseInstructions).toBeUndefined();
  await rm(rollout);
  const foreign = join(f.directory, "foreign.jsonl");
  await writeFile(foreign, first("owned-thread", "NOT_OWNED"));
  await symlink(foreign, rollout);
  expect((await get()).json().context.baseInstructions).toBeUndefined();
  await rm(rollout);
  f.starts[0]!.result.resolve({ output: "first" });
  await flush();

  // Prior versions recorded tool/reasoning identity but did not store a catalog.
  await f.post("/executions", { id: "old", conversationId: "c", input: "old" });
  await flush();
  await callback.sessions.save("c", "old-thread");
  await callback.onTurnStarted!("old", "old-thread", "old-turn");
  callback.onTrace!({
    executionId: "old",
    attempt: 1,
    nativeThreadId: "old-thread",
    nativeTurnId: "old-turn",
    itemId: "tool",
    eventId: "event",
    revision: 1,
    kind: "tool",
    toolKind: "tool",
    state: "completed",
  });
  await callback.sessions.save("c", "current-thread");
  await writeFile(join(sessions, "rollout-2026-12-17-old-thread.jsonl"), first("old-thread", "Prior proven prompt"));
  await writeFile(
    join(sessions, "rollout-2026-12-17-current-thread.jsonl"),
    first("current-thread", "CURRENT_ONLY_PROMPT"),
  );
  const legacy = await get("c", "executionId=old&contextAttempt=1");
  expect(legacy.json().context).toMatchObject({ baseInstructions: { text: "Prior proven prompt" } });
  expect(legacy.json().context.tools).toBeUndefined();
  expect(legacy.body).not.toContain("CURRENT_ONLY_PROMPT");
});

it("freezes actual prompt and background across attempts, and records terminal timing independently", async () => {
  const f = await setup();
  await f.create();
  const files = new AgentFiles(join(f.directory, "agents"));
  await writeFile(files.paths("a").prompt, "historical prompt\n");
  await writeFile(files.paths("a").memory, "historical memory\n");
  f.store.saveAgentMemorySettings("a", '{"memory":true,"recent":false}');
  await f.post("/conversations", { id: "with-context", agentId: "a", cwd: f.directory });
  await f.post("/executions", { id: "memory-turn", conversationId: "with-context", input: "run" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  expect(f.starts[0]!.request.execution.input).toContain("historical memory");
  expect(f.starts[0]!.request.conversation.promptSnapshot?.text).toBe("historical prompt\n");
  const get = async (attempt: number) => {
    const response = await f.app.inject({
      url: `/conversations/with-context/traces?executionId=memory-turn&contextAttempt=${attempt}`,
      headers,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json().context;
  };
  const first = await get(1);
  expect(f.store.execution("memory-turn")).toMatchObject({
    attempts: 1,
    attemptStartedAt: first.attemptInfo.startedAt,
  });
  expect(first.prompt.text).toBe("historical prompt\n");
  expect(first.background.text).toContain("historical memory");
  expect(first.attemptInfo).toMatchObject({ state: "running", nativeStarted: false, memoryIncluded: true });
  await writeFile(files.paths("a").memory, "current memory");
  await writeFile(files.paths("a").prompt, "current prompt");
  f.starts[0]!.result.reject(new EngineFailure("safe before submission", true));
  await vi.waitFor(() => expect(f.starts).toHaveLength(2));
  const second = await get(2);
  expect(f.store.execution("memory-turn")).toMatchObject({
    attempts: 2,
    attemptStartedAt: second.attemptInfo.startedAt,
  });
  const runningState = (await f.app.inject({ url: "/snapshot", headers })).json();
  expect(runningState.executions.find(({ id }: { id: string }) => id === "memory-turn")).toMatchObject({
    status: "running",
    attemptStartedAt: second.attemptInfo.startedAt,
  });
  expect(second.background.text).toBe(first.background.text);
  expect(second.prompt.text).toBe(first.prompt.text);
  expect(f.starts[1]!.request.conversation.promptSnapshot?.text).toBe(first.prompt.text);
  expect((await get(1)).attemptInfo).toMatchObject({
    state: "failed",
    finishedAt: expect.any(String),
    nativeStarted: false,
  });
  f.starts[1]!.result.resolve({ cancelled: true });
  await vi.waitFor(() => expect(f.store.execution("memory-turn")?.status).toBe("cancelled"));
  expect((await get(2)).attemptInfo).toMatchObject({ state: "cancelled", finishedAt: expect.any(String) });
  const snapshot = (await f.app.inject({ url: "/snapshot", headers })).body;
  expect(snapshot).not.toContain("historical memory");
  expect(snapshot).not.toContain("historical prompt");
});

async function setup(seed?: (store: RuntimeStorage) => void) {
  const directory = await mkdtemp(join(tmpdir(), "cwb-runtime-service-"));
  const path = join(directory, "runtime.sqlite");
  const store = new RuntimeStorage(path);
  store.initializeOwnedEngineConfiguration();
  seed?.(store);
  const starts: Array<{
    request: EngineStartRequest;
    result: ReturnType<typeof deferred<{ output?: string; cancelled?: boolean }>>;
    stopped: ReturnType<typeof deferred<void>>;
  }> = [];
  let onRespond: () => Promise<void> = async () => {};
  let onSteer: () => Promise<void> = async () => {};
  let inspection: { status: string; output?: string } | undefined;
  let nativeCallbacks: LocalCodexOptions;
  const service = new RuntimeService({
    store,
    executable: process.execPath,
    agentDataDirectory: join(directory, "agents"),
    adapterFactory: (callbacks) => (
      (nativeCallbacks = callbacks),
      {
        id: "codex",
        capabilities: {
          changeDirectoryInSession: true,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start(request) {
          expect(store.execution(request.execution.id)).toMatchObject({
            status: "running",
            attempts: request.execution.attempts,
          });
          const result = deferred<{ output?: string; cancelled?: boolean }>();
          const stopped = deferred<void>();
          starts.push({ request, result, stopped });
          return { completion: result.promise, cancel: () => stopped.promise };
        },
        async steerExecution() {
          expect(store.steering().at(-1)?.state).toBe("sending");
          await onSteer();
        },
        async respondApproval() {
          await onRespond();
        },
        async respondUserInput() {
          await onRespond();
        },
        async inspectTurn() {
          return inspection;
        },
      }
    ),
  });
  for (const agent of store.agents()) {
    const profile = configureFixtureAgent(service, agent.id, "fixture-reconcile-secret");
    for (const execution of store.executions().filter((value) => value.agentId === agent.id))
      store.saveExecution({ ...execution, configuration: { id: profile.id, revision: profile.revision } });
  }
  const app = buildRuntimeApi({ service, token: secret });
  cleanup.push(async () => {
    for (const start of starts) {
      start.result.resolve({});
      start.stopped.resolve();
    }
    await flush();
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const post = (url: string, payload?: object) =>
    app.inject({ method: "POST", url, headers, ...(payload ? { payload } : {}) });
  const create = async (agentId = "a", conversationId = "c") => {
    expect((await post("/agents", { id: agentId, engine: "codex" })).statusCode).toBe(201);
    configureFixtureAgent(service, agentId);
    expect((await post("/conversations", { id: conversationId, agentId, cwd: directory })).statusCode).toBe(201);
  };
  return {
    app,
    service,
    store,
    callbacks: () => nativeCallbacks,
    starts,
    post,
    create,
    path,
    directory,
    setRespond: (value: () => Promise<void>) => {
      onRespond = value;
    },
    setSteer: (value: () => Promise<void>) => {
      onSteer = value;
    },
    setInspection: (value: typeof inspection) => {
      inspection = value;
    },
  };
}

function seedUnknown(store: RuntimeStorage) {
  store.createAgent({ id: "a", engine: "codex" });
  store.createConversation({ id: "c", agentId: "a", cwd: "/tmp" });
  store.bindNativeThread("c", "native-thread");
  store.createExecution({ id: "old", conversationId: "c", agentId: "a", input: "old", status: "running", attempts: 1 });
  store.bindNativeTurn("old", "native-turn");
  store.createExecution({
    id: "queued",
    conversationId: "c",
    agentId: "a",
    input: "queued",
    status: "queued",
    attempts: 0,
  });
  store.savePending({ executionId: "old", conversationId: "c", requestId: 77, method: "approval", params: {} });
}

describe("rewrite runtime HTTP service", () => {
  it("requires local authentication and rejects foreign Origin/Host headers", async () => {
    const { app } = await setup();
    expect((await app.inject({ url: "/snapshot" })).statusCode).toBe(401);
    expect(
      (await app.inject({ url: "/snapshot", headers: { ...headers, origin: "https://example.com" } })).statusCode,
    ).toBe(403);
    expect((await app.inject({ url: "/snapshot", headers: { ...headers, host: "attacker.invalid" } })).statusCode).toBe(
      403,
    );
    expect((await app.inject({ url: "/snapshot", headers })).statusCode).toBe(200);
  });

  it("keeps a real loopback SSE response open and delivers later committed events", async () => {
    const { app, service } = await setup();
    const originalSubscribe = service.subscribe.bind(service);
    const unsubscribed = vi.fn();
    vi.spyOn(service, "subscribe").mockImplementation((listener) => {
      const dispose = originalSubscribe(listener);
      return () => {
        unsubscribed();
        dispose();
      };
    });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const abort = new AbortController();
    const response = await fetch(address + "/events/stream?after=0", { headers, signal: abort.signal });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const received = reader.read();
    const created = await fetch(address + "/agents", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ id: "stream-agent" }),
    });
    expect(created.status).toBe(201);
    await created.json();
    const chunk = await received;
    expect(chunk.done).toBe(false);
    expect(new TextDecoder().decode(chunk.value)).toContain("agent.created");
    abort.abort();
    await reader.cancel().catch(() => {});
    await vi.waitFor(() => expect(unsubscribed).toHaveBeenCalledTimes(1));
  });

  it("keeps idle real HTTP SSE alive with cursor-free comments and removes its heartbeat on close", async () => {
    const { app, store } = await setup();
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const sequence = store.latestSequence(),
      abort = new AbortController();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const before = vi.getTimerCount();
      const response = await fetch(`${address}/events/stream?after=${sequence}`, { headers, signal: abort.signal });
      expect(response.status).toBe(200);
      reader = response.body!.getReader();
      expect(vi.getTimerCount()).toBe(before + 1);
      for (let n = 0; n < 2; n++) {
        const received = reader.read();
        await vi.advanceTimersByTimeAsync(15_000);
        expect(new TextDecoder().decode((await received).value)).toBe(": keepalive\n\n");
        expect(store.latestSequence()).toBe(sequence);
      }
      abort.abort();
      await reader.cancel().catch(() => {});
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(before));
    } finally {
      abort.abort();
      await reader?.cancel().catch(() => {});
      vi.useRealTimers();
    }
  });

  it("persists human-readable Unicode Agent and conversation names independently from immutable IDs", async () => {
    const { post, store, directory } = await setup();
    expect((await post("/agents", { id: "named", name: "中文助理", engine: "codex" })).statusCode).toBe(201);
    expect(
      (await post("/conversations", { id: "named-conversation", agentId: "named", cwd: directory, title: "研究讨论" }))
        .statusCode,
    ).toBe(201);
    expect(store.agents()[0]).toMatchObject({ id: "named", name: "中文助理", engine: "codex" });
    expect(store.conversations()[0]).toMatchObject({ id: "named-conversation", title: "研究讨论", agentId: "named" });
  });

  it("persists intent and each start before invoking the engine, and publishes replayable output", async () => {
    const { post, app, create, starts, store } = await setup();
    await create();
    expect((await post("/executions", { id: "e", conversationId: "c", input: "hello" })).statusCode).toBe(202);
    await flush();
    expect(starts).toHaveLength(1);
    starts[0].request.emitOutput("chunk");
    starts[0].result.resolve({ output: "chunk" });
    await flush();
    expect(store.execution("e")).toMatchObject({ status: "completed", output: "chunk" });
    const events = (await app.inject({ url: "/events?after=0", headers })).json().events;
    expect(events.some((row: { event: { type: string } }) => row.event.type === "execution.output")).toBe(true);
    expect(events.map((row: { sequence: number }) => row.sequence)).toEqual(
      [...events.map((row: { sequence: number }) => row.sequence)].sort((a, b) => a - b),
    );
  });

  it("preserves a natural completion which wins a cancellation race", async () => {
    const { post, create, starts, store } = await setup();
    await create();
    await post("/executions", { id: "e", conversationId: "c", input: "hello" });
    await flush();
    const stop = post("/executions/e/cancel");
    await flush();
    starts[0].result.resolve({ output: "finished naturally" });
    await flush();
    starts[0].stopped.resolve();
    expect((await stop).statusCode).toBe(200);
    expect(store.execution("e")).toMatchObject({ status: "completed", output: "finished naturally" });
  });

  it("does not let an unconfirmed cancel overwrite unknown outcome", async () => {
    const { post, create, starts, store } = await setup();
    await create();
    await post("/executions", { id: "e", conversationId: "c", input: "hello" });
    await flush();
    const stop = post("/executions/e/cancel");
    await flush();
    starts[0].result.reject(new EngineOutcomeUnknown("transport lost"));
    await flush();
    starts[0].stopped.resolve();
    expect((await stop).statusCode).toBe(409);
    expect(store.execution("e")?.status).toBe("unknown");
  });

  it("marks interrupted startup state conservatively and locks only the affected Agent", async () => {
    const { post, create, starts, store, app } = await setup(seedUnknown);
    expect(store.execution("old")?.status).toBe("unknown");
    expect(store.execution("queued")?.status).toBe("paused");
    expect(store.pending()[0].state).toBe("unknown");
    expect((await post("/executions", { id: "new-a", conversationId: "c", input: "no" })).statusCode).toBe(409);
    expect(
      (
        await post("/requests/respond", {
          executionId: "old",
          requestId: 77,
          attempt: 1,
          nativeTurnId: "native-turn",
          decision: "accept",
        })
      ).statusCode,
    ).toBe(409);
    await create("b", "other");
    expect((await post("/executions", { id: "new-b", conversationId: "other", input: "yes" })).statusCode).toBe(202);
    await flush();
    expect(starts.map((start) => start.request.execution.id)).toEqual(["new-b"]);
    const events = (await app.inject({ url: "/events", headers })).json().events;
    expect(events.some((row: { event: { type: string } }) => row.event.type === "request.updated")).toBe(true);
  });

  it("unlocks unknown work only after read-only history proves the exact native turn terminal", async () => {
    const { post, setInspection, store } = await setup(seedUnknown);
    expect((await post("/executions/old/reconcile")).json().status).toBe("unknown");
    setInspection({ status: "completed", output: "verified history fixture-reconcile-secret" });
    expect((await post("/executions/old/reconcile")).json().status).toBe("completed");
    expect(store.pending()).toEqual([]);
    expect(store.execution("old")?.output).toBe("verified history [REDACTED]");
    expect((await post("/executions", { id: "new", conversationId: "c", input: "continue" })).statusCode).toBe(202);
  });

  it("fails closed on a start transaction failure without invoking the engine", async () => {
    const { post, create, starts, store, service } = await setup();
    await create();
    const failure = vi.spyOn(store, "saveExecution").mockImplementation(() => {
      throw new Error("database unavailable");
    });
    await post("/executions", { id: "e", conversationId: "c", input: "hello" });
    await flush();
    expect(starts).toHaveLength(0);
    expect(service.health().healthy).toBe(false);
    expect((await post("/executions", { id: "another", conversationId: "c", input: "no" })).statusCode).toBe(503);
    failure.mockRestore();
  });

  it("attempts other owned stops even when one execution cannot confirm cancellation", async () => {
    const { service, post, create, starts } = await setup();
    await create();
    await create("b", "other");
    await post("/executions", { id: "first", conversationId: "c", input: "one" });
    await post("/executions", { id: "second", conversationId: "other", input: "two" });
    await flush();
    const stopping = service.stopOwnedExecutions();
    const rejected = expect(stopping).rejects.toThrow("Could not confirm shutdown");
    starts[0].stopped.reject(new Error("unconfirmed"));
    await flush();
    starts[1].stopped.resolve();
    await rejected;
    expect(service.store.execution("second")?.status).toBe("cancelled");
    expect(service.health().closing).toBe(false);
  });

  it("reads durable completed data from a second SQLite connection without replay", async () => {
    const { post, create, starts, path } = await setup();
    await create();
    await post("/executions", { id: "e", conversationId: "c", input: "hello" });
    await flush();
    starts[0].result.resolve({ output: "durable" });
    await flush();
    const reopened = new RuntimeStorage(path);
    try {
      expect(reopened.execution("e")).toMatchObject({ status: "completed", output: "durable" });
    } finally {
      reopened.close();
    }
  });
});

describe("HTTP to owned JSONL subprocess fixture", () => {
  it("runs HTTP creation through durable native binding, approval, output and completion", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cwb-api-fixture-"));
    const store = new RuntimeStorage(join(directory, "runtime.sqlite"));
    const transports: StdioCodexTransport[] = [];
    const fixture = fileURLToPath(
      new URL("../../../../packages/codex-runtime/test/fixtures/app-server.mjs", import.meta.url),
    );
    const service = new RuntimeService({
      store,
      executable: process.execPath,
      agentDataDirectory: join(directory, "agents"),
      adapterFactory: (options) =>
        new LocalCodexAdapter({
          ...options,
          transportFactory: (cwd) => {
            const transport = new StdioCodexTransport(process.execPath, cwd, [fixture, "approval"]);
            transports.push(transport);
            return transport;
          },
        }),
    });
    const app = buildRuntimeApi({ service, token: secret });
    cleanup.push(async () => {
      for (const transport of transports) await transport.stop();
      await flush();
      await service.stopOwnedExecutions();
      await app.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    });
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers, payload });
    expect((await post("/agents", { id: "a" })).statusCode).toBe(201);
    configureFixtureAgent(service, "a");
    expect((await post("/conversations", { id: "c", agentId: "a", cwd: directory })).statusCode).toBe(201);
    expect((await post("/executions", { id: "e", conversationId: "c", input: "hello" })).statusCode).toBe(202);
    await vi.waitFor(() => expect(store.pending()).toHaveLength(1));
    expect(store.execution("e")).toMatchObject({ status: "running", nativeTurnId: "native-turn" });
    expect(store.nativeThreadId("c")).toBe("native-thread");
    expect(
      (
        await post("/requests/respond", {
          executionId: "e",
          requestId: 77,
          attempt: 1,
          nativeTurnId: "native-turn",
          decision: "decline",
        })
      ).statusCode,
    ).toBe(200);
    await vi.waitFor(() => expect(store.execution("e")?.status).toBe("completed"));
    expect(store.execution("e")?.output).toBe("hello");
    expect(store.pending()).toEqual([]);
    const events = (await app.inject({ url: "/events", headers })).json().events;
    expect(events.some((row: { event: { type: string } }) => row.event.type === "request.pending")).toBe(true);
    expect(events.some((row: { event: { type: string } }) => row.event.type === "request.resolved")).toBe(true);
  });

  it("contains an output persistence error, stops the native process and disables later execution", async () => {
    const directory = await mkdtemp(join(tmpdir(), "cwb-api-fixture-"));
    const store = new RuntimeStorage(join(directory, "runtime.sqlite"));
    const transports: StdioCodexTransport[] = [];
    const fixture = fileURLToPath(
      new URL("../../../../packages/codex-runtime/test/fixtures/app-server.mjs", import.meta.url),
    );
    const service = new RuntimeService({
      store,
      executable: process.execPath,
      agentDataDirectory: join(directory, "agents"),
      adapterFactory: (options) =>
        new LocalCodexAdapter({
          ...options,
          transportFactory: (cwd) => {
            const transport = new StdioCodexTransport(process.execPath, cwd, [fixture, "complete"]);
            transports.push(transport);
            return transport;
          },
        }),
    });
    const app = buildRuntimeApi({ service, token: secret });
    const failure = vi.spyOn(store, "appendOutput").mockImplementation(() => {
      throw new Error("disk full");
    });
    cleanup.push(async () => {
      failure.mockRestore();
      for (const transport of transports) await transport.stop();
      await flush();
      await app.close();
      store.close();
      await rm(directory, { recursive: true, force: true });
    });
    await app.inject({ method: "POST", url: "/agents", headers, payload: { id: "a" } });
    configureFixtureAgent(service, "a");
    await app.inject({
      method: "POST",
      url: "/conversations",
      headers,
      payload: { id: "c", agentId: "a", cwd: directory },
    });
    await app.inject({
      method: "POST",
      url: "/executions",
      headers,
      payload: { id: "e", conversationId: "c", input: "test" },
    });
    await vi.waitFor(() => expect(service.health().healthy).toBe(false));
    await vi.waitFor(() => expect(transports[0].readyState).toBe(3));
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/executions",
          headers,
          payload: { id: "next", conversationId: "c", input: "no" },
        })
      ).statusCode,
    ).toBe(503);
  });
});

describe("fixed conversation directory", () => {
  it("rejects legacy directory writes before touching persisted sessions, queued work or workspace scope", async () => {
    const { service, store, app, post, create, starts, directory, path } = await setup();
    await create();
    store.bindNativeThread("c", "native-existing");
    const scope = (await app.inject({ url: "/workspaces/c", headers })).json();
    const sequence = store.eventsAfter(0).at(-1)?.sequence;
    for (const cwd of ["relative", join(directory, "missing"), tmpdir()]) {
      const rejected = await post("/conversations/c/directory", { cwd });
      expect(rejected.statusCode).toBe(409);
      expect(rejected.json().message).toContain("在其他目录新建会话");
    }
    expect(store.eventsAfter(0).at(-1)?.sequence).toBe(sequence);
    const reader = new RuntimeStorage(path);
    try {
      expect(reader.conversations()[0]).toMatchObject({ id: "c", agentId: "a", cwd: directory });
      expect(reader.nativeThreadId("c")).toBe("native-existing");
    } finally {
      reader.close();
    }
    service.submit({ id: "e", conversationId: "c", input: "go" });
    expect((await post("/conversations/c/directory", { cwd: tmpdir() })).statusCode).toBe(409);
    await flush();
    expect(starts[0]!.request.conversation.cwd).toBe(directory);
    expect((await app.inject({ url: "/workspaces/c", headers })).json()).toEqual(scope);
    expect(store.nativeThreadId("c")).toBe("native-existing");
  });
  it("starts an independently queued conversation at the chosen directory after its source project is archived", async () => {
    const { service, store, starts, directory, create, post } = await setup();
    await create();
    const other = join(directory, "other");
    await mkdir(other);
    await service.projects.create({ requestId: "make-project", id: "project", name: "project", cwd: directory });
    service.createConversation({ id: "original", agentId: "a", projectId: "project", cwd: directory });
    store.bindNativeThread("original", "original-thread");
    service.cron.create({
      id: "plan",
      name: "original job",
      expression: "0 9 * * *",
      action: { type: "agent.message", payload: { conversationId: "original", input: "cron" } },
    });
    service.submit({ id: "running", conversationId: "original", input: "First original" });
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    service.submit({ id: "queued", conversationId: "original", input: "Still original" });
    await service.projects.update("project", { requestId: "archive-project", expectedRevision: 1, archived: true });
    const result = await post("/conversation-starts", {
      id: "new-request",
      conversationId: "new-conversation",
      executionId: "new-execution",
      agentId: "a",
      projectId: "project",
      cwd: other,
      input: "New branch of work",
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({
      state: "accepted",
      conversation: { id: "new-conversation", agentId: "a", projectId: "project", cwd: other },
      execution: { id: "new-execution", status: "queued" },
    });
    expect(starts).toHaveLength(1);
    expect(store.conversations().find((item) => item.id === "original")?.cwd).toBe(directory);
    expect(store.execution("queued")).toMatchObject({ conversationId: "original", status: "queued" });
    expect(store.nativeThreadId("original")).toBe("original-thread");
    expect(store.nativeThreadId("new-conversation")).toBeUndefined();
    expect(store.cronPlans()[0].action).toMatchObject({ payload: { conversationId: "original" } });
    starts[0].result.resolve({ output: "Original finished" });
    await vi.waitFor(() => expect(starts[1]?.request.execution.id).toBe("queued"));
    starts[1].result.resolve({ output: "Old queue finished" });
    await vi.waitFor(() => expect(starts[2]?.request.execution.id).toBe("new-execution"));
    expect(starts[2].request.conversation).toMatchObject({ id: "new-conversation", cwd: other });
  });
});

describe("durable native steering", () => {
  it("persists exact targets before RPC, keeps original input and refuses cross-conversation/stale/duplicate attempts", async () => {
    const { service, store, create, setSteer, starts } = await setup();
    await create();
    service.createConversation({ id: "other", agentId: "a", cwd: tmpdir() });
    service.submit({ id: "e", conversationId: "c", input: "original" });
    await flush();
    store.bindNativeThread("c", "native");
    store.bindNativeTurn("e", "turn");
    const input = { id: "s", conversationId: "c", executionId: "e", attempt: 1, nativeTurnId: "turn", input: "append" };
    await expect(service.steer({ ...input, conversationId: "other" })).rejects.toThrow("no longer running");
    await expect(service.steer({ ...input, attempt: 2 })).rejects.toThrow("no longer running");
    const gate = deferred<void>();
    setSteer(() => gate.promise);
    const pending = service.steer(input);
    expect(store.steering()[0]?.state).toBe("sending");
    starts[0]!.result.resolve({ output: "natural" });
    await flush();
    gate.resolve();
    expect((await pending).state).toBe("accepted");
    expect(store.execution("e")).toMatchObject({ input: "original", status: "completed" });
    expect((await service.steer(input)).state).toBe("accepted");
    await expect(service.steer({ ...input, input: "different" })).rejects.toThrow("another message");
    expect(store.steering()[0]).toMatchObject({
      nativeThreadId: "native",
      nativeTurnId: "turn",
      attempt: 1,
      input: "append",
    });
  });
  it.each(["rejected", "unknown"])("records %s without retry or failing the parent execution", async (state) => {
    const { service, store, create, setSteer } = await setup();
    await create();
    service.submit({ id: "e", conversationId: "c", input: "original" });
    await flush();
    store.bindNativeThread("c", "native");
    store.bindNativeTurn("e", "turn");
    const called = vi.fn(async () => {
      throw state === "rejected" ? new NativeActionRejected("ended") : new Error("timed out");
    });
    setSteer(called);
    expect(
      (
        await service.steer({
          id: "s",
          conversationId: "c",
          executionId: "e",
          attempt: 1,
          nativeTurnId: "turn",
          input: "append",
        })
      ).state,
    ).toBe(state);
    expect(called).toHaveBeenCalledTimes(1);
    expect(store.execution("e")?.status).toBe("running");
  });
  it("keeps sending observable and does not resend when recording an accepted result fails", async () => {
    const { service, store, create, setSteer } = await setup();
    await create();
    service.submit({ id: "e", conversationId: "c", input: "original" });
    await flush();
    store.bindNativeThread("c", "native");
    store.bindNativeTurn("e", "turn");
    const called = vi.fn(async () => {});
    setSteer(called);
    vi.spyOn(store, "saveSteering").mockImplementation(() => {
      throw new Error("disk failure after accepted");
    });
    const input = { id: "s", conversationId: "c", executionId: "e", attempt: 1, nativeTurnId: "turn", input: "append" };
    await expect(service.steer(input)).rejects.toThrow("disk failure after accepted");
    expect(store.steering()[0]?.state).toBe("sending");
    expect((await service.steer(input)).state).toBe("sending");
    expect(called).toHaveBeenCalledTimes(1);
    expect(service.health().healthy).toBe(false);
    expect(store.execution("e")?.status).toBe("running");
  });
  it("does not invoke steering if writing the intent fails", async () => {
    const { service, store, create, setSteer } = await setup();
    await create();
    service.submit({ id: "e", conversationId: "c", input: "original" });
    await flush();
    store.bindNativeThread("c", "native");
    store.bindNativeTurn("e", "turn");
    const called = vi.fn(async () => {});
    setSteer(called);
    vi.spyOn(store, "createSteering").mockImplementation(() => {
      throw new Error("disk failure");
    });
    await expect(
      service.steer({
        id: "s",
        conversationId: "c",
        executionId: "e",
        attempt: 1,
        nativeTurnId: "turn",
        input: "append",
      }),
    ).rejects.toThrow("disk failure");
    expect(called).not.toHaveBeenCalled();
    expect(service.health().healthy).toBe(false);
  });
});

describe("Agent document configuration", () => {
  it("exposes bounded document HTTP operations with hashes and rejects arbitrary paths", async () => {
    const { app, post, create } = await setup();
    await create();
    const documents = (await app.inject({ method: "GET", url: "/agents/a/documents", headers })).json();
    expect(documents.paths.memory).toMatch(/agents\/a\/memory.md$/);
    expect(
      (await post("/agents/a/documents/memory", { expectedHash: documents.memory.hash, text: "笔记" })).statusCode,
    ).toBe(200);
    expect(
      (await post("/agents/a/documents/memory", { expectedHash: documents.memory.hash, text: "old" })).statusCode,
    ).toBe(409);
    expect(
      (await post("/agents/a/documents/other", { expectedHash: documents.memory.hash, text: "" })).statusCode,
    ).toBe(400);
    const current = (await app.inject({ method: "GET", url: "/agents/a/documents", headers })).json();
    expect((await post("/agents/a/documents/memory", { expectedHash: current.memory.hash, text: "" })).statusCode).toBe(
      200,
    );
  });
  it("freezes prompt when a conversation is created, reads external memory, and keeps files outside cwd", async () => {
    const { service, store, create, directory, starts } = await setup();
    await create();
    const first = service.agentDocuments("a");
    service.saveAgentDocument("a", "prompt", first.prompt.hash, "new prompt");
    service.createConversation({ id: "new", agentId: "a", cwd: directory });
    expect(store.conversations().find((item) => item.id === "c")?.promptSnapshot?.text).toBe("");
    expect(store.conversations().find((item) => item.id === "new")?.promptSnapshot?.text).toBe("new prompt");
    await writeFile(first.paths.memory, "external memory");
    expect(service.agentDocuments("a").memory.text).toBe("external memory");
    const stale = await (async () => {
      try {
        service.saveAgentDocument("a", "memory", first.memory.hash, "draft");
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    expect(stale).toMatchObject({ statusCode: 409 });
    expect(await readFile(first.paths.memory, "utf8")).toBe("external memory");
    const latest = service.agentDocuments("a").memory;
    expect(latest.text).toBe("external memory");
    service.saveAgentDocument("a", "memory", latest.hash, `${latest.text}\nmerged draft`);
    expect(await readFile(first.paths.memory, "utf8")).toBe("external memory\nmerged draft");
    expect(() => service.changeDirectory("new", tmpdir())).toThrow("会话工作目录已固定");
    expect(service.agentDocuments("a").paths).toEqual(first.paths);
    service.submit({ id: "e", conversationId: "c", input: "start late" });
    await flush();
    expect(starts[0]!.request.conversation.promptSnapshot?.text).toBe("");
    expect(store.fileWrites()[0]).not.toHaveProperty("text");
  });
  it("isolates invalid Agent files and observes an external repair without restarting", async () => {
    const { service, create, directory } = await setup();
    await create();
    await create("b", "other");
    const path = service.agentDocuments("a").paths.memory;
    await writeFile(path, "x".repeat(1_000_001));
    expect(() => service.agentDocuments("a")).toThrow("size limit");
    expect(() => service.createConversation({ id: "bad", agentId: "a", cwd: directory })).toThrow("size limit");
    expect(service.agentDocuments("b").memory.text).toBe("");
    expect(service.health().healthy).toBe(true);
    await writeFile(path, "repaired");
    expect(service.agentDocuments("a").memory.text).toBe("repaired");
  });
  it.each(["before-file", "after-file"])("keeps a recoverable intent after %s failure", async (stage) => {
    const { service, store, create, directory, path } = await setup();
    await create();
    const previous = service.agentDocuments("a").prompt;
    const failure =
      stage === "before-file"
        ? vi.spyOn(AgentFiles.prototype, "save").mockImplementation(() => {
            throw new Error("write failed");
          })
        : vi.spyOn(store, "finishFileWrite").mockImplementation(() => {
            throw new Error("finalize failed");
          });
    try {
      expect(() => service.saveAgentDocument("a", "prompt", previous.hash, "new")).toThrow();
    } finally {
      failure.mockRestore();
    }
    expect(store.fileWrites()[0]?.state).toBe("pending");
    expect(service.health().healthy).toBe(false);
    const reopened = new RuntimeStorage(path);
    try {
      const recovered = new RuntimeService({
        store: reopened,
        executable: process.execPath,
        agentDataDirectory: join(directory, "agents"),
      });
      expect(recovered.agentDocuments("a").prompt.text).toBe(stage === "before-file" ? "" : "new");
      expect(reopened.fileWrites()[0]?.state).toBe(stage === "before-file" ? "not_applied" : "applied");
      expect(recovered.health().healthy).toBe(true);
    } finally {
      reopened.close();
    }
  });
  it.each(["before", "after", "third"])("recovers a pending file intent at %s without overwriting it", async (kind) => {
    const { store, path, directory, create } = await setup();
    await create();
    const files = new AgentFiles(join(directory, "agents"));
    const previous = files.read("a", "memory");
    const text = kind === "before" ? "" : kind === "after" ? "intended" : "external third";
    await writeFile(files.paths("a").memory, text);
    store.createFileWrite({
      id: "intent",
      agentId: "a",
      field: "memory",
      beforeHash: previous.hash,
      afterHash: contentHash("intended"),
      state: "pending",
    });
    const recoveredStore = new RuntimeStorage(path);
    try {
      const restarted = new RuntimeService({
        store: recoveredStore,
        executable: process.execPath,
        agentDataDirectory: join(directory, "agents"),
      });
      expect(restarted.agentDocuments("a").memory.text).toBe(text);
      expect(recoveredStore.fileWrites()[0]?.state).toBe(
        kind === "before" ? "not_applied" : kind === "after" ? "applied" : "conflict",
      );
    } finally {
      recoveredStore.close();
    }
  });
});

describe("exact-target durable responses", () => {
  const target = { attempt: 1, nativeTurnId: "turn" };
  async function prepare() {
    const context = await setup();
    await context.create();
    context.service.submit({ id: "e", conversationId: "c", input: "go" });
    await flush();
    context.store.bindNativeTurn("e", "turn");
    context.store.bindNativeThread("c", "native");
    context.store.savePending({
      executionId: "e",
      conversationId: "c",
      requestId: 77,
      method: "item/commandExecution/requestApproval",
      params: { command: "printf test" },
      ...target,
    });
    return context;
  }
  it("records response intent before native send and prevents duplicate submissions across views", async () => {
    const { service, store, setRespond } = await prepare();
    const gate = deferred<void>();
    const calls = vi.fn(async () => {
      expect(store.pending()[0]).toMatchObject({
        state: "responding",
        responseIntent: { kind: "approval", decision: "decline" },
      });
      await gate.promise;
    });
    setRespond(calls);
    const response = service.respond("e", 77, { ...target, decision: "decline" });
    await expect(service.respond("e", 77, { ...target, decision: "decline" })).rejects.toThrow("stale");
    gate.resolve();
    await response;
    expect(store.pending()[0]?.state).toBe("submitted");
    expect(calls).toHaveBeenCalledTimes(1);
  });
  it("rejects stale targets and unsupported scope before changing pending state", async () => {
    const { service, store, setRespond } = await prepare();
    const calls = vi.fn(async () => {});
    setRespond(calls);
    await expect(service.respond("e", 77, { ...target, attempt: 2, decision: "accept" })).rejects.toThrow("stale");
    await expect(service.respond("e", 77, { ...target, nativeTurnId: "old", decision: "accept" })).rejects.toThrow(
      "stale",
    );
    // @ts-expect-error Persistent native grants must also be rejected at the runtime boundary.
    await expect(service.respond("e", 77, { ...target, decision: "acceptForSession" })).rejects.toThrow("单次");
    expect(store.pending()[0]?.state).toBe("pending");
    expect(calls).not.toHaveBeenCalled();
  });
  it("preserves numeric/string IDs and terminal resolution which wins the response race", async () => {
    const { service, store, setRespond } = await prepare();
    store.savePending({
      executionId: "e",
      conversationId: "c",
      requestId: "77",
      method: "item/tool/requestUserInput",
      params: {},
      ...target,
    });
    setRespond(async () => {
      store.resolvePending("e", 77, target);
    });
    await service.respond("e", 77, { ...target, decision: "decline" });
    expect(store.pending()).toHaveLength(1);
    expect(store.pending()[0]?.requestId).toBe("77");
    setRespond(async () => {});
    await service.respond("e", "77", { ...target, answers: { q: ["secret answer"] } });
    expect(store.pending()[0]).toMatchObject({ state: "submitted", responseIntent: { kind: "input" } });
    expect(JSON.stringify(store.pending()[0])).not.toContain("secret answer");
  });
  it("keeps unknown sends blocked without retry and does not send after a write failure", async () => {
    const { service, store, setRespond } = await prepare();
    const calls = vi.fn(async () => {
      throw new Error("transport write unknown");
    });
    setRespond(calls);
    await expect(service.respond("e", 77, { ...target, decision: "decline" })).rejects.toMatchObject({
      statusCode: 502,
    });
    expect(store.pending()[0]?.state).toBe("unknown");
    await expect(service.respond("e", 77, { ...target, decision: "decline" })).rejects.toThrow("stale");
    expect(calls).toHaveBeenCalledTimes(1);
    store.savePending({
      executionId: "e",
      conversationId: "c",
      requestId: 78,
      method: "item/commandExecution/requestApproval",
      params: {},
      ...target,
    });
    vi.spyOn(store, "transitionPending").mockImplementation(() => {
      throw new Error("disk failed");
    });
    await expect(service.respond("e", 78, { ...target, decision: "decline" })).rejects.toThrow("disk failed");
    expect(calls).toHaveBeenCalledTimes(1);
  });
  it("refuses a grantRoot expansion while keeping refusal available", async () => {
    const { service, store, setRespond } = await prepare();
    store.resolvePending("e", 77, target);
    store.savePending({
      executionId: "e",
      conversationId: "c",
      requestId: 78,
      method: "item/fileChange/requestApproval",
      params: { grantRoot: "/tmp" },
      ...target,
    });
    await expect(service.respond("e", 78, { ...target, decision: "accept" })).rejects.toThrow("会话目录授权");
    expect(store.pending()[0]?.state).toBe("pending");
    setRespond(async () => {});
    await service.respond("e", 78, { ...target, decision: "decline" });
  });
});

it("persists only active exact-attempt tool metadata and pages workspace events without exposing other payloads", async () => {
  const f = await setup();
  await f.create();
  await f.post("/executions", { id: "e", conversationId: "c", input: "run" });
  await flush();
  const callbacks = f.callbacks();
  await callbacks.sessions.save("c", "session");
  await callbacks.onTurnStarted!("e", "session", "turn");
  const base: NativeToolCompletion = {
    executionId: "e",
    attempt: 1,
    nativeThreadId: "session",
    nativeTurnId: "turn",
    toolId: "tool",
    toolKind: "command",
    outcome: "failed",
  };
  for (const patch of [
    { attempt: 2 },
    { nativeThreadId: "other" },
    { nativeTurnId: "other" },
    { toolId: "x".repeat(201) },
  ])
    callbacks.onToolCompleted!({ ...base, ...patch });
  expect(f.store.eventsAfter(0, 500).filter((row) => row.event.type === "tool.completed")).toEqual([]);
  f.store.appendOutput("e", "private-tool-body");
  callbacks.onToolCompleted!({ ...base, params: { command: "private-tool-body" } } as NativeToolCompletion);
  const metadata = f.store.eventsAfter(0, 500).filter((row) => row.event.type === "tool.completed");
  expect(metadata).toHaveLength(1);
  expect(Object.keys(metadata[0].event)).toHaveLength(9);
  expect(JSON.stringify(metadata)).not.toContain("private-tool-body");
  expect(f.store.execution("e")?.status).toBe("running");
  const scope = await f.service.workspaces.scope("c");
  let after = 0,
    more = true;
  const collected: unknown[] = [];
  while (more) {
    const response = await f.app.inject({
      url: `/workspaces/c/events?scopeId=${scope.scopeId}&after=${after}&limit=1`,
      headers,
    });
    expect(response.statusCode).toBe(200);
    const page = response.json();
    expect(page.sequence).toBeGreaterThanOrEqual(after);
    after = page.sequence;
    more = page.hasMore;
    collected.push(...page.events);
  }
  expect(collected).toEqual(metadata);
  expect(JSON.stringify(collected)).not.toContain("private-tool-body");
  expect(
    (await f.app.inject({ url: `/workspaces/c/events?scopeId=${scope.scopeId}&after=0&command=execute`, headers }))
      .statusCode,
  ).toBe(400);
  f.starts[0].result.resolve({});
  await flush();
  callbacks.onToolCompleted!({ ...base, toolId: "late" });
  expect(f.store.eventsAfter(0, 500).filter((row) => row.event.type === "tool.completed")).toHaveLength(1);
});

it("restores a persisted configuration conflict and its queued follower without resuming manually paused work", async () => {
  const f = await setup((store) => {
    store.createAgent({ id: "a", engine: "codex" });
    store.createConversation({ id: "c", agentId: "a", cwd: tmpdir() });
    store.createConversation({ id: "other", agentId: "a", cwd: tmpdir() });
    for (const [id, status] of [
      ["original", "configuration-blocked"],
      ["follower", "queued"],
      ["manual", "paused"],
    ] as const)
      store.createExecution({ id, conversationId: "c", agentId: "a", input: id, status, attempts: 0 });
  });
  // The generic recovery fixture attaches an adapter reference to seeded rows.
  // Configuration-waiting rows are persisted before any effective snapshot exists.
  for (const id of ["original", "follower"]) {
    const { configuration, ...neverStarted } = f.store.execution(id)!;
    f.store.saveExecution(neverStarted);
  }
  expect(f.store.execution("original")).toMatchObject({ status: "configuration-blocked", attempts: 0 });
  expect(f.store.execution("follower")).toMatchObject({ status: "queued", attempts: 0 });
  f.service.submit({ id: "independent", conversationId: "other", input: "ready" });
  await vi.waitFor(() => expect(f.starts[0]?.request.execution.id).toBe("independent"));
  expect((await f.post("/executions/manual/continue-configuration")).statusCode).toBe(409);
  expect((await f.post("/executions/original/continue-configuration")).statusCode).toBe(200);
  expect(f.starts).toHaveLength(1);
  f.starts[0].result.resolve({});
  await vi.waitFor(() => expect(f.starts[1]?.request.execution).toMatchObject({ id: "original", attempts: 1 }));
  f.starts[1].result.resolve({});
  await vi.waitFor(() => expect(f.starts[2]?.request.execution.id).toBe("follower"));
  expect(f.store.execution("manual")?.status).toBe("paused");
});

it("blocks a start-time preference conflict at attempt zero until an explicit continuation", async () => {
  const f = await setup();
  await f.create();
  const c = f.store.conversations()[0];
  f.store.updateConversation({
    ...c,
    executionPreferences: { revision: 1, model: null, reasoningEffort: "invalid-fixture" as never },
  });
  f.service.submit({ id: "conflict", conversationId: "c", input: "original input" });
  await vi.waitFor(() =>
    expect(f.store.execution("conflict")).toMatchObject({
      status: "configuration-blocked",
      attempts: 0,
      input: "original input",
    }),
  );
  expect(f.starts).toHaveLength(0);
  f.store.updateConversation({ ...c, executionPreferences: { revision: 2, model: null, reasoningEffort: null } });
  expect(f.store.execution("conflict")?.status).toBe("configuration-blocked");
  expect((await f.post("/executions/conflict/continue-configuration")).statusCode).toBe(200);
  await vi.waitFor(() => expect(f.starts[0]?.request.execution).toMatchObject({ id: "conflict", attempts: 1 }));
});

describe("manual Agent pause", () => {
  it("keeps the active approval answerable, accepts queued work and releases remaining work in order", async () => {
    const f = await setup();
    await f.create();
    await f.create("other", "other-c");
    expect((await f.post("/conversations", { id: "second-c", agentId: "a", cwd: f.directory })).statusCode).toBe(201);
    f.service.submit({ id: "active", conversationId: "c", input: "active" });
    await flush();
    f.store.bindNativeTurn("active", "turn");
    f.store.bindNativeThread("c", "thread");
    f.store.savePending({
      executionId: "active",
      conversationId: "c",
      requestId: 77,
      method: "item/commandExecution/requestApproval",
      attempt: 1,
      nativeTurnId: "turn",
      params: {},
    });
    expect((await f.post("/agents/a/pause", { paused: true })).json()).toMatchObject({ id: "a", manuallyPaused: true });
    await f.service.respond("active", 77, { attempt: 1, nativeTurnId: "turn", decision: "decline" });
    expect(f.store.pending()[0]?.state).toBe("submitted");
    for (const [id, conversationId] of [
      ["withdraw", "c"],
      ["first", "second-c"],
      ["second", "c"],
    ])
      f.service.submit({ id, conversationId, input: id });
    f.service.submit({ id: "other-e", conversationId: "other-c", input: "other" });
    await f.service.cancel("withdraw");
    f.starts[0]!.result.resolve({});
    await vi.waitFor(() => expect(f.store.execution("active")?.status).toBe("completed"));
    expect(f.store.execution("first")).toMatchObject({ status: "queued", attempts: 0 });
    expect(f.store.execution("withdraw")?.status).toBe("cancelled");
    expect(f.starts.map((start) => start.request.execution.id)).toEqual(["active", "other-e"]);
    expect((await f.post("/agents/a/pause", { paused: false })).json()).toMatchObject({ manuallyPaused: false });
    await vi.waitFor(() => expect(f.starts[2]?.request.execution.id).toBe("first"));
    f.starts[2]!.result.resolve({});
    await vi.waitFor(() => expect(f.starts[3]?.request.execution.id).toBe("second"));
  });

  it("admits a Cron message into the same paused queue", async () => {
    const f = await setup();
    await f.create();
    f.service.setAgentPaused("a", true);
    f.service.cron.create({
      id: "plan",
      name: "Fixture",
      expression: "0 9 * * *",
      action: { type: "agent.message", payload: { conversationId: "c", input: "scheduled" } },
    });
    f.service.cron.start();
    const run = f.service.cron.runNow("plan", "manual");
    await flush();
    expect(f.store.execution(run.executionId)).toMatchObject({ status: "queued", attempts: 0 });
    expect(f.starts).toHaveLength(0);
    f.service.setAgentPaused("a", false);
    await vi.waitFor(() => expect(f.starts[0]?.request.execution.id).toBe(run.executionId));
  });
  it("restores held work across graceful restart in original order and leaves the pause persisted", async () => {
    const f = await setup();
    await f.create();
    const prompt = f.service.agentDocuments("a").prompt;
    const frozen = f.service.saveAgentDocument("a", "prompt", prompt.hash, "synthetic restart prompt");
    f.service.createConversation({ id: "restart-chat", agentId: "a", cwd: f.directory });
    f.service.saveAgentDocument("a", "prompt", frozen.hash, "changed after freezing");
    await f.post("/agents/a/pause", { paused: true });
    f.service.submit({ id: "first", conversationId: "restart-chat", input: "first" });
    f.service.submit({ id: "second", conversationId: "restart-chat", input: "second" });
    await f.service.stopOwnedExecutions();
    expect(f.store.execution("first")).toMatchObject({ status: "queued", attempts: 0 });
    const restartedStore = new RuntimeStorage(f.path);
    const restartedStarts: string[] = [];
    const restartedPrompts: (string | undefined)[] = [];
    const started = deferred<{ output?: string }>();
    const restarted = new RuntimeService({
      store: restartedStore,
      executable: process.execPath,
      agentDataDirectory: join(f.directory, "agents"),
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: false,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start(request) {
          restartedStarts.push(request.execution.id);
          restartedPrompts.push(request.conversation.promptSnapshot?.text);
          return { completion: started.promise, cancel: async () => started.resolve({}) };
        },
        respondApproval: async () => {},
        respondUserInput: async () => {},
      }),
    });
    try {
      expect(restartedStore.agents()[0]?.manuallyPaused).toBe(true);
      expect(restartedStore.conversation("restart-chat")?.promptSnapshot?.text).toBe("synthetic restart prompt");
      expect(restarted.conversationProjection().find((item) => item.id === "restart-chat")).not.toHaveProperty(
        "promptSnapshot",
      );
      await flush();
      expect(restartedStarts).toEqual([]);
      restarted.setAgentPaused("a", false);
      await vi.waitFor(() => expect(restartedStarts).toEqual(["first"]));
      started.resolve({});
      await vi.waitFor(() => expect(restartedStarts).toEqual(["first", "second"]));
      expect(restartedPrompts).toEqual(["synthetic restart prompt", "synthetic restart prompt"]);
    } finally {
      started.resolve({});
      await flush();
      await restarted.stopOwnedExecutions();
      restartedStore.close();
    }
  });
});

it("retains only redacted historical previews when credentials disappear, including shared prompts and native threads", async () => {
  const f = await setup();
  await f.create();
  const firstSecret = "RETIRED_ALPHA_PRIVATE_TOKEN";
  const secondSecret = "RETIRED_BETA_PRIVATE_TOKEN";
  const profile = configureFixtureAgent(f.service, "a", firstSecret);
  const rotate = (expectedRevision: number, key: string) =>
    f.service.engineConfigurations.update(profile.id, {
      expectedRevision,
      name: "Fixture",
      model: `fixture-model-${expectedRevision}`,
      authentication: { kind: "api-key", key },
    });
  const files = new AgentFiles(join(f.directory, "agents"));
  await writeFile(files.paths("a").prompt, `Prompt example ${firstSecret} / ${secondSecret}`);
  await writeFile(files.paths("a").memory, `Background example ${firstSecret} / ${secondSecret}`);
  f.store.saveAgentMemorySettings("a", '{"memory":true,"recent":false}');
  await f.post("/conversations", { id: "archive", agentId: "a", cwd: f.directory });
  const callback = f.callbacks();
  const read = (executionId: string) => f.service.tracePageWithContext("archive", { executionId, contextAttempt: 1 });
  await f.post("/executions", { id: "alpha", conversationId: "archive", input: "first" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(1));
  await callback.sessions.save("archive", "saved-thread");
  await callback.onTurnStarted!("alpha", "saved-thread", "alpha-turn");
  callback.onTraceContext!({
    executionId: "alpha",
    attempt: 1,
    nativeThreadId: "saved-thread",
    nativeTurnId: "alpha-turn",
    limited: false,
  });
  const sessions = join(f.directory, "codex-homes", "a", "sessions", "2026", "12", "17");
  await mkdir(sessions, { recursive: true });
  const rollout = join(sessions, "rollout-2026-12-17-saved-thread.jsonl");
  const writeRollout = (text: string) =>
    writeFile(
      rollout,
      JSON.stringify({ type: "session_meta", payload: { id: "saved-thread", base_instructions: { text } } }) + "\n",
    );
  await writeRollout(`Native example ${firstSecret} / ${secondSecret}`);
  f.starts[0]!.result.resolve({ output: "done" });
  await vi.waitFor(() => expect(f.store.execution("alpha")?.status).toBe("completed"));
  rotate(1, firstSecret);
  expect(f.store.traces.preview("prompt", "archive")).toBeUndefined();
  const restartedStore = new RuntimeStorage(f.path);
  const restarted = new RuntimeService({ store: restartedStore, agentDataDirectory: join(f.directory, "agents") });
  try {
    const context = (await restarted.tracePageWithContext("archive", { executionId: "alpha", contextAttempt: 1 }))
      .context;
    expect(context?.prompt?.text).toContain("Prompt example [REDACTED]");
    expect(context?.baseInstructions?.text).toContain("Native example [REDACTED]");
  } finally {
    await restarted.stopOwnedExecutions();
    restartedStore.close();
  }
  expect((await read("alpha")).context?.baseInstructions?.text).toContain("Native example [REDACTED]");
  rotate(2, secondSecret);
  const storedPreviews = [
    f.store.traces.preview("prompt", "archive"),
    f.store.traces.preview("background", "alpha"),
    f.store.traces.preview("base", JSON.stringify(["archive", "saved-thread"])),
  ];
  for (const preview of storedPreviews) expect(preview?.text).toContain("[REDACTED] / [REDACTED]");
  await writeRollout("Unverified replacement");
  expect((await read("alpha")).context?.prompt?.text).toContain("Prompt example [REDACTED] / [REDACTED]");

  await f.post("/executions", { id: "beta", conversationId: "archive", input: "second" });
  await vi.waitFor(() => expect(f.starts).toHaveLength(2));
  await callback.onTurnStarted!("beta", "saved-thread", "beta-turn");
  callback.onTraceContext!({
    executionId: "beta",
    attempt: 1,
    nativeThreadId: "saved-thread",
    nativeTurnId: "beta-turn",
    limited: false,
  });
  f.starts[1]!.result.resolve({ output: "done" });
  await vi.waitFor(() => expect(f.store.execution("beta")?.status).toBe("completed"));
  rotate(3, "KEEP_GAMMA_PRIVATE_TOKEN");

  for (const id of ["alpha", "beta"]) {
    const context = (await read(id)).context;
    expect(context?.prompt?.text).toContain("Prompt example [REDACTED] / [REDACTED]");
    expect(context?.baseInstructions?.text).toBe("Native example [REDACTED] / [REDACTED]");
    expect(JSON.stringify(context)).not.toContain("Unverified replacement");
  }
  expect((await read("alpha")).context?.background?.text).toContain("Background example [REDACTED] / [REDACTED]");
  expect((await read("beta")).context?.background).toBeUndefined();
  expect((await read("beta")).context?.limited).toBe(true);
  expect(
    [...f.service.engineConfigurations.store.versions()].filter((key) => key.startsWith(profile.id + ":")),
  ).toEqual([`${profile.id}:4`]);
});
