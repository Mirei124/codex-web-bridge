import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { NativeExecutionControl } from "./control.js";
import type { NativeExecutionNotice, NativeSessionExecutionService, NativeTurnResult } from "./execution.js";

it("retains native request identities across restart without replaying active requests", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns08-red-"));
  const path = join(root, "runtime.sqlite");
  let storage = new RuntimeStorage(path);
  try {
    storage.nativeSessions.addExecutionRequest({
      requestId: "request",
      fingerprint: "intent",
      engine: "claude",
      state: "active",
    });
    storage.close();
    storage = new RuntimeStorage(path);
    storage.nativeSessions.pauseExecutionQueues();
    expect(storage.nativeSessions.executionRequest("request")).toMatchObject({
      state: "unknown",
      fingerprint: "intent",
    });
  } finally {
    storage.close();
    await rm(root, { recursive: true, force: true });
  }
});

it("holds FIFO after a foreign append even when the display cache was refreshed, and rejects stale confirmation", async () => {
  const harness = await setup();
  const { control, target, turns, called, pending, storage } = harness;
  const one = { ...target, requestId: "one", input: "identical text" };
  const two = { ...target, requestId: "two", input: "identical text" };
  try {
    expect(control.enqueue(one).state).toBe("queued");
    await eventually(() => expect(called).toEqual(["identical text"]));
    expect(control.enqueue(two).state).toBe("queued");
    turns.push({ id: "one-native", digest: "own" }, { id: "external", digest: "foreign" });
    await control.read(target);
    pending.shift()!({ state: "completed", nativeTurnId: "one-native" });
    await eventually(async () => expect((await control.read(target)).pause).toBe("history"));
    const view = await control.read(target);
    expect(view.queue).toEqual([expect.objectContaining({ requestId: "two", state: "queued" })]);
    turns.push({ id: "external-again", digest: "foreign" });
    await expect(
      control.confirm({
        ...target,
        requestId: "two",
        revision: view.revision,
        historyVersion: view.historyVersion!,
      }),
    ).rejects.toThrow(/历史或队列已改变/);
    expect(called).toHaveLength(1);
    const latest = await control.read(target);
    await control.confirm({
      ...target,
      requestId: "two",
      revision: latest.revision,
      historyVersion: latest.historyVersion!,
    });
    await eventually(() => expect(called).toHaveLength(2));
    expect(storage.nativeSessions.executionRequest("two")?.input).toBeNull();
    turns.push({ id: "two-native", digest: "own two" });
    pending.shift()!({ state: "completed", nativeTurnId: "two-native" });
    await control.drained();
    expect(control.lookup("codex", "one")).toMatchObject({ state: "completed", nativeTurnId: "one-native" });
    expect(control.enqueue(two)).toMatchObject({ state: "completed" });
  } finally {
    await harness.close();
  }
});

it("releases only queued work after unknown is checked and advances past an exact own turn", async () => {
  const harness = await setup();
  const { control, target, turns, called, pending } = harness;
  try {
    control.enqueue({ ...target, requestId: "lost", input: "first" });
    await eventually(() => expect(called).toEqual(["first"]));
    control.enqueue({ ...target, requestId: "kept", input: "second" });
    control.enqueue({ ...target, requestId: "cancelled", input: "never send" });
    control.enqueue({ ...target, requestId: "next", input: "third" });
    expect(control.cancel({ ...target, requestId: "cancelled" }).state).toBe("cancelled");
    pending.shift()!({ state: "unknown", nativeTurnId: "lost-native" });
    await eventually(async () => expect((await control.read(target)).pause).toBe("unknown"));
    const view = await control.read(target);
    expect(view.queue.map(({ state }) => state)).toEqual(["unknown", "queued", "queued"]);
    await control.confirm({
      ...target,
      requestId: "lost",
      revision: view.revision,
      historyVersion: view.historyVersion!,
    });
    await eventually(() => expect(called).toEqual(["first", "second"]));
    turns.push({ id: "kept-native", digest: "proved" });
    pending.shift()!({ state: "completed", nativeTurnId: "kept-native" });
    await eventually(() => expect(called).toEqual(["first", "second", "third"]));
    expect(control.lookup("codex", "lost")?.state).toBe("unknown");
    expect((await control.read(target)).pending).toEqual([]);
    turns.push({ id: "next-native", digest: "third" });
    pending.shift()!({ state: "completed", nativeTurnId: "next-native" });
  } finally {
    await harness.close();
  }
});

