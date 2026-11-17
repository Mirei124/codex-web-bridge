import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import type { BrowserHostPort, BrowserHumanReceipt, BrowserHumanRequest } from "@cwb/runtime-core";
import { BrowserService } from "./service.js";
const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((close) => close()));
function fixture(supportsHuman = true) {
  const store = new RuntimeStorage(":memory:");
  cleanup.push(() => store.close());
  for (const id of ["a", "b"]) {
    store.createAgent({ id, engine: "codex" });
    store.createConversation({ id: `c-${id}`, agentId: id, cwd: "/tmp" });
    store.createExecution({
      id: `e-${id}`,
      agentId: id,
      conversationId: `c-${id}`,
      input: "task",
      status: "running",
      attempts: 1,
    });
  }
  const human = vi.fn(async (request: BrowserHumanRequest, _inspect: boolean): Promise<BrowserHumanReceipt> => ({
    ...request,
    state: "applied",
  }));
  const control = vi.fn(async (request) => ({ ...request, state: "applied" as const, generation: "generation" }));
  const host: BrowserHostPort = {
    instanceId: "host",
    human: supportsHuman ? human : undefined,
    grant: control,
    fence: control,
    finish: control,
    inspect: control,
    close: vi.fn(async () => {}),
  };
  const options = {
    store,
    instanceId: "runtime",
    host,
    activeOwner: () => true,
    assertWritable() {},
    write: <T>(work: () => T) => work(),
  };
  const service = new BrowserService(options);
  const owner = (id = "a") => ({
    leaseId: `lease-${id}`,
    executionId: `e-${id}`,
    conversationId: `c-${id}`,
    attempt: 1,
  });
  const open = () => service.openHumanSession("a", { sessionId: "manual", expectedRevision: 0 });
  const close = () => service.closeHumanSession("a", { sessionId: "manual", requestId: "close", expectedRevision: 2 });
  return { store, service, host, human, options, owner, open, close };
}
describe("independent durable idle human sessions", () => {
  it("reserves before native dispatch, blocks browser claims only, and never manufactures an execution lease", async () => {
    const f = fixture();
    let resolve!: (value: BrowserHumanReceipt) => void;
    f.human.mockImplementationOnce((request) => {
      expect(f.store.browsers.activeHumanSession("a")?.phase).toBe("opening");
      return new Promise((done) => {
        resolve = () => done({ ...request, state: "applied" });
      });
    });
    const opening = f.open();
    expect(() => f.service.claim("a", f.owner())).toThrow();
    expect(() => f.service.openHumanSession("a", { sessionId: "other", expectedRevision: 0 })).toThrow();
    await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
    resolve(undefined!);
    await opening;
    expect(f.service.snapshot("a")).toMatchObject({
      state: { phase: "idle", revision: 0 },
      humanSession: { phase: "human" },
    });
    expect(f.store.browsers.states()).toEqual([]);
    expect(f.store.executions().map((execution) => execution.status)).toEqual(["running", "running"]);
    await f.service.claim("b", f.owner("b"));
    expect(f.service.snapshot("b").state.phase).toBe("leased");
    expect(() => f.service.claim("a", f.owner())).toThrow();
    expect(await f.open()).toMatchObject({ phase: "human" });
    expect(f.human).toHaveBeenCalledTimes(1);
    await f.close();
    expect(f.service.snapshot("a").humanSession).toBeUndefined();
    await f.service.claim("a", f.owner());
    expect(await f.open()).toMatchObject({ phase: "closed" });
    expect(f.human).toHaveBeenCalledTimes(2);
  });
  it("retains unknown open and close results, inspects original requests only, and requires strict closure", async () => {
    const f = fixture();
    f.human.mockRejectedValueOnce(Error("lost ACK"));
    expect(await f.open()).toMatchObject({ phase: "unknown" });
    expect(await f.open()).toMatchObject({ phase: "unknown" });
    expect(f.human).toHaveBeenCalledTimes(1);
    expect(() => f.service.claim("a", f.owner())).toThrow();
    await f.service.inspectHumanSession("a", "manual");
    expect(f.human.mock.calls[1][1]).toBe(true);
    const revision = f.store.browsers.humanSession("manual")!.revision;
    f.human.mockRejectedValueOnce(Error("close ACK lost"));
    const input = { sessionId: "manual", requestId: "end", expectedRevision: revision };
    expect(await f.service.closeHumanSession("a", input)).toMatchObject({ phase: "unknown" });
    await f.service.closeHumanSession("a", input);
    expect(f.human).toHaveBeenCalledTimes(3);
    expect(() => f.service.claim("a", f.owner())).toThrow();
    await f.service.inspectHumanSession("a", "manual");
    expect(f.human.mock.calls[3][0]).toMatchObject({ id: "end", kind: "close" });
    expect(f.human.mock.calls[3][1]).toBe(true);
    expect(f.store.browsers.activeHumanSession("a")).toBeUndefined();
  });
  it("rejects stale identities and forged receipts, and an explicitly rejected close preserves human occupancy", async () => {
    const f = fixture();
    await f.open();
    expect(() => f.service.openHumanSession("b", { sessionId: "manual", expectedRevision: 0 })).toThrow();
    expect(() =>
      f.service.closeHumanSession("a", { sessionId: "manual", requestId: "end", expectedRevision: 1 }),
    ).toThrow();
    f.human.mockImplementationOnce(async (request) => ({ ...request, state: "not-applied" }));
    expect(await f.close()).toMatchObject({ phase: "human" });
    expect(() =>
      f.service.closeHumanSession("b", { sessionId: "manual", requestId: "close", expectedRevision: 2 }),
    ).toThrow();
    f.human.mockImplementationOnce(async (request) => ({ ...request, sessionId: "forged", state: "applied" }));
    expect(
      await f.service.closeHumanSession("a", { sessionId: "manual", requestId: "end", expectedRevision: 4 }),
    ).toMatchObject({ phase: "unknown" });
  });
  it("fences provider loss and restart without replay or replacement; only original strict shutdown releases it", async () => {
    const f = fixture();
    await f.open();
    f.service.hostDisconnected("host");
    expect(f.store.browsers.activeHumanSession("a")?.phase).toBe("unknown");
    const restarted = new BrowserService({ ...f.options, instanceId: "new-runtime" });
    expect(() => restarted.claim("a", f.owner())).toThrow();
    expect(() => restarted.inspectHumanSession("a", "manual")).toThrow();
    expect(f.human).toHaveBeenCalledTimes(1);
    vi.mocked(f.host.close).mockRejectedValueOnce(Error("not closed"));
    await expect(restarted.close()).rejects.toThrow();
    expect(f.store.browsers.activeHumanSession("a")?.phase).toBe("unknown");
    await restarted.close();
    expect(f.store.browsers.activeHumanSession("a")).toBeUndefined();
  });
  it("does not reserve for missing native support or an existing execution lease", async () => {
    const f = fixture(false);
    expect(() => f.open()).toThrow();
    expect(f.store.browsers.humanSessions()).toEqual([]);
    await f.service.claim("a", f.owner());
    expect(() => f.open()).toThrow();
    expect(f.store.browsers.humanSessions()).toEqual([]);
  });
  it("does not accept a late applied receipt after provider loss", async () => {
    const f = fixture();
    let complete!: () => void;
    f.human.mockImplementationOnce(
      (request) =>
        new Promise((resolve) => {
          complete = () => resolve({ ...request, state: "applied" });
        }),
    );
    const opening = f.open();
    await vi.waitFor(() => expect(complete).toBeTypeOf("function"));
    f.service.hostDisconnected("host");
    complete();
    expect(await opening).toMatchObject({ phase: "unknown" });
    expect(f.store.browsers.activeHumanSession("a")?.phase).toBe("unknown");
    expect(f.store.browsers.states()).toEqual([]);
    expect(f.human).toHaveBeenCalledTimes(1);
  });
});
