import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import type { BrowserControlRequest, BrowserControlReceipt, BrowserHostPort } from "@cwb/runtime-core";
import { BrowserToolCommands, type BrowserToolScope } from "./tool-commands.js";
import type { BrowserCommandRequest, BrowserCommandReceipt } from "@cwb/runtime-core";
import { BrowserService } from "./service.js";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => {
    resolve = ok;
  });
  return { promise, resolve };
}
const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup
    .splice(0)
    .reverse()
    .forEach((close) => close());
  vi.restoreAllMocks();
});
function fixture(hostEnabled = true) {
  const store = new RuntimeStorage(":memory:");
  cleanup.push(() => store.close());
  for (const agentId of ["a", "b"]) {
    store.createAgent({ id: agentId, engine: "codex" });
    store.createConversation({ id: `c-${agentId}`, agentId, cwd: "/tmp" });
    store.createExecution({
      id: `e-${agentId}`,
      conversationId: `c-${agentId}`,
      agentId,
      status: "running",
      attempts: 1,
      input: "task",
    });
  }
  let active = true;
  const applied = (request: BrowserControlRequest): BrowserControlReceipt => ({
    ...request,
    state: "applied",
    generation: request.generation ?? `gen-${request.agentId}`,
  });
  const host = {
    instanceId: "host-1",
    grant: vi.fn(async (request) => applied(request)),
    fence: vi.fn(async (request) => applied(request)),
    finish: vi.fn(async (request) => applied(request)),
    inspect: vi.fn(async (request) => applied(request)),
    close: vi.fn(async () => undefined),
  } satisfies BrowserHostPort;
  const options = {
    store,
    instanceId: "runtime-1",
    host: hostEnabled ? host : undefined,
    assertWritable() {},
    write: <T>(operation: () => T) => operation(),
    activeOwner: () => active,
  };
  const service = new BrowserService(options);
  const owner = { leaseId: "lease-a", executionId: "e-a", conversationId: "c-a", attempt: 1 };
  const claim = () => service.claim("a", owner);
  const takeover = (id = "take-1") =>
    service.takeOver("a", {
      id,
      expectedLeaseId: owner.leaseId,
      expectedRevision: service.snapshot("a").state.revision,
    });
  return {
    service,
    store,
    host,
    options,
    owner,
    claim,
    takeover,
    applied,
    deactivate() {
      active = false;
    },
  };
}
describe("durable per-Agent browser coordination", () => {
  it("keeps GET pure and missing-host writes unavailable", () => {
    const { service, store, claim, takeover } = fixture(false);
    expect(service.list()[0]).toMatchObject({ available: false, state: { revision: 0, phase: "idle" } });
    expect(store.browsers.states()).toEqual([]);
    expect(() => claim()).toThrowError(expect.objectContaining({ statusCode: 503 }));
    expect(() => takeover()).toThrowError(expect.objectContaining({ statusCode: 503 }));
  });
  it("persists a grant before host dispatch and isolates Agent occupancy", async () => {
    const { service, store, host, owner, applied } = fixture();
    host.grant.mockImplementation(async (request) => {
      expect(store.browsers.operation(request.id)?.state).toBe("pending");
      expect(store.browsers.state(request.agentId)?.phase).toBe("claiming");
      return applied(request);
    });
    await service.claim("a", owner);
    expect(() => service.claim("a", { ...owner, leaseId: "other" })).toThrow();
    await service.claim("b", { leaseId: "lease-b", executionId: "e-b", conversationId: "c-b", attempt: 1 });
    expect(service.list().map((snapshot) => snapshot.state.phase)).toEqual(["leased", "leased"]);
  });
  it("does not release the Agent/browser owner while takeover is in flight or human owns it", async () => {
    const { service, host, claim, takeover, applied } = fixture();
    await claim();
    const ack = deferred<BrowserControlReceipt>();
    host.fence.mockImplementationOnce(() => ack.promise);
    const taking = takeover();
    await vi.waitFor(() => expect(host.fence).toHaveBeenCalledTimes(1));
    expect(service.snapshot("a").state.phase).toBe("fencing");
    let settled = false;
    const ending = service.executionEnded("e-a", 1).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(service.snapshot("a").state.owner?.executionId).toBe("e-a");
    ack.resolve(applied(host.fence.mock.calls[0]![0]));
    await taking;
    await ending;
    await service.executionEnded("e-a", 1);
    expect(service.snapshot("a").state).toMatchObject({
      phase: "human",
      takeoverId: "take-1",
      owner: { executionId: "e-a" },
    });
    expect(host.fence).toHaveBeenCalledTimes(1);
  });
  it("does not accept a late grant after its native source execution ended", async () => {
    const { service, host, claim, deactivate, applied } = fixture();
    const ack = deferred<BrowserControlReceipt>();
    host.grant.mockImplementationOnce(() => ack.promise);
    const granting = claim();
    await vi.waitFor(() => expect(host.grant).toHaveBeenCalledTimes(1));
    deactivate();
    let settled = false;
    const ending = service.executionEnded("e-a", 1).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    ack.resolve(applied(host.grant.mock.calls[0]![0]));
    await granting;
    await ending;
    expect(service.snapshot("a").state.phase).toBe("idle");
    expect(host.fence).toHaveBeenCalledWith(expect.objectContaining({ kind: "release", generation: "gen-a" }));
  });
  it("deduplicates request IDs before revision validation and rejects content conflicts", async () => {
    const { service, host, claim, owner } = fixture();
    await claim();
    const input = {
      id: "take",
      expectedRevision: service.snapshot("a").state.revision,
      expectedLeaseId: owner.leaseId,
    };
    await service.takeOver("a", input);
    await service.takeOver("a", input);
    expect(host.fence).toHaveBeenCalledTimes(1);
    expect(() => service.takeOver("a", { ...input, expectedLeaseId: "other" })).toThrowError(
      expect.objectContaining({ statusCode: 409 }),
    );
  });
  it("returns the original request receipt even after another control operation became current", async () => {
    const { service, host, owner, claim } = fixture();
    await claim();
    const input = { id: "old", expectedRevision: service.snapshot("a").state.revision, expectedLeaseId: owner.leaseId };
    host.fence.mockImplementationOnce(async (request) => ({ ...request, state: "not-applied" }));
    await service.takeOver("a", input);
    await service.takeOver("a", { ...input, id: "new", expectedRevision: service.snapshot("a").state.revision });
    const readback = await service.takeOver("a", input);
    expect(readback.state.takeoverId).toBe("new");
    expect(readback.operation).toMatchObject({ request: { id: "old" }, state: "not-applied" });
    expect(host.fence).toHaveBeenCalledTimes(2);
  });
  it("reads unknown controls by original identity without resending or allowing a fresh identity escape", async () => {
    const { service, host, claim, takeover, applied } = fixture();
    await claim();
    host.fence.mockRejectedValueOnce(Error("lost response"));
    await takeover();
    expect(service.snapshot("a").operation?.state).toBe("unknown");
    expect(() => takeover("fresh-id")).toThrow("先核对");
    host.inspect.mockImplementation(async (request) => applied(request));
    await service.reconcile("a", "take-1");
    expect(service.snapshot("a").state.phase).toBe("human");
    expect(host.inspect).toHaveBeenCalledTimes(1);
    expect(host.fence).toHaveBeenCalledTimes(1);
  });
  it("never revives an applied grant merely because it was inspected", async () => {
    const { service, host, claim } = fixture();
    host.grant.mockRejectedValueOnce(Error("lost grant"));
    await claim();
    const operation = service.snapshot("a").operation!;
    await service.reconcile("a", operation.request.id);
    expect(service.snapshot("a").state).toMatchObject({ phase: "fenced", generation: "gen-a" });
    expect(service.snapshot("a").operation?.state).toBe("applied");
  });
  it("rejects malformed receipts and stores no injected secret fields", async () => {
    const { service, host, claim, takeover, applied, store } = fixture();
    await claim();
    host.fence.mockImplementationOnce(
      async (request) => ({ ...applied(request), debugToken: "not-for-storage" }) as any,
    );
    await takeover();
    expect(service.snapshot("a").state.phase).toBe("fenced");
    expect(JSON.stringify(store.browsers.states()) + JSON.stringify(service.snapshot("a"))).not.toContain(
      "not-for-storage",
    );
  });
  it("restores only fenced state after restart and refuses a different host instance", async () => {
    const { store, service, options, host, claim, takeover } = fixture();
    await claim();
    await takeover();
    const restarted = new BrowserService({ ...options, instanceId: "runtime-2" });
    expect(restarted.snapshot("a").state).toMatchObject({ phase: "fenced", takeoverId: "take-1" });
    expect(host.fence).toHaveBeenCalledTimes(1);
    host.instanceId = "host-2";
    expect(() => restarted.reconcile("a", "take-1")).toThrow("实例已变化");
    expect(store.browsers.state("a")?.owner).toEqual(service.snapshot("a").state.owner);
  });
  it("persists storage failure before zero host work and keeps a post-ACK failure inspectable", async () => {
    const { store, host, claim, service, takeover } = fixture();
    const save = store.browsers.save.bind(store.browsers);
    const write = vi.spyOn(store.browsers, "save").mockImplementationOnce(() => {
      throw Error("disk failure");
    });
    expect(() => claim()).toThrow("disk failure");
    expect(host.grant).not.toHaveBeenCalled();
    write.mockImplementation(save);
    await claim();
    host.fence.mockImplementationOnce(async (request) => {
      write.mockImplementationOnce(() => {
        throw Error("commit after ACK");
      });
      return { ...request, state: "applied" };
    });
    await expect(takeover()).rejects.toThrow("commit after ACK");
    expect(service.snapshot("a").operation?.state).toBe("pending");
    await service.reconcile("a", "take-1");
    expect(service.snapshot("a").state.phase).toBe("human");
    expect(host.fence).toHaveBeenCalledTimes(1);
  });
  it("seals pending controls before dispatch and propagates strict close failure for retry", async () => {
    const { service, host, claim } = fixture();
    const pending = claim();
    host.close.mockRejectedValueOnce(Error("host still alive"));
    await expect(service.close()).rejects.toThrow("停止失败");
    await pending;
    expect(host.grant).not.toHaveBeenCalled();
    expect(() => claim()).toThrowError(expect.objectContaining({ statusCode: 503 }));
    await service.close();
    expect(host.close).toHaveBeenCalledTimes(2);
  });
  it("does not call missing or different hosts proof of stop, but persists successful close across restart", async () => {
    const { service, claim, takeover, options, store } = fixture();
    await claim();
    await takeover();
    const missing = new BrowserService({ ...options, instanceId: "runtime-2", host: undefined });
    await expect(missing.close()).rejects.toThrow("停止失败");
    expect(store.browsers.state("a")?.owner?.executionId).toBe("e-a");
    await service.close();
    expect(store.browsers.state("a")?.stopProof).toMatchObject({ hostInstanceId: "host-1" });
    const stopped = new BrowserService({ ...options, instanceId: "runtime-3", host: undefined });
    await stopped.close();
    expect(stopped.snapshot("a").state.takeoverId).toBe("take-1");
  });
  it("revokes disconnected hosts and rejects late grant and takeover ACKs", async () => {
    for (const during of ["grant", "takeover"] as const) {
      const { service, host, claim, takeover, applied } = fixture();
      if (during === "takeover") await claim();
      const ack = deferred<BrowserControlReceipt>();
      const rpc = during === "grant" ? host.grant : host.fence;
      rpc.mockImplementationOnce(() => ack.promise);
      const operation = during === "grant" ? claim() : takeover();
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
      service.hostDisconnected("wrong-host");
      expect(service.snapshot("a").available).toBe(true);
      service.hostDisconnected("host-1");
      expect(service.snapshot("a")).toMatchObject({
        available: false,
        state: { phase: "fenced" },
        operation: { state: "unknown" },
      });
      ack.resolve(applied(rpc.mock.calls[0]![0]));
      await operation;
      expect(service.snapshot("a").state.phase).toBe("fenced");
      expect(() => takeover("new-id")).toThrowError(expect.objectContaining({ statusCode: 503 }));
      await expect(service.close()).rejects.toThrow("停止失败");
    }
  });
  it("releases only ordinary leased owners on native completion and still tracks the host page for strict shutdown", async () => {
    const { service, host, claim, store, options } = fixture();
    await claim();
    await service.executionEnded("e-a", 1);
    expect(service.snapshot("a").state).toMatchObject({ phase: "idle", hostInstanceId: "host-1" });
    expect(service.snapshot("a").state.owner).toBeUndefined();
    expect(host.fence).toHaveBeenCalledTimes(1);
    const missing = new BrowserService({ ...options, host: undefined });
    await expect(missing.close()).rejects.toThrow();
    await service.close();
    expect(store.browsers.state("a")?.stopProof).toBeDefined();
  });
  it("permits a fresh lease after confirmed stop without restoring the old generation or losing takeover origin", async () => {
    const { service, host, claim, options, owner } = fixture();
    await claim();
    const oldGeneration = service.snapshot("a").state.generation;
    await service.close();
    const restarted = new BrowserService({ ...options, instanceId: "runtime-2" });
    expect(() => restarted.claim("a", owner)).toThrow();
    host.grant.mockImplementationOnce(async (request) => ({ ...request, state: "applied", generation: "new-gen" }));
    await restarted.claim("a", { ...owner, leaseId: "new-lease" });
    expect(restarted.snapshot("a").state).toMatchObject({ phase: "leased", generation: "new-gen" });
    expect(restarted.snapshot("a").state.generation).not.toBe(oldGeneration);
    expect(host.grant).toHaveBeenCalledTimes(2);
    await restarted.takeOver("a", {
      id: "human",
      expectedRevision: restarted.snapshot("a").state.revision,
      expectedLeaseId: "new-lease",
    });
    await restarted.close();
    const withHumanOrigin = new BrowserService({ ...options, instanceId: "runtime-3" });
    expect(() => withHumanOrigin.claim("a", { ...owner, leaseId: "another" })).toThrow();
    expect(withHumanOrigin.snapshot("a").state.takeoverId).toBe("human");
  });
});
it("requires a real close ACK on the original live pipe after logical host revocation", async () => {
  const f = fixture();
  await f.claim();
  Object.defineProperty(f.host, "canCloseDisconnected", { get: () => true });
  f.service.hostDisconnected(f.host.instanceId);
  expect(f.service.snapshot("a").available).toBe(false);
  f.host.close.mockRejectedValueOnce(new Error("close ACK missing"));
  await expect(f.service.close()).rejects.toThrow("停止失败");
  expect(f.store.browsers.state("a")?.stopProof).toBeUndefined();
  await f.service.close();
  expect(f.store.browsers.state("a")?.stopProof).toEqual({
    hostInstanceId: f.host.instanceId,
    runtimeInstanceId: "runtime-1",
  });
});
it("cannot use a physically lost host to prove resource shutdown", async () => {
  const f = fixture();
  await f.claim();
  Object.defineProperty(f.host, "canCloseDisconnected", { get: () => false });
  f.service.hostDisconnected(f.host.instanceId);
  await expect(f.service.close()).rejects.toThrow("停止失败");
  expect(f.host.close).not.toHaveBeenCalled();
  expect(f.store.browsers.state("a")?.stopProof).toBeUndefined();
});
it("subscribes before workers start and contains persistence failure as a service write fault", () => {
  const f = fixture();
  let disconnected!: () => void,
    fault = false;
  const service = new BrowserService({
    ...f.options,
    host: {
      ...f.host,
      onDisconnected(listener) {
        disconnected = listener;
        return () => {};
      },
    },
    write(operation) {
      try {
        return operation();
      } catch (error) {
        fault = true;
        throw error;
      }
    },
  });
  expect(service.snapshot("a").available).toBe(true);
  vi.spyOn(f.store.browsers, "states").mockImplementationOnce(() => {
    throw Error("database read failed");
  });
  expect(() => disconnected()).not.toThrow();
  expect(fault).toBe(true);
});