it("keeps an ambiguous steer bound to its owning turn and never sends it twice", async () => {
  const harness = await setup();
  const { control, target, turns, called, pending, steer } = harness;
  try {
    control.enqueue({ ...target, requestId: "running", input: "first" });
    await eventually(() => expect(called).toEqual(["first"]));
    control.enqueue({ ...target, requestId: "behind", input: "second" });
    const request = {
      ...target,
      requestId: "running",
      operationId: "steering",
      nativeTurnId: "own-identity",
      input: "interrupt with note",
    };
    await expect(control.steer({ ...request, nativeTurnId: "wrong" })).rejects.toThrow(/当前回合/);
    const uncertain = await control.steer(request);
    expect(uncertain).toMatchObject({ requestId: "steering", state: "unknown", associationId: target.associationId });
    await expect(control.steer(request)).resolves.toEqual(uncertain);
    expect(steer).toHaveBeenCalledTimes(1);
    turns.push({ id: "own-identity", digest: "own" });
    pending.shift()!({ state: "completed", nativeTurnId: "own-identity" });
    await control.drained();
    const latest = await control.read(target);
    expect(latest.pause).toBe("unknown");
    expect(latest.queue.map(({ requestId }) => requestId)).toEqual(["behind", "steering"]);
    expect(called).toEqual(["first"]);
    await control.confirm({
      ...target,
      requestId: "behind",
      revision: latest.revision,
      historyVersion: latest.historyVersion!,
    });
    await eventually(() => expect(called).toEqual(["first", "second"]));
    pending.shift()!({ state: "cancelled" });
  } finally {
    await harness.close();
  }
});

it("preserves an unstarted permission-bound request without replaying its mode after restart", async () => {
  const harness = await setup("claude");
  const { control, target, called, pending, modes, storage } = harness;
  let reopened: NativeExecutionControl | undefined;
  try {
    const queued = { ...target, requestId: "requires-explicit-mode", input: "first" };
    expect(() => control.enqueue({ ...queued, permissionMode: "bypassPermissions" })).toThrow();
    expect(storage.nativeSessions.executionRequest(queued.requestId)).toBeUndefined();
    harness.occupancy.mockResolvedValue("uncertain");
    control.enqueue({ ...queued, permissionMode: "plan" });
    await control.drained();
    expect(storage.nativeSessions.executionChoice(queued.requestId)).toEqual({ needsPermission: true });
    expect(called).toEqual([]);
    control.seal();
    harness.occupancy.mockResolvedValue("available");
    reopened = harness.makeControl();
    const state = await reopened.read(target);
    expect(state.pause).toBe("restart");
    const ack = {
      ...target,
      requestId: queued.requestId,
      revision: state.revision,
      historyVersion: state.historyVersion!,
    };
    await expect(reopened.confirm(ack)).rejects.toThrow(/临时权限已失效/);
    expect((await reopened.read(target)).pause).toBe("permission");
    await expect(reopened.confirm({ ...ack, permissionMode: "bypassPermissions" })).rejects.toThrow();
    expect(called).toEqual([]);
    await reopened.confirm({ ...ack, permissionMode: "plan" });
    await eventually(() => expect(modes).toEqual(["plan"]));
    expect(storage.nativeSessions.executionChoice(queued.requestId)).toBeUndefined();
    pending.shift()!({ state: "cancelled", nativeTurnId: "own-identity" });
  } finally {
    reopened?.seal();
    for (const resolve of pending) resolve({ state: "cancelled" });
    await reopened?.drained();
    await harness.close();
  }
});

const eventually = (check: () => unknown) => vi.waitFor(check, { interval: 5 });

