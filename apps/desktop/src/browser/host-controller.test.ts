import { describe, it, expect, vi } from "vitest";
import { BrowserHostError } from "./commands.js";
import { BrowserViewHost } from "./view-host.js";
import { BrowserHostController, browserExecutable } from "./host-controller.js";
import type { BrowserControlRequest } from "@cwb/runtime-core";
function fixture() {
  const page = {
    run: vi.fn(async (generation: string) => ({ generation, data: {} })),
    listTabs: vi.fn(() => [{ id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", selected: true }]),
    createTab: vi.fn(async () => {
      page.generation = "gen-tab";
      return "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    }),
    selectTab: vi.fn(async (_id: string) => {
      page.generation = "gen-selected";
    }),
    closeTab: vi.fn(async (_id: string) => {}),
    generation: "gen1",
    state: "agent",
    grant: vi.fn(async () => {
      page.generation = "gen2";
      return "gen2";
    }),
    release: vi.fn(async () => {}),
    takeOver: vi.fn(async () => {}),
    finishHuman: vi.fn(async () => ({ agentId: "a" })),
    close: vi.fn(async () => {}),
  };
  const create = vi.fn(async (_options: any) => page);
  const host = new BrowserHostController({
    executable: "/native/browser",
    parent: { addChildView() {}, removeChildView() {} },
    create,
  });
  host.bind("runtime");
  const request = (
    id: string,
    kind: BrowserControlRequest["kind"] = "grant",
    generation?: string,
  ): BrowserControlRequest => ({
    id,
    kind,
    agentId: "a",
    owner: { leaseId: "lease", executionId: "exec", conversationId: "conv", attempt: 1 },
    hostInstanceId: host.instanceId,
    runtimeInstanceId: "runtime",
    ...(generation ? { generation } : {}),
  });
  return { host, page, create, request };
}
describe("trusted main browser controller", () => {
  it("allows only tab inspection and explicit selection under the original owner after normal self-close", async () => {
    const f = fixture();
    await f.host.grant(f.request("grant"));
    f.page.state = "fenced";
    Object.assign(f.page, {
      canRecover: (command: { kind: string }) => ["tabs_list", "tabs_select"].includes(command.kind),
    });
    const { kind: _kind, ...identity } = f.request("list", "grant", "gen1");
    const request = { ...identity, generation: "gen1", command: { kind: "tabs_list" as const } };
    expect(() => f.host.runCommand({ ...request, id: "snapshot", command: { kind: "snapshot" } })).toThrow();
    expect(() => f.host.runCommand({ ...request, owner: { ...request.owner, executionId: "other" } })).toThrow();
    expect(await f.host.runCommand(request)).toMatchObject({ state: "applied" });
    expect(
      await f.host.runCommand({
        ...request,
        id: "select",
        command: { kind: "tabs_select", tabId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
      }),
    ).toMatchObject({ state: "applied", generation: "gen1", nextGeneration: "gen-selected" });
    expect(f.page.run).not.toHaveBeenCalled();
    await f.host.close();
  });
  it("deduplicates full action identity and regrants the existing hidden page with a new generation", async () => {
    const f = fixture();
    const grant = f.request("first");
    expect(await f.host.grant(grant)).toMatchObject({ state: "applied", generation: "gen1" });
    expect(await f.host.grant({ ...grant })).toMatchObject({ state: "applied" });
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.create.mock.calls[0]![0].hidden).toBe(true);
    await f.host.fence(f.request("release", "release", "gen1"));
    expect(f.page.release).toHaveBeenCalledOnce();
    expect(f.page.close).not.toHaveBeenCalled();
    expect(await f.host.grant(f.request("next"))).toMatchObject({ generation: "gen2" });
    expect(f.create).toHaveBeenCalledOnce();
    expect(await f.host.inspect(f.request("release", "release", "gen1"))).toMatchObject({ state: "applied" });
    expect(await f.host.fence(f.request("stale", "takeover", "gen1"))).toMatchObject({ state: "not-applied" });
    expect(() => f.host.grant({ ...grant, owner: { ...grant.owner, executionId: "other" } })).toThrow("冲突");
    expect(() => f.host.bind("new-runtime")).toThrow();
    await f.host.close();
  });
  it("seals before waiting for an inflight grant and never returns its late ACK as applied", async () => {
    const f = fixture();
    let release!: () => void;
    f.create.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return f.page;
    });
    const grant = f.host.grant(f.request("pending"));
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const closing = f.host.close();
    expect(() => f.host.grant(f.request("another"))).toThrow("封闭");
    release();
    expect(await grant).toMatchObject({ state: "unknown" });
    await closing;
    expect(f.page.release).toHaveBeenCalledOnce();
    expect(f.page.close).toHaveBeenCalledOnce();
  });
  it("keeps failed cleanup retryable without reporting normal teardown as host loss", async () => {
    const f = fixture(),
      lost = vi.fn();
    f.host.onDisconnected(lost);
    await f.host.grant(f.request("one"));
    f.page.close.mockImplementationOnce(async () => {
      f.create.mock.calls[0]![0].onGone();
      throw Error("cleanup failed");
    });
    await expect(f.host.close()).rejects.toThrow("资源");
    expect(lost).not.toHaveBeenCalled();
    await f.host.close();
    expect(f.page.close).toHaveBeenCalledTimes(2);
  });
  it("a real page crash seals all leases once and inspect never replays missing actions", async () => {
    const f = fixture(),
      lost = vi.fn();
    f.host.onDisconnected(lost);
    await f.host.grant(f.request("one"));
    f.create.mock.calls[0]![0].onGone();
    f.create.mock.calls[0]![0].onGone();
    expect(lost).toHaveBeenCalledOnce();
    expect(() => f.host.grant(f.request("new"))).toThrow();
    expect(await f.host.inspect(f.request("missing"))).toMatchObject({ state: "unknown" });
    await f.host.close();
  });
  it("rejects explicit invalid CLI settings but permits an absent optional dependency", async () => {
    expect(await browserExecutable(undefined)).toBeUndefined();
    await expect(browserExecutable("")).rejects.toThrow("CWB_AGENT_BROWSER_EXECUTABLE");
    await expect(browserExecutable("/missing-native-browser")).rejects.toThrow("CWB_AGENT_BROWSER_EXECUTABLE");
  });
});
it("fences existing pages before waiting for another Agent's inflight create", async () => {
  const f = fixture();
  await f.host.grant(f.request("a-grant"));
  let release!: () => void;
  const second = { ...f.page, close: vi.fn(async () => {}), release: vi.fn(async () => {}) };
  f.create.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return second;
  });
  const other = f.host.grant({ ...f.request("b-grant"), agentId: "b" });
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  const close = f.host.close();
  expect(f.page.close).toHaveBeenCalledOnce();
  release();
  await other;
  await close;
  expect(second.close).toHaveBeenCalledOnce();
});
it("revokes on trusted workbench loss without cancelling the engine and ignores normal teardown notifications", async () => {
  const f = fixture(),
    lost = vi.fn();
  f.host.onDisconnected(lost);
  await f.host.grant(f.request("before-workbench-crash"));
  f.host.revoke();
  f.host.revoke();
  expect(lost).toHaveBeenCalledOnce();
  expect(() => f.host.grant(f.request("after-crash"))).toThrow("封闭");
  await f.host.close();
  expect(f.page.close).toHaveBeenCalledOnce();
  const normal = fixture(),
    normalLost = vi.fn();
  normal.host.onDisconnected(normalLost);
  await normal.host.grant(normal.request("before-exit"));
  await normal.host.close();
  normal.host.revoke();
  expect(normalLost).not.toHaveBeenCalled();
});

it("seals visible input synchronously before async transition work and isolates observer failures during close", async () => {
  const f = fixture(),
    sealed = vi.fn();
  f.host.onTransition(sealed);
  const grant = f.host.grant(f.request("grant"));
  expect(sealed).toHaveBeenCalledWith("a");
  expect(f.create).not.toHaveBeenCalled();
  await grant;
  f.host.onTransition(() => {
    throw Error("observer failed");
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await f.host.close();
  expect(f.page.close).toHaveBeenCalledOnce();
  log.mockRestore();
});

it("immediately fences subscribers added after the trusted controller was revoked", async () => {
  const f = fixture();
  f.host.revoke();
  const late = vi.fn();
  const unsubscribe = f.host.onDisconnected(late);
  expect(late).toHaveBeenCalledOnce();
  unsubscribe();
  await f.host.close();
});

it("routes tab transitions through command dedupe, refreshes ownership and rejects queued old generations", async () => {
  const f = fixture();
  const granted = f.request("grant");
  await f.host.grant(granted);
  const { kind: _kind, ...scope } = granted;
  const request = {
    ...scope,
    id: "tab",
    generation: "gen1",
    command: { kind: "tabs_create" as const, url: "https://example.com/" },
  };
  let proceed!: () => void;
  f.page.createTab.mockImplementationOnce(async () => {
    await new Promise<void>((r) => {
      proceed = r;
    });
    f.page.generation = "gen-tab";
    return "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  });
  const changed = vi.fn();
  f.host.onTransition(changed);
  const first = f.host.runCommand(request);
  const queued = f.host.runCommand({ ...request, id: "old", command: { kind: "snapshot" } });
  await vi.waitFor(() => expect(proceed).toBeTypeOf("function"));
  expect(() => f.host.fence(f.request("take", "takeover", "gen1"))).toThrow("正忙");
  proceed();
  const receipt = await first;
  expect(receipt).toMatchObject({
    state: "applied",
    generation: "gen1",
    nextGeneration: "gen-tab",
    result: { kind: "json" },
  });
  expect(await queued).toMatchObject({ state: "not-sent" });
  expect(await f.host.inspectCommand(request)).toEqual(receipt);
  expect(await f.host.runCommand(request)).toEqual(receipt);
  expect(f.page.createTab).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalledOnce();
  expect(
    await f.host.runCommand({ ...request, id: "list", generation: "gen-tab", command: { kind: "tabs_list" } }),
  ).toMatchObject({ state: "applied" });
  await f.host.close();
});
it("waits for an admitted command receipt before acknowledging human takeover", async () => {
  const f = fixture();
  await f.host.grant(f.request("grant"));
  let settleCommand!: () => void;
  f.page.run.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      settleCommand = resolve;
    });
    throw new BrowserHostError("截图不属于当前自动浏览器占用。", "unknown");
  });
  const { kind: _kind, ...scope } = f.request("capture");
  const capture = { ...scope, generation: "gen1", command: { kind: "screenshot" as const } };
  const running = f.host.runCommand(capture);
  await vi.waitFor(() => expect(f.page.run).toHaveBeenCalledOnce());
  const queued = f.host.runCommand({ ...capture, id: "queued" });
  const request = f.request("takeover", "takeover", "gen1");
  let acknowledged = false;
  const takeover = f.host.fence(request).then((receipt) => {
    acknowledged = true;
    return receipt;
  });
  await Promise.resolve();
  expect(f.page.takeOver).not.toHaveBeenCalled();
  expect(acknowledged).toBe(false);
  expect(() => f.host.runCommand({ ...capture, id: "too-late" })).toThrow();
  settleCommand();
  expect(await running).toMatchObject({ state: "unknown" });
  expect(await queued).toMatchObject({ state: "not-sent" });
  expect(f.page.run).toHaveBeenCalledOnce();
  expect(await takeover).toMatchObject({ state: "applied" });
  expect(f.page.takeOver).toHaveBeenCalledOnce();
  await f.host.close();
});

it("does not publish a new generation after host shutdown races a tab transition", async () => {
  const f = fixture();
  await f.host.grant(f.request("grant"));
  let proceed!: () => void;
  f.page.createTab.mockImplementationOnce(async () => {
    await new Promise<void>((r) => {
      proceed = r;
    });
    f.page.generation = "late";
    return "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  });
  const { kind: _kind, ...scope } = f.request("tab");
  const run = f.host.runCommand({
    ...scope,
    generation: "gen1",
    command: { kind: "tabs_create", url: "https://example.com/" },
  });
  await vi.waitFor(() => expect(proceed).toBeTypeOf("function"));
  const close = f.host.close();
  proceed();
  expect(await run).toMatchObject({ state: "unknown" });
  await close;
  expect(f.page.release).toHaveBeenCalled();
});

it("preserves the default tab-container factory receiver", async () => {
  const f = fixture();
  const create = vi.spyOn(BrowserViewHost, "create").mockImplementation(async function (this: typeof BrowserViewHost) {
    expect(this).toBe(BrowserViewHost);
    return f.page as unknown as BrowserViewHost;
  });
  try {
    const host = new BrowserHostController({
      executable: "/native/browser",
      parent: { addChildView() {}, removeChildView() {} },
    });
    host.bind("runtime");
    expect(await host.grant({ ...f.request("default"), hostInstanceId: host.instanceId })).toMatchObject({
      state: "applied",
      generation: "gen1",
    });
    expect(create).toHaveBeenCalledOnce();
    await host.close();
  } finally {
    create.mockRestore();
  }
});

describe("independent manual host sessions", () => {
  const manual = (f: ReturnType<typeof fixture>, extra = {}) => ({
    id: "manual",
    sessionId: "manual",
    agentId: "a",
    kind: "open" as const,
    expectedRevision: 0,
    hostInstanceId: f.host.instanceId,
    runtimeInstanceId: "runtime",
    ...extra,
  });
  it("creates without automation, reserves against grants, and fences before releasing identity", async () => {
    const f = fixture(),
      request = manual(f);
    expect(await f.host.human(request, true)).toMatchObject({ state: "unknown" });
    expect(f.create).not.toHaveBeenCalled();
    expect(await f.host.human(request, false)).toMatchObject({ state: "applied" });
    expect(f.create.mock.calls[0]![0]).toMatchObject({ manual: true, hidden: true });
    expect(await f.host.grant(f.request("blocked"))).toMatchObject({ state: "not-applied" });
    expect(await f.host.human(request, false)).toMatchObject({ state: "applied" });
    expect(f.create).toHaveBeenCalledOnce();
    expect(() => f.host.human({ ...request, sessionId: "different" }, true)).toThrow("冲突");
    expect(
      await f.host.human({ ...request, id: "close-wrong", kind: "close", sessionId: "other" }, false),
    ).toMatchObject({ state: "not-applied" });
    expect(await f.host.human({ ...request, id: "close", kind: "close", expectedRevision: 2 }, false)).toMatchObject({
      state: "applied",
    });
    expect(f.page.finishHuman).toHaveBeenCalledOnce();
    expect(await f.host.grant(f.request("fresh"))).toMatchObject({ state: "applied" });
  });
  it("retains manual reservation on unknown native finish and never repeats inspect IO", async () => {
    const f = fixture(),
      request = manual(f);
    await f.host.human(request, false);
    f.page.finishHuman.mockRejectedValueOnce(Error("native uncertain"));
    const close = { ...request, id: "close", kind: "close" as const, expectedRevision: 2 };
    expect(await f.host.human(close, false)).toMatchObject({ state: "unknown" });
    expect(await f.host.human(close, true)).toMatchObject({ state: "unknown" });
    expect(f.page.finishHuman).toHaveBeenCalledOnce();
    expect(await f.host.grant(f.request("blocked"))).toMatchObject({ state: "not-applied" });
    await f.host.close();
    expect(f.page.close).toHaveBeenCalledOnce();
  });
});