it("attaches dynamically and confirms only the original provider's shutdown without finishing its takeover", async () => {
  const f = fixture(false);
  expect(f.service.snapshot("a").available).toBe(false);
  f.service.attachProvider(f.host);
  await f.claim();
  await f.takeover();
  const origin = f.service.snapshot("a").state;
  await f.service.detachProvider(f.host.instanceId);
  expect(f.service.snapshot("a").state).toMatchObject({
    phase: "fenced",
    takeoverId: origin.takeoverId,
    owner: origin.owner,
    stopProof: { hostInstanceId: "host-1", runtimeInstanceId: "runtime-1" },
  });
  expect(f.host.finish).not.toHaveBeenCalled();
  const second = {
    ...f.host,
    instanceId: "host-2",
    inspect: vi.fn(async (request: BrowserControlRequest) => f.applied(request)),
    grant: vi.fn(async (request: BrowserControlRequest) => f.applied(request)),
  };
  f.service.attachProvider(second);
  await f.service.claim("b", { leaseId: "lease-b", executionId: "e-b", conversationId: "c-b", attempt: 1 });
  expect(f.service.snapshot("b").state.hostInstanceId).toBe("host-2");
  expect(() => f.service.claim("a", { ...f.owner, leaseId: "new-lease" })).toThrow();
  expect(() => f.service.reconcile("a", "take-1")).toThrow("实例已变化");
  expect(second.inspect).not.toHaveBeenCalled();
});