async function setup(engine: "codex" | "claude" = "codex") {
  const root = await mkdtemp(join(tmpdir(), "cwb-ns08-"));
  const storage = new RuntimeStorage(join(root, "runtime.sqlite"));
  const runtime = new RuntimeService({ store: storage, agentDataDirectory: join(root, "managed") });
  const source = { engine, deviceId: runtime.nativeSessions.deviceId, environmentId: "a".repeat(64) };
  const proof = await runtime.nativeSessions.confirmDiscovered({
    ...source,
    instanceId: runtime.instanceId,
    nativeId: "original",
    cwd: root,
    kind: "top-level",
  });
  const { associationId } = runtime.nativeSessions.associate({ source, proof, requestId: "link", projectId: null });
  const target = { source, associationId };
  const turns = [{ id: "original", digest: "external baseline" }];
  const branches: typeof turns = [];
  const called: string[] = [];
  const modes: (string | undefined)[] = [];
  const pending: ((result: NativeTurnResult) => void)[] = [];
  const steer = vi.fn().mockRejectedValue(new Error("ack lost"));
  const driver = {
    steer,
    continue(
      input: { input: string; permissionMode?: string },
      notice: (event: NativeExecutionNotice) => void,
      admission: { verify(): Promise<void>; commit(): void },
    ) {
      const completion = (async () => {
        await admission.verify();
        admission.commit();
        called.push(input.input);
        modes.push(input.permissionMode);
        notice({ type: "started", nativeId: "original", nativeTurnId: "own-identity" });
        return new Promise<NativeTurnResult>((resolve) => pending.push(resolve));
      })();
      return { completion, cancel: async () => pending.shift()?.({ state: "cancelled" }) };
    },
    confirmUnknown() {},
    forget() {},
  } as unknown as NativeSessionExecutionService;
  vi.spyOn(runtime.nativeSessionCache, "refresh").mockImplementation(async (_target, verified) => {
    verified?.({
      session: { nativeId: "original", cwd: root, archived: false, title: "test", firstPrompt: "" },
      turns: [],
      controlTurns: [...turns],
      branchEvidence: [...branches],
    });
    return { associationId, state: "ready" };
  });
  const occupancy = vi.spyOn(runtime.nativeHistory, "occupancy").mockResolvedValue("available");
  const makeControl = () =>
    new NativeExecutionControl({
      drivers: { codex: driver, claude: driver },
      links: runtime.nativeSessions,
      cache: runtime.nativeSessionCache,
      history: runtime.nativeHistory,
      ledger: storage.nativeSessions,
      assertWritable: () => {},
      write: (operation) => operation(),
    });
  const control = makeControl();
  return {
    control,
    makeControl,
    occupancy,
    modes,
    target,
    turns,
    branches,
    called,
    pending,
    storage,
    steer,
    async close() {
      control.seal();
      for (const resolve of pending) resolve({ state: "cancelled" });
      await control.drained();
      await runtime.stopOwnedExecutions();
      storage.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

it("can start a new queue after cancelling the last paused item, while still checking the current writer", async () => {
  const harness = await setup();
  const { control, target, occupancy, called } = harness;
  try {
    occupancy.mockResolvedValue("occupied");
    control.enqueue({ ...target, requestId: "first", input: "first draft" });
    await eventually(() => expect(control.activity(target).pause).toBe("occupied"));
    control.enqueue({ ...target, requestId: "second", input: "second draft" });
    control.cancel({ ...target, requestId: "first" });
    expect(control.activity(target).pause).toBe("occupied");
    control.cancel({ ...target, requestId: "second" });
    expect(control.activity(target)).toMatchObject({ queue: [] });
    expect(control.activity(target).pause).toBeUndefined();
    control.enqueue({ ...target, requestId: "third", input: "new draft" });
    await eventually(() => expect(control.activity(target).pause).toBe("occupied"));
    expect(called).toEqual([]);
  } finally {
    await harness.close();
  }
});

it("pauses for unseen Claude branch changes despite accepted risk and continues after fresh confirmation", async () => {
  const harness = await setup("claude");
  const { control, target, turns, branches, called, pending, occupancy } = harness;
  try {
    occupancy.mockResolvedValue("uncertain");
    for (const requestId of ["first", "second", "third"]) {
      control.enqueue({ ...target, requestId, input: requestId, acknowledgeRisk: true });
      if (requestId === "first") await eventually(() => expect(called).toEqual(["first"]));
    }
    turns.push({ id: "own-first", digest: "first shown" });
    branches.push({ id: "external", digest: "unseen user" });
    pending.shift()!({ state: "completed", nativeTurnId: "own-first" });
    await control.drained();
    const original = await control.read(target);
    expect(original.pause).toBe("history");
    expect(called).toEqual(["first"]);

    const confirmation = { ...target, requestId: "second", revision: original.revision, acknowledgeRisk: true };
    branches.push({ id: "external", digest: "unseen reply" });
    await expect(control.confirm({ ...confirmation, historyVersion: original.historyVersion! })).rejects.toThrow(
      /历史或队列已改变/,
    );
    expect(called).toEqual(["first"]);
    const updated = await control.read(target);
    await control.confirm({ ...confirmation, historyVersion: updated.historyVersion! });
    await eventually(() => expect(called).toEqual(["first", "second"]));
    turns.push({ id: "own-second", digest: "second shown" });
    pending.shift()!({ state: "completed", nativeTurnId: "own-second" });
    await eventually(() => expect(called).toEqual(["first", "second", "third"]));
    turns.push({ id: "own-third", digest: "third shown" });
    pending.shift()!({ state: "completed", nativeTurnId: "own-third" });
    await control.drained();
    expect((await control.read(target)).pause).toBeUndefined();
  } finally {
    await harness.close();
  }
});
