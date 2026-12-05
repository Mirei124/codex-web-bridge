import { describe, expect, it, vi } from "vitest";
import { BeforeStartCancellation, BeforeStartConfigurationConflict, EngineFailure, Runtime } from "./index.js";
import type { BuiltInModuleContext, EngineAdapter, EngineStartRequest, RuntimeOptions } from "./index.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function fixture(options: Partial<RuntimeOptions> = {}) {
  const starts: Array<{
    request: EngineStartRequest;
    result: ReturnType<typeof deferred<{ output?: string }>>;
    stop: ReturnType<typeof deferred<void>>;
  }> = [];
  const engine: EngineAdapter = {
    id: "controlled",
    capabilities: { changeDirectoryInSession: false, insertAtToolBoundary: false, releaseExecutionWhileWaiting: false },
    start(request) {
      const result = deferred<{ output?: string }>();
      const stop = deferred<void>();
      starts.push({ request, result, stop });
      return { completion: result.promise, cancel: () => stop.promise };
    },
  };
  const runtime = new Runtime({ authorize: () => {}, ...options });
  runtime.registerEngine(engine);
  runtime.createAgent({ id: "a", engine: engine.id });
  runtime.createAgent({ id: "b", engine: engine.id });
  runtime.createConversation({ id: "one", agentId: "a", cwd: "/tmp/a" });
  runtime.createConversation({ id: "two", agentId: "a", cwd: "/tmp/b" });
  runtime.createConversation({ id: "other", agentId: "b", cwd: "/tmp/c" });
  const submit = (id: string, conversationId = "one") => runtime.submit({ id, conversationId, input: id });
  return { runtime, starts, submit, engine };
}