it("global close waits for an existing detach proof and does not close the same confirmed host twice", async () => {
  const f = fixture();
  await f.claim();
  const closing = deferred<undefined>();
  f.host.close.mockReturnValueOnce(closing.promise);
  const detach = f.service.detachProvider(f.host.instanceId);
  await vi.waitFor(() => expect(f.host.close).toHaveBeenCalledOnce());
  let stopped = false;
  const stop = f.service.close().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  expect(stopped).toBe(false);
  closing.resolve(undefined);
  await Promise.all([detach, stop]);
  expect(f.host.close).toHaveBeenCalledOnce();
  expect(f.service.snapshot("a").state.stopProof?.hostInstanceId).toBe(f.host.instanceId);
});

it("keeps a physically lost Agent unknown while a fresh provider serves another Agent, never proving the old host stopped", async () => {
  const f = fixture(false);
  let lost!: () => void;
  const first = {
    ...f.host,
    canCloseDisconnected: false,
    onDisconnected(callback: () => void) {
      lost = callback;
      return () => {};
    },
  };
  f.service.attachProvider(first);
  const grant = deferred<BrowserControlReceipt>();
  first.grant.mockReturnValueOnce(grant.promise);
  const pending = f.claim();
  await vi.waitFor(() => expect(first.grant).toHaveBeenCalledOnce());
  const original = first.grant.mock.calls[0][0];
  lost();
  const second = {
    ...f.host,
    instanceId: "host-2",
    grant: vi.fn(async (request: BrowserControlRequest) => f.applied(request)),
    inspect: vi.fn(async (request: BrowserControlRequest) => f.applied(request)),
  };
  f.service.attachProvider(second);
  grant.resolve(f.applied(original));
  await pending;
  const state = f.service.snapshot("a").state;
  expect(state).toMatchObject({ phase: "fenced", hostInstanceId: "host-1" });
  expect(state.stopProof).toBeUndefined();
  expect(f.service.operation(state.actionId!).state).toBe("unknown");
  await f.service.claim("b", { leaseId: "new-b", executionId: "e-b", conversationId: "c-b", attempt: 1 });
  expect(() => f.service.reconcile("a", original.id)).toThrow("实例已变化");
  expect(second.inspect).not.toHaveBeenCalled();
  await expect(f.service.close()).rejects.toThrow("浏览器停止失败");
  expect(f.service.snapshot("a").state.stopProof).toBeUndefined();
  expect(f.service.snapshot("b").state.stopProof?.hostInstanceId).toBe("host-2");
});

