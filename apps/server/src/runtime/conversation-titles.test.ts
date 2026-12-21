import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineFailure, EngineOutcomeUnknown, type Conversation } from "@cwb/runtime-core";
import { RuntimeService } from "./service.js";
import { configureFixtureAgent } from "./engine-configuration/test-fixture.js";
import type { TitleEngineInput } from "./title-engine.js";
import { ConversationTitles } from "./conversation-titles.js";
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close();
});
async function setup(options: { holdMain?: boolean; timeoutMs?: number; stopInitiallyUnknown?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "cwb-titles-")),
    store = new RuntimeStorage(join(root, "runtime.sqlite")),
    main: Array<ReturnType<typeof deferred<{ output?: string; cancelled?: boolean }>>> = [],
    titles: Array<{
      input: TitleEngineInput;
      done: ReturnType<typeof deferred<{ output?: string; cancelled?: boolean }>>;
      cancel: ReturnType<typeof vi.fn>;
    }> = [];
  let canStop = !options.stopInitiallyUnknown;
  const service = new RuntimeService({
    store,
    agentDataDirectory: join(root, "agents"),
    titleTimeoutMs: options.timeoutMs ?? 10_000,
    adapterFactory: () => ({
      id: "codex",
      capabilities: {
        changeDirectoryInSession: true,
        insertAtToolBoundary: false,
        releaseExecutionWhileWaiting: false,
      },
      respondApproval: async () => {},
      respondUserInput: async () => {},
      steerExecution: vi.fn(async () => {}),
      start: () => {
        const item = deferred<{ output?: string; cancelled?: boolean }>();
        main.push(item);
        if (!options.holdMain) queueMicrotask(() => item.resolve({ output: "first reply" }));
        return { completion: item.promise, cancel: async () => item.resolve({ cancelled: true }) };
      },
    }),
    titleFactory: (input) => {
      const done = deferred<{ output?: string; cancelled?: boolean }>(),
        cancel = vi.fn(async () => {
          if (!canStop) {
            input.onLifecycleError(Error("private diagnostic must not leak"));
            throw Error("owned title stop unconfirmed");
          }
          done.resolve({ cancelled: true });
        });
      titles.push({ input, done, cancel });
      return { completion: done.promise, cancel };
    },
  });
  service.createAgent({ id: "a", engine: "codex" });
  configureFixtureAgent(service, "a", "title-private-key");
  const defaults = service.workbenchPreferences();
  service.saveWorkbenchPreferences({
    expectedRevision: 0,
    defaultAgentId: "a",
    defaultCwd: defaults.defaultCwd,
    onboardingHandled: true,
  });
  closes.push(async () => {
    canStop = true;
    for (const item of main) item.resolve({ cancelled: true });
    await service.stopOwnedExecutions();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const start = () =>
    service.startConversation({
      id: "start",
      conversationId: "c",
      executionId: "e",
      preferencesRevision: 1,
      input: "topic title-private-key",
    });
  return {
    root,
    store,
    service,
    main,
    titles,
    start,
    allowStop: () => {
      canStop = true;
    },
  };
}
it("summarizes once without original prompt/resources, redacts known secrets and holds same-Agent FIFO until auxiliary completion", async () => {
  const f = await setup();
  const prompt = f.service.agentDocuments("a").prompt;
  f.service.saveAgentDocument("a", "prompt", prompt.hash, "DO_NOT_PASS_AGENT_PROMPT");
  await f.start();
  await vi.waitFor(() => expect(f.titles).toHaveLength(1));
  expect(f.store.execution("e")).toMatchObject({ status: "running", output: "first reply" });
  expect(f.titles[0].input.firstInput).toBe("topic [REDACTED]");
  expect(JSON.stringify(f.titles[0].input)).not.toContain("DO_NOT_PASS_AGENT_PROMPT");
  expect(f.titles[0].input.execution).not.toHaveProperty("resources");
  f.service.submit({ id: "next", conversationId: "c", input: "next message" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(f.main).toHaveLength(1);
  f.titles[0].done.resolve({ output: "总结 title-private-key" });
  await vi.waitFor(() => expect(f.store.execution("next")?.status).toBe("completed"));
  expect(f.main).toHaveLength(2);
  expect(f.titles).toHaveLength(1);
  expect(f.store.conversations()[0]).toMatchObject({
    title: "总结 [REDACTED]",
    titleSource: "automatic",
    titleRevision: 1,
    titleGeneration: { state: "applied", stopConfirmed: true },
  });
});
it("manual CAS before completion wins over the title and a manual title before the reply prevents any auxiliary call", async () => {
  const f = await setup();
  await f.start();
  await vi.waitFor(() => expect(f.titles).toHaveLength(1));
  f.service.renameConversation({ conversationId: "c", expectedRevision: 0, title: "手动名称" });
  f.titles[0].done.resolve({ output: "late automatic" });
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  expect(f.store.conversations()[0]).toMatchObject({
    title: "手动名称",
    titleSource: "manual",
    titleRevision: 1,
    titleGeneration: { state: "superseded", stopConfirmed: true },
  });
  const early = await setup({ holdMain: true });
  await early.start();
  await vi.waitFor(() => expect(early.main).toHaveLength(1));
  early.service.renameConversation({ conversationId: "c", expectedRevision: 0, title: "先手动命名" });
  early.main[0].resolve({ output: "first reply" });
  await vi.waitFor(() => expect(early.store.execution("e")?.status).toBe("completed"));
  expect(early.titles).toHaveLength(0);
});
it.each([new EngineFailure("failure", false), new EngineOutcomeUnknown("unknown response")])(
  "confirmed-stopped title failure preserves completed main reply and never retries (%s)",
  async (error) => {
    const f = await setup();
    await f.start();
    await vi.waitFor(() => expect(f.titles).toHaveLength(1));
    f.titles[0].done.reject(error);
    await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
    expect(f.store.execution("e")?.output).toBe("first reply");
    expect(f.store.conversations()[0].titleSource).toBe(
      error instanceof EngineOutcomeUnknown ? "provisional" : "automatic",
    );
    expect(f.store.conversations()[0].titleGeneration).toMatchObject({
      state: error instanceof EngineOutcomeUnknown ? "unknown" : "failed",
      stopConfirmed: true,
    });
    const history = f.store
      .eventsAfter(0)
      .flatMap(({ event }) =>
        event.type === "conversation.updated" && event.conversation.id === "c" && event.conversation.titleGeneration
          ? [event.conversation.titleGeneration]
          : [],
      );
    expect(history.map((value) => value.state)).toEqual([
      "running",
      error instanceof EngineOutcomeUnknown ? "unknown" : "failed",
    ]);
    expect(history[1]).toMatchObject({
      stopConfirmed: true,
      finishedAt: expect.any(String),
      error: expect.any(String),
    });
    expect(JSON.stringify(history)).not.toContain(error.message);
    if (!(error instanceof EngineOutcomeUnknown)) {
      const { title } = f.store.conversations()[0];
      expect(Array.from(title ?? "").length).toBeLessThanOrEqual(19);
      expect(title).not.toContain("title-private-key");
    }
    f.service.submit({ id: "next", conversationId: "c", input: "next" });
    await vi.waitFor(() => expect(f.store.execution("next")?.status).toBe("completed"));
    expect(f.titles).toHaveLength(1);
  },
);
it("timeout stops the actual auxiliary handle and completes the main reply without cancelling it", async () => {
  const f = await setup({ timeoutMs: 10 });
  await f.start();
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  expect(f.titles[0].cancel).toHaveBeenCalledTimes(1);
  expect(f.store.conversations()[0].titleGeneration).toMatchObject({ state: "failed", stopConfirmed: true });
  expect(f.store.browsers.cancelled("e", 1)).toBe(false);
});
it("explicit cancellation only stops the title, blocks stale steering, and confirms main completion", async () => {
  const f = await setup();
  await f.start();
  await vi.waitFor(() => expect(f.titles).toHaveLength(1));
  const current = f.store.execution("e")!;
  f.store.saveExecution({ ...current, nativeTurnId: "native-main" });
  await expect(
    f.service.steer({
      id: "steer",
      conversationId: "c",
      executionId: "e",
      attempt: current.attempts,
      nativeTurnId: "native-main",
      input: "append",
    }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(f.store.steering()).toHaveLength(0);
  expect((await f.service.cancel("e")).status).toBe("completed");
  expect(f.store.conversations()[0].titleGeneration).toMatchObject({ state: "cancelled", stopConfirmed: true });
  expect(f.titles[0].cancel).toHaveBeenCalledTimes(1);
});
it("cleanup unknown keeps the Agent owned, blocks main-history reconciliation, and strict stop retries only original handle", async () => {
  const f = await setup({ stopInitiallyUnknown: true });
  await f.start();
  await vi.waitFor(() => expect(f.titles).toHaveLength(1));
  await expect(f.service.stopOwnedExecutions()).rejects.toMatchObject({ remoteOnly: false });
  expect(f.store.execution("e")?.status).toBe("unknown");
  expect(f.store.conversations()[0].titleGeneration).toMatchObject({ state: "unknown", stopConfirmed: false });
  expect(f.service.conversationProjection()[0].titleGeneration?.canRetryStop).toBe(true);
  await expect(f.service.reconcile("e")).rejects.toThrow(/停止证明/);
  expect(f.titles).toHaveLength(1);
  f.allowStop();
  await f.service.stopOwnedExecutions();
  expect(f.store.execution("e")?.status).toBe("completed");
  expect(f.store.conversations()[0].titleGeneration?.stopConfirmed).toBe(true);
  expect(f.service.conversationProjection()[0].titleGeneration?.canRetryStop).toBe(false);
  expect(f.titles[0].cancel).toHaveBeenCalledTimes(2);
});
it("recovered durable started state remains unknown with no fabricated stop proof or automatic request", async () => {
  const store = new RuntimeStorage(":memory:");
  try {
    store.createAgent({ id: "a", engine: "codex" });
    const conversation: Conversation = {
      id: "c",
      agentId: "a",
      cwd: "/tmp",
      title: "temporary",
      titleSource: "provisional",
      titleGeneration: {
        executionId: "e",
        state: "running",
        startedAt: new Date().toISOString(),
        stopConfirmed: false,
      },
    };
    store.createConversation(conversation);
    const factory = vi.fn(),
      titles = new ConversationTitles({
        store,
        factory,
        publish: (value) => {
          store.updateConversation(value);
        },
        cleanupUnknown: () => {},
      });
    titles.recover();
    expect(store.conversations()[0].titleGeneration).toMatchObject({ state: "unknown", stopConfirmed: false });
    expect(titles.requiresStopProof("e")).toBe(true);
    expect(factory).not.toHaveBeenCalled();
  } finally {
    store.close();
  }
});
it("a cancel delivered at the auxiliary-start event prevents even launching its native factory", async () => {
  const f = await setup();
  let stopping: Promise<unknown> | undefined;
  f.service.subscribe((event) => {
    if (event.event.type === "conversation.updated" && event.event.conversation.titleGeneration?.state === "running")
      stopping ??= f.service.cancel("e");
  });
  await f.start();
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  await stopping;
  expect(f.titles).toHaveLength(0);
  expect(f.store.conversations()[0].titleGeneration).toMatchObject({ state: "cancelled", stopConfirmed: true });
});
it("cancellation while old browser cleanup is settling cannot launch a title after releasing the Agent", async () => {
  const f = await setup(),
    settlement = deferred<void>();
  const settle = vi.spyOn(f.service.browsers, "executionEnded").mockReturnValueOnce(settlement.promise);
  await f.start();
  await vi.waitFor(() => expect(settle).toHaveBeenCalled());
  const stopping = f.service.cancel("e");
  settlement.resolve();
  await stopping;
  await vi.waitFor(() => expect(f.store.execution("e")?.status).not.toBe("running"));
  expect(f.titles).toHaveLength(0);
});
it("never trusts a persisted retry hint or main terminal status as auxiliary stop proof", async () => {
  const f = await setup();
  f.service.createConversation({
    id: "orphan",
    agentId: "a",
    cwd: f.root,
    title: "temporary",
    titleSource: "provisional",
    titleGeneration: {
      executionId: "orphan-e",
      state: "unknown",
      startedAt: new Date().toISOString(),
      stopConfirmed: false,
      canRetryStop: true,
    },
  });
  f.store.createExecution({
    id: "orphan-e",
    agentId: "a",
    conversationId: "orphan",
    input: "old reply",
    status: "completed",
    attempts: 1,
  });
  expect(f.service.conversationProjection().find((value) => value.id === "orphan")?.titleGeneration?.canRetryStop).toBe(
    false,
  );
  await expect(f.service.cancel("orphan-e")).rejects.toMatchObject({ statusCode: 409 });
  await expect(f.service.reconcile("orphan-e")).rejects.toMatchObject({ statusCode: 409 });
  expect(f.store.conversations().find((value) => value.id === "orphan")?.titleGeneration?.stopConfirmed).toBe(false);
});

it("automatic title completion preserves preferences saved while the auxiliary job is pending", async () => {
  const f = await setup();
  await f.start();
  await vi.waitFor(() => expect(f.titles).toHaveLength(1));
  const saved = f.service.executionPreferences.save({
    id: "menu-during-title",
    conversationId: "c",
    expectedRevision: 0,
    model: "custom/title-safe",
    reasoningEffort: "engine-default",
  });
  f.titles[0].done.resolve({ output: "Automatically named" });
  await vi.waitFor(() => expect(f.store.conversations()[0].title).toBe("Automatically named"));
  expect(f.store.conversations()[0].executionPreferences).toEqual(saved.applied);
  expect(f.service.executionPreferences.read("c")).toEqual(saved.applied);
  await vi.waitFor(() => expect(f.store.execution("e")?.status).toBe("completed"));
  expect(() => f.service.changeDirectory("c", f.root)).toThrow("会话工作目录已固定");
  expect(f.service.executionPreferences.read("c")).toEqual(saved.applied);
});