describe("Runtime scheduling", () => {
  it("cancels before start without self-wait, adapter invocation or retries and advances FIFO", async () => {
    const { runtime, starts, submit } = fixture({
      authorize: (execution) => {
        if (execution.id === "cancelled") throw new BeforeStartCancellation("suppressed");
      },
    });
    submit("cancelled");
    submit("next");
    await flush();
    expect(runtime.getExecution("cancelled")).toMatchObject({ status: "cancelled", attempts: 0 });
    expect(starts.map((start) => start.request.execution.id)).toEqual(["next"]);
  });
  it("resumes only settled never-started entries without resetting an attempted execution", async () => {
    let deny = true;
    const { runtime, submit, starts } = fixture({
      authorize: () => {
        if (deny) throw new Error("temporarily blocked");
      },
    });
    submit("blocked");
    await flush();
    expect(runtime.getExecution("blocked")).toMatchObject({ status: "failed", attempts: 0 });
    deny = false;
    runtime.resumeUnstarted("blocked");
    await flush();
    expect(starts).toHaveLength(1);
    expect(() => runtime.resumeUnstarted("blocked")).toThrow("never-started");
    starts[0]!.result.resolve({ output: "done" });
    await flush();
    expect(() => runtime.resumeUnstarted("blocked")).toThrow("never-started");
  });
  it("serializes an Agent across conversations while other Agents advance independently", async () => {
    const { runtime, starts, submit } = fixture();
    submit("first");
    submit("second", "two");
    submit("parallel", "other");
    await flush();
    expect(starts.map((s) => s.request.execution.id)).toEqual(["first", "parallel"]);
    starts[0].result.resolve({ output: "done" });
    await flush();
    expect(starts.map((s) => s.request.execution.id)).toEqual(["first", "parallel", "second"]);
    expect(runtime.getExecution("first")).toMatchObject({ status: "completed", output: "done", attempts: 1 });
  });

  it("keeps the slot until cancellation is confirmed and ignores late completion", async () => {
    const { runtime, starts, submit } = fixture();
    submit("first");
    submit("second");
    await flush();
    const cancellation = runtime.cancel("first");
    await flush();
    expect(starts).toHaveLength(1);
    expect(runtime.getExecution("first").status).toBe("running");
    starts[0].stop.resolve();
    await cancellation;
    await flush();
    expect(starts).toHaveLength(2);
    starts[0].result.resolve({ output: "late" });
    await flush();
    expect(runtime.getExecution("first").status).toBe("cancelled");
  });

  it("propagates a failed stop without advancing the queue and permits another stop attempt", async () => {
    const { runtime, starts, submit } = fixture();
    submit("first");
    submit("second");
    await flush();
    const stop = runtime.cancel("first");
    starts[0].stop.reject(new Error("cannot confirm stop"));
    await expect(stop).rejects.toThrow("cannot confirm stop");
    expect(runtime.getExecution("first").status).toBe("running");
    expect(starts).toHaveLength(1);
    starts[0].result.resolve({});
    await flush();
    expect(starts).toHaveLength(2);
  });

  it("cancels queued work without starting it or releasing another execution's slot", async () => {
    const { runtime, starts, submit } = fixture();
    submit("first");
    submit("queued");
    submit("last");
    await flush();
    await runtime.cancel("queued");
    expect(starts).toHaveLength(1);
    starts[0].result.resolve({});
    await flush();
    expect(starts[1].request.execution.id).toBe("last");
  });

  it("does not start cancelled work after a delayed authorization check", async () => {
    const grant = deferred<void>();
    const { runtime, starts, submit } = fixture({ authorize: () => grant.promise });
    submit("first");
    await flush();
    const stop = runtime.cancel("first");
    grant.resolve();
    await stop;
    await flush();
    expect(starts).toHaveLength(0);
    expect(runtime.getExecution("first").status).toBe("cancelled");
  });

  it("retries only explicitly safe failures, at most three times, then advances", async () => {
    const { runtime, starts, submit } = fixture();
    submit("first");
    submit("next");
    await flush();
    for (let i = 0; i < 4; i++) {
      starts[i].result.reject(new EngineFailure("safe transient", true));
      await flush();
    }
    expect(runtime.getExecution("first")).toMatchObject({ status: "failed", attempts: 4 });
    expect(starts[4].request.execution.id).toBe("next");
  });

  it("never retries an unknown outcome and gates every submission through authorization", async () => {
    const authorize = vi.fn().mockImplementation((e) => {
      if (e.id === "denied") throw new Error("denied");
    });
    const { runtime, starts, submit } = fixture({ authorize });
    submit("unknown");
    submit("denied");
    submit("allowed");
    await flush();
    starts[0].result.reject(new Error("transport lost, result unknown"));
    await flush();
    expect(runtime.getExecution("unknown").attempts).toBe(1);
    expect(runtime.getExecution("denied")).toMatchObject({ status: "failed", attempts: 0 });
    expect(starts.map((s) => s.request.execution.id)).toEqual(["unknown", "allowed"]);
    expect(authorize).toHaveBeenCalledTimes(3);
  });

  it("contains observer errors and records hook failures without invoking the engine", async () => {
    const onObserverError = vi.fn();
    const { runtime, starts, submit } = fixture({
      onEvent: () => {
        throw new Error("observer");
      },
      onObserverError,
    });
    runtime.registerHook({
      id: "policy",
      beforeExecution: (e) => {
        if (e.id === "blocked") throw new Error("hook rejected");
      },
    });
    const events: string[] = [];
    runtime.subscribe((e) => {
      events.push(e.conversationId);
    });
    submit("blocked");
    submit("allowed", "two");
    await flush();
    expect(runtime.getExecution("blocked").status).toBe("failed");
    expect(starts[0].request.execution.id).toBe("allowed");
    expect(events).toContain("two");
    expect(onObserverError).toHaveBeenCalled();
  });

  it("copies and freezes a conversation prompt snapshot independently from the caller", () => {
    const { runtime } = fixture();
    const promptSnapshot = { hash: "h", text: "original" };
    const value = runtime.createConversation({ id: "frozen", agentId: "a", cwd: "/tmp", promptSnapshot });
    promptSnapshot.text = "changed by caller";
    expect(value.promptSnapshot?.text).toBe("original");
    expect(Object.isFrozen(value.promptSnapshot)).toBe(true);
  });
  it("rejects duplicate identities and unverified directory changes", () => {
    const { runtime, engine } = fixture();
    expect(() => runtime.registerEngine(engine)).toThrow("already registered");
    expect(() => runtime.createAgent({ id: "a", engine: engine.id })).toThrow("already exists");
    expect(() => runtime.createConversation({ id: "one", agentId: "b", cwd: "/tmp" })).toThrow("already exists");
    expect(() => runtime.changeDirectory("one", "/new")).toThrow("会话工作目录已固定");
  });
  it("reauthorizes retries and fences output from previous attempts", async () => {
    const output = vi.fn();
    const authorize = vi.fn().mockImplementation((e) => {
      if (e.attempts > 1) throw new Error("grant revoked");
    });
    const { runtime, starts, submit } = fixture({
      authorize,
      onEvent: (event) => {
        if (event.type === "execution.output") output(event.text);
      },
    });
    submit("first");
    await flush();
    starts[0].result.reject(new EngineFailure("safe", true));
    await flush();
    starts[0].request.emitOutput("stale");
    starts[1].request.emitOutput("current");
    expect(output.mock.calls).toEqual([["current"]]);
    starts[1].result.reject(new EngineFailure("safe", true));
    await flush();
    expect(starts).toHaveLength(2);
    expect(runtime.getExecution("first")).toMatchObject({ status: "failed", error: "grant revoked", attempts: 2 });
  });

  it("routes module submissions through the same authorization and queue boundary", async () => {
    const { runtime, starts } = fixture({
      authorize: () => {
        throw new Error("not permitted");
      },
    });
    let context!: BuiltInModuleContext;
    runtime.registerModule({
      id: "cron",
      setup(value) {
        context = value;
      },
    });
    context.submit({ id: "scheduled", conversationId: "one", input: "hello" });
    await flush();
    expect(starts).toHaveLength(0);
    expect(runtime.getExecution("scheduled").status).toBe("failed");
    expect(() => runtime.registerModule({ id: "cron", setup() {} })).toThrow("already registered");
  });
  it("rolls back failed module registration without submitting side effects", async () => {
    const { runtime, starts, submit } = fixture();
    expect(() =>
      runtime.registerModule({
        id: "bad",
        setup(context) {
          context.beforeExecution(() => {
            throw new Error("orphaned hook");
          });
          context.submit({ id: "during-setup", conversationId: "one", input: "bad" });
        },
      }),
    ).toThrow("during registration");
    runtime.registerModule({ id: "bad", setup() {} });
    submit("first");
    await flush();
    expect(starts).toHaveLength(1);
    expect(() => runtime.getExecution("during-setup")).toThrow("Unknown execution");
  });
});

it("continues a blocked original without spending a retry and preserves its position behind an active conversation", async () => {
  let conflict = true;
  const { runtime, submit, starts } = fixture({
    authorize: (execution) => {
      if (execution.id === "first" && conflict) throw new BeforeStartConfigurationConflict("unsupported model");
    },
  });
  submit("first");
  submit("follower");
  submit("other-ready", "two");
  await flush();
  expect(runtime.getExecution("first")).toMatchObject({ status: "configuration-blocked", attempts: 0 });
  expect(runtime.getExecution("follower")).toMatchObject({ status: "queued", attempts: 0 });
  expect(starts.map((item) => item.request.execution.id)).toEqual(["other-ready"]);
  conflict = false;
  runtime.continueConfigurationConflict("first");
  await flush();
  expect(starts).toHaveLength(1);
  starts[0].result.resolve({ output: "done" });
  await flush();
  expect(starts[1].request.execution).toMatchObject({ id: "first", attempts: 1 });
  starts[1].result.resolve({ output: "done" });
  await flush();
  expect(starts[2].request.execution).toMatchObject({ id: "follower", attempts: 1 });
});