it("CASes confirmed tab generations only for the original live owner and keeps unknown transitions fenced", async () => {
  const f = fixture();
  await f.claim();
  const state = f.service.snapshot("a").state;
  const request = {
    id: "tab",
    agentId: "a",
    owner: f.owner,
    generation: state.generation!,
    hostInstanceId: state.hostInstanceId!,
    runtimeInstanceId: state.runtimeInstanceId!,
    command: { kind: "tabs_select" as const, tabId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
  };
  expect(f.service.commandTabTransition({ ...request, owner: { ...f.owner, leaseId: "other" } }, "forged")).toBe(false);
  expect(f.service.commandTabTransition(request, "new-gen")).toBe(true);
  expect(f.service.snapshot("a").state).toMatchObject({ phase: "leased", generation: "new-gen" });
  expect(f.service.commandTabTransition(request, "late-gen")).toBe(false);
  const next = { ...request, generation: "new-gen" };
  expect(f.service.commandTabTransition(next)).toBe(true);
  expect(f.service.snapshot("a").state.phase).toBe("fenced");
  expect(f.service.commandTabTransition(next, "inspected-gen")).toBe(true);
  expect(f.service.snapshot("a").state).toMatchObject({ phase: "fenced", generation: "inspected-gen" });
  expect(() => f.service.assertCommandScope({ ...next, generation: "inspected-gen" })).toThrow("活动租约");
  f.deactivate();
  expect(f.service.commandTabTransition({ ...next, generation: "inspected-gen" }, "late-after-end")).toBe(false);
  expect(f.service.snapshot("a").state.generation).toBe("inspected-gen");
});

const toolText = (result: Awaited<ReturnType<BrowserToolCommands["command"]>>) =>
  result.content.map((item) => (item.type === "text" ? item.text : "")).join("");
function toolFixture() {
  const f = fixture();
  const runCommand = vi.fn(async (request: BrowserCommandRequest): Promise<BrowserCommandReceipt> => ({
    id: request.id,
    generation: request.generation,
    state: "applied",
    ...(request.command.kind.startsWith("tabs_") && request.command.kind !== "tabs_list"
      ? { nextGeneration: "next-gen" }
      : {}),
    result: {
      kind: "json",
      data: [{ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", selected: true }],
      ...(request.command.kind === "snapshot" ? { snapshotId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" } : {}),
    },
  }));
  const inspectCommand = vi.fn(async (request: BrowserCommandRequest) => runCommand(request));
  const commands = new BrowserToolCommands({
    store: f.store,
    browsers: f.service,
    host: { ...f.host, runCommand, inspectCommand },
    check() {},
    write: (operation) => operation(),
  });
  const scope: BrowserToolScope = {
    agentId: "a",
    executionId: "e-a",
    conversationId: "c-a",
    attempt: 1,
    leaseId: f.owner.leaseId,
  };
  return { ...f, commands, scope, runCommand, inspectCommand };
}
it("fences queued pre-claim operations across a tab change, permits listing before a fresh snapshot and never replays", async () => {
  const f = toolFixture();
  const first = f.commands.command(f.scope, "snap", { kind: "snapshot" }, 1);
  const tab = f.commands.command(f.scope, "tab", { kind: "tabs_create", url: "https://example.com/" }, 2);
  const stale = f.commands.command(f.scope, "stale", { kind: "snapshot" }, 3);
  expect(toolText(await first)).toContain('"state":"applied"');
  expect(toolText(await tab)).toContain('"state":"applied"');
  expect(toolText(await stale)).toContain('"state":"not-sent"');
  expect(f.runCommand.mock.calls.map(([request]) => request.id)).toEqual(["snap", "tab"]);
  expect(f.scope.generation).toBe("next-gen");
  expect(f.scope.snapshotGeneration).toBeUndefined();
  expect(f.store.browsers.commandIntent("e-a", 1, "tab")).toMatchObject({ generation: "gen-a", state: "applied" });
  expect(toolText(await f.commands.command(f.scope, "list", { kind: "tabs_list" }, 4))).toContain('"state":"applied"');
  expect(toolText(await f.commands.command(f.scope, "press", { kind: "press", key: "Enter" }, 5))).toContain(
    '"needsSnapshot":true',
  );
  const before = f.runCommand.mock.calls.length;
  f.inspectCommand.mockResolvedValueOnce({
    id: "tab",
    generation: "gen-a",
    nextGeneration: "next-gen",
    state: "applied",
    result: { kind: "json", data: [{ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", selected: true }] },
  });
  await f.commands.receipt(f.scope, "tab");
  expect(f.runCommand).toHaveBeenCalledTimes(before);
  expect(f.scope.tabEpoch).toBe(1);
});
it("keeps unknown tab transitions fenced even after an applied inspect receipt and never restores snapshots", async () => {
  const f = toolFixture();
  await f.commands.command(f.scope, "snap", { kind: "snapshot" }, 1);
  f.runCommand.mockResolvedValueOnce({ id: "tab", generation: "gen-a", state: "unknown" });
  await f.commands.command(f.scope, "tab", { kind: "tabs_select", tabId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" }, 2);
  expect(f.runCommand).toHaveBeenCalledTimes(2);
  expect(f.service.snapshot("a").state.phase).toBe("fenced");
  expect(f.store.browsers.unresolvedCommands("a")).toHaveLength(1);
  const before = f.runCommand.mock.calls.length;
  f.inspectCommand.mockResolvedValueOnce({
    id: "tab",
    generation: "gen-a",
    nextGeneration: "next-gen",
    state: "applied",
    result: { kind: "json", data: [{ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", selected: true }] },
  });
  await f.commands.receipt(f.scope, "tab");
  expect(f.runCommand).toHaveBeenCalledTimes(before);
  expect(f.service.snapshot("a").state).toMatchObject({ phase: "fenced", generation: "next-gen" });
  expect(f.scope.snapshotGeneration).toBeUndefined();
  expect(f.store.browsers.unresolvedCommands("a")).toHaveLength(1);
});

it("retains a requested origin through host loss and rejects a replacement taking the old lease", async () => {
  const { service, store, host, owner, claim, options } = fixture();
  await claim();
  service.requestTakeover("a", owner, "human", "等待人工");
  service.hostDisconnected(host.instanceId);
  expect(service.snapshot("a")).toMatchObject({ available: false, takeoverRequest: { id: "human", state: "pending" } });
  const replacement = { ...host, instanceId: "replacement" };
  const restarted = new BrowserService({ ...options, instanceId: "runtime-2", host: replacement });
  const state = restarted.snapshot("a").state;
  expect(state.phase).toBe("fenced");
  expect(() =>
    restarted.takeOver("a", { id: "try", expectedLeaseId: owner.leaseId, expectedRevision: state.revision }),
  ).toThrow(/占用已变化/);
  expect(replacement.fence).not.toHaveBeenCalled();
  expect(store.browsers.pendingTakeoverRequests()).toHaveLength(1);
});

it("returns a requested takeover to the original cancelled execution without enqueuing continuation", async () => {
  const { service, store, owner, claim, takeover } = fixture();
  await claim();
  expect(() => service.requestTakeover("a", { ...owner, attempt: 2 }, "invalid", "等待人工")).toThrow();
  const waiting = service.requestTakeover("a", owner, "human", "等待人工");
  expect(service.requestTakeover("a", owner, "human", "等待人工")).toEqual(waiting);
  expect(() => service.requestTakeover("a", owner, "human", "变更原因")).toThrow();
  await service.executionEnded(owner.executionId, owner.attempt);
  expect(store.browsers.pendingTakeoverRequests()).toEqual([waiting]);
  await takeover();
  expect(store.browsers.pendingTakeoverRequests()).toEqual([]);
  const withheld = await service.takeOver("a", {
    id: "withhold-continuation",
    cancelRequestId: waiting.id,
    expectedLeaseId: owner.leaseId,
    expectedRevision: service.snapshot("a").state.revision,
  });
  expect(withheld.state.phase).toBe("human");
  expect(store.browsers.cancelled(owner.executionId, owner.attempt)).toBe(true);
  const result = await service.completeTakeover("a", "take-1", {
    requestId: "finish-human",
    expectedRevision: service.snapshot("a").state.revision,
  });
  expect(result.continuation).toMatchObject({ owner, state: "suppressed-cancelled" });
  expect(result.state.phase).toBe("idle");
});
