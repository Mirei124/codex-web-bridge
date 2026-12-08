import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { BrowserPresenter } from "./presenter.js";
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
function fixture() {
  let zoom = 1,
    size = [1000, 800],
    phase = "leased",
    revision = 2,
    takeoverId = "takeover";
  const contents = Object.assign(new EventEmitter(), { getZoomFactor: () => zoom });
  const window = Object.assign(new EventEmitter(), { getContentSize: () => size });
  const wc = {
    loadURL: vi.fn(async () => {}),
    reload: vi.fn(),
    getURL: () => "https://example.com/",
    getTitle: () => "Page title",
    navigationHistory: { canGoBack: () => true, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() },
  };
  const page = {
    state: "agent",
    presentation: { view: {}, contents: wc },
    setBounds: vi.fn(),
    listTabs: vi.fn(() => [
      { id: "tab1", selected: true },
      { id: "tab2", selected: false },
    ]),
    tabContents: vi.fn(() => wc),
    createTab: vi.fn(async () => "new"),
    selectTab: vi.fn(async (_id: string) => {}),
    closeTab: vi.fn(async (_id: string) => {}),
  };
  const layer = { present: vi.fn(), syncViewport: vi.fn() };
  const shield = { view: { setBounds: vi.fn() }, close: vi.fn(async () => {}) };
  let lost!: () => void;
  const snapshot = vi.fn(async () => ({ available: true, state: { agentId: "a", revision, phase, takeoverId } }));
  const presenter = new BrowserPresenter({
    window: window as any,
    workbench: contents as any,
    layer: layer as any,
    page: (id) => (id === "none" ? undefined : (page as any)),
    snapshot: snapshot as any,
    createShield: async (callback) => {
      lost = callback;
      return shield as any;
    },
  });
  const select = async (nonce = "panel") => {
    const chromeGeneration = presenter.readChrome("frame").generation;
    return {
      ...(await presenter.select("frame", { agentId: "a", panelNonce: nonce, chromeGeneration })),
      chromeGeneration,
    };
  };
  const layout = (ticket: any, sequence = 1, rect = { x: 0, y: 0, width: 1000, height: 800 }) =>
    presenter.layout("frame", { ...ticket, sequence, viewport: { width: size[0], height: size[1] }, rect });
  const human = () => {
    phase = "human";
    page.state = "human";
  };
  return {
    presenter,
    page,
    layer,
    shield,
    window,
    contents,
    snapshot,
    wc,
    select,
    layout,
    human,
    lost: () => lost(),
    zoom: (value: number) => {
      zoom = value;
    },
    size: (value: number[]) => {
      size = value;
    },
    revision: (value: number) => {
      revision = value;
    },
    takeover: (value: string) => {
      takeoverId = value;
    },
  };
}
it("clips actual native geometry to shared navigation/header reservations and shields automated input", async () => {
  const f = fixture(),
    ticket = await f.select();
  expect(f.layout(ticket)).toBe(true);
  expect(f.page.setBounds).toHaveBeenLastCalledWith({ x: 310, y: 304, width: 690, height: 496 });
  expect(f.layer.present).toHaveBeenLastCalledWith(f.page.presentation.view, f.shield.view);
  f.human();
  expect(f.layout(ticket, 2)).toBe(true);
  expect(f.layer.present).toHaveBeenLastCalledWith(f.page.presentation.view, f.shield.view);
  const confirmed = await f.select("confirmed");
  expect(f.layout(confirmed)).toBe(true);
  expect(f.layer.present).toHaveBeenLastCalledWith(f.page.presentation.view);
  f.presenter.transition("a");
  expect(f.layer.present).toHaveBeenLastCalledWith();
  expect(() => f.layout(ticket, 3)).toThrow("状态已变化");
  await f.presenter.close();
});
it("rejects malformed, stale, zoom-mismatched geometry and underlays before errors", async () => {
  const f = fixture();
  for (const invalid of [NaN, Infinity, -1]) {
    const ticket = await f.select();
    expect(() => f.layout(ticket, 1, { x: invalid, y: 0, width: 1000, height: 800 })).toThrow();
    expect(f.layer.present).toHaveBeenLastCalledWith();
  }
  let ticket = await f.select();
  f.layout(ticket);
  expect(() => f.layout(ticket, 1)).toThrow();
  f.zoom(1.25);
  expect(() => f.layout(ticket, 2)).toThrow();
  f.zoom(1);
  f.window.emit("resize");
  expect(() => f.layout(ticket, 3)).toThrow();
  ticket = await f.select();
  f.contents.emit("zoom-changed");
  expect(() => f.layout(ticket)).toThrow();
  ticket = await f.select();
  f.contents.emit("did-start-navigation");
  expect(() => f.layout(ticket)).toThrow();
  f.size([720, 560]);
  ticket = await f.select();
  f.layout(ticket);
  expect(f.page.setBounds).toHaveBeenLastCalledWith({ x: 310, y: 304, width: 410, height: 256 });
  f.size([300, 310]);
  ticket = await f.select();
  expect(f.layout(ticket)).toBe(false);
  await f.presenter.close();
});
it("cancels pending selection and rejects old frame/ticket/hide without disturbing a replacement", async () => {
  const f = fixture(),
    wait = deferred<any>();
  f.snapshot.mockReturnValueOnce(wait.promise);
  const pending = f.select("old");
  const rejected = expect(pending).rejects.toThrow();
  f.presenter.cancel("frame", "old");
  wait.resolve({ available: true, state: { revision: 2 } });
  await rejected;
  const old = await f.select("old"),
    next = await f.select("new");
  expect(() => f.presenter.hide("frame", old)).toThrow();
  expect(() => f.presenter.hide("other-frame", next)).toThrow();
  f.presenter.cancel("frame", "old");
  expect(f.layout(next)).toBe(true);
  await f.presenter.close();
});
it("seals permanently on shield loss and keeps cleanup retryable", async () => {
  const f = fixture(),
    ticket = await f.select();
  f.layout(ticket);
  f.lost();
  expect(f.layer.present).toHaveBeenLastCalledWith();
  await expect(f.select()).rejects.toThrow();
  f.shield.close.mockRejectedValueOnce(Error("close failed"));
  await expect(f.presenter.close()).rejects.toThrow("清理未确认");
  await f.presenter.close();
  expect(f.shield.close).toHaveBeenCalledTimes(2);
});
it("awaits a late shield initialization before strict close and never shows cancelled pages", async () => {
  const f = fixture(),
    wait = deferred<any>();
  const create = vi.fn(() => wait.promise),
    options = (f.presenter as any).options;
  options.createShield = create;
  const pending = f.select(),
    rejected = expect(pending).rejects.toThrow();
  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  const closing = f.presenter.close();
  wait.resolve(f.shield);
  await closing;
  await rejected;
  expect(f.shield.close).toHaveBeenCalledOnce();
  expect(f.layer.present).not.toHaveBeenCalledWith(f.page.presentation.view, f.shield.view);
});
it("dispatches human navigation once with matching takeover+revision and permits old-ticket inspection only", async () => {
  const f = fixture();
  f.human();
  const ticket = await f.select();
  const request = {
    ...ticket,
    id: "nav",
    expectedTakeoverId: "takeover",
    expectedRevision: 2,
    navigation: { kind: "url" as const, url: "https://example.com/new" },
  };
  f.wc.loadURL.mockRejectedValueOnce(Error("ack lost"));
  expect(await f.presenter.navigate("frame", request)).toEqual({ id: "nav", outcome: "unknown" });
  await f.presenter.navigate("frame", request);
  expect(f.wc.loadURL).toHaveBeenCalledOnce();
  f.presenter.transition("a");
  expect(await f.presenter.inspectNavigation("frame", { ...ticket, id: "nav" })).toEqual({
    id: "nav",
    outcome: "unknown",
  });
  expect(await f.presenter.inspectNavigation("other", { ...ticket, id: "nav" })).toEqual({
    id: "nav",
    outcome: "unknown",
  });
  expect(() => f.presenter.navigate("frame", request)).toThrow();
  const next = await f.select();
  f.takeover("another");
  await expect(f.presenter.navigate("frame", { ...request, ...next, id: "next" })).rejects.toThrow();
  expect(f.wc.loadURL).toHaveBeenCalledOnce();
  await f.presenter.close();
});
it("never creates a browser without an existing service-owned page and exposes bounded native metadata", async () => {
  const f = fixture();
  await expect(
    f.presenter.select("frame", {
      agentId: "none",
      panelNonce: "panel",
      chromeGeneration: f.presenter.readChrome("frame").generation,
    }),
  ).rejects.toThrow("尚无");
  expect(await f.presenter.metadata("none")).toMatchObject({ hasPage: false });
  expect(await f.presenter.metadata("a")).toMatchObject({
    agentId: "a",
    hasPage: true,
    title: "Page title",
    url: "https://example.com/",
    canGoBack: true,
    canGoForward: false,
  });
  await f.presenter.close();
});
it("never underlays a valid repeated human layout just because metadata is polled", async () => {
  const f = fixture();
  f.human();
  const ticket = await f.select();
  f.layout(ticket);
  f.layer.present.mockClear();
  f.layout(ticket, 2);
  f.layout(ticket, 3);
  expect(f.layer.present.mock.calls).toEqual([[f.page.presentation.view], [f.page.presentation.view]]);
  await f.presenter.close();
});

it("human tab mutations revoke old presentation and preserve takeover; agent input is denied", async () => {
  const f = fixture();
  let ticket = await f.select();
  const request = (identity: any, id: string, navigation: any) => ({
    ...identity,
    id,
    expectedRevision: 2,
    expectedTakeoverId: "takeover",
    navigation,
  });
  await expect(f.presenter.navigate("frame", request(ticket, "denied", { kind: "tabs_create" }))).rejects.toThrow();
  expect(f.page.createTab).not.toHaveBeenCalled();
  f.human();
  for (const navigation of [
    { kind: "tabs_create" },
    { kind: "tabs_select", tabId: "tab2" },
    { kind: "tabs_close", tabId: "tab2" },
  ]) {
    ticket = await f.select();
    const input = request(ticket, navigation.kind, navigation);
    await expect(f.presenter.navigate("frame", input)).resolves.toEqual({ id: input.id, outcome: "applied" });
    expect(() => f.layout(ticket)).toThrow();
    await expect(f.presenter.inspectNavigation("frame", input)).resolves.toEqual({ id: input.id, outcome: "applied" });
    expect(f.page.state).toBe("human");
  }
  expect(f.page.createTab).toHaveBeenCalledOnce();
  expect(f.page.selectTab).toHaveBeenCalledWith("tab2");
  expect(f.page.closeTab).toHaveBeenCalledWith("tab2");
  await f.presenter.close();
});
it("tab results remain unknown on native failure or superseding control, never replayed", async () => {
  const f = fixture();
  f.human();
  const pending = deferred<string>();
  f.page.createTab.mockImplementationOnce(() => pending.promise);
  const ticket = await f.select();
  const input = {
    ...ticket,
    id: "tabchange",
    expectedRevision: 2,
    expectedTakeoverId: "takeover",
    navigation: { kind: "tabs_create" as const },
  };
  const result = f.presenter.navigate("frame", input);
  await vi.waitFor(() => expect(f.page.createTab).toHaveBeenCalledOnce());
  await expect(f.select("replacement")).rejects.toThrow();
  f.presenter.transition("a");
  pending.resolve("new");
  await expect(result).resolves.toEqual({ id: input.id, outcome: "unknown" });
  await expect(f.presenter.inspectNavigation("frame", input)).resolves.toEqual({ id: input.id, outcome: "unknown" });
  expect(f.page.createTab).toHaveBeenCalledOnce();
  await f.presenter.close();
});
it("tab metadata strips privileged URL and document control characters", async () => {
  const f = fixture();
  f.wc.getURL = () => "https://user:secret@example.com";
  f.wc.getTitle = () => "<img>\u0000title";
  const result = await f.presenter.metadata("a");
  expect(result.tabs).toEqual([
    { id: "tab1", selected: true, title: "<img> title", url: "" },
    { id: "tab2", selected: false, title: "<img> title", url: "" },
  ]);
  await f.presenter.close();
});

it("keeps failed strict tab close unknown and rejects tabs outside the selected Agent", async () => {
  const f = fixture();
  f.human();
  let ticket = await f.select();
  const base = { id: "close", expectedRevision: 2, expectedTakeoverId: "takeover" };
  await expect(
    f.presenter.navigate("frame", {
      ...ticket,
      ...base,
      id: "foreign-request",
      navigation: { kind: "tabs_select", tabId: "foreign" },
    }),
  ).rejects.toThrow();
  expect(f.page.selectTab).not.toHaveBeenCalled();
  f.page.closeTab.mockRejectedValueOnce(Error("close unconfirmed"));
  ticket = await f.select();
  const input = { ...ticket, ...base, navigation: { kind: "tabs_close" as const, tabId: "tab2" } };
  await expect(f.presenter.navigate("frame", input)).resolves.toEqual({ id: "close", outcome: "unknown" });
  await expect(f.presenter.inspectNavigation("frame", input)).resolves.toEqual({ id: "close", outcome: "unknown" });
  expect(f.page.closeTab).toHaveBeenCalledOnce();
  expect(() => f.layout(ticket)).toThrow();
  await f.presenter.close();
});

it("binds manual navigation to independent session revision and rejects execution takeover aliases", async () => {
  const f = fixture();
  f.page.state = "human";
  const session = { id: "manual", agentId: "a", revision: 2, phase: "human" };
  f.snapshot.mockImplementation(
    async () =>
      ({ available: true, state: { agentId: "a", revision: 0, phase: "idle" }, humanSession: session }) as any,
  );
  const ticket = await f.select();
  const input = {
    ...ticket,
    id: "manual-nav",
    expectedHumanSessionId: "manual",
    expectedRevision: 2,
    navigation: { kind: "tabs_select" as const, tabId: "tab2" },
  };
  expect(() => f.presenter.navigate("frame", { ...input, expectedTakeoverId: "manual" })).toThrow();
  expect(await f.presenter.navigate("frame", input)).toMatchObject({ outcome: "applied" });
  expect(f.page.selectTab).toHaveBeenCalledWith("tab2");
  const next = await f.select("next");
  session.revision = 3;
  await expect(f.presenter.navigate("frame", { ...input, ...next, id: "old-rev" })).rejects.toThrow();
  expect(f.page.selectTab).toHaveBeenCalledOnce();
});

it("keeps native input shielded when a late human page has an unknown Server manual receipt", async () => {
  const f = fixture();
  f.page.state = "human";
  f.snapshot.mockImplementation(
    async () =>
      ({
        available: true,
        state: { agentId: "a", revision: 0, phase: "idle" },
        humanSession: { id: "manual", agentId: "a", revision: 3, phase: "unknown" },
      }) as any,
  );
  const ticket = await f.select();
  expect(f.layout(ticket)).toBe(true);
  expect(f.layer.present).toHaveBeenLastCalledWith(f.page.presentation.view, f.shield.view);
  await expect(
    f.presenter.navigate("frame", {
      ...ticket,
      id: "blocked-manual",
      expectedHumanSessionId: "manual",
      expectedRevision: 3,
      navigation: { kind: "reload" },
    }),
  ).rejects.toThrow();
  expect(f.wc.reload).not.toHaveBeenCalled();
});
it("uses canonical generations for bounds and never demotes a human page for unchanged geometry", async () => {
  const f = fixture();
  f.human();
  const ticket = await f.select();
  f.layout(ticket);
  f.layer.present.mockClear();
  f.page.setBounds.mockClear();
  f.shield.view.setBounds.mockClear();
  f.layout(ticket, 2);
  expect(f.layer.present).toHaveBeenCalledTimes(1);
  expect(f.layer.present).toHaveBeenCalledWith(f.page.presentation.view);
  expect(f.layer.present).not.toHaveBeenCalledWith();
  expect(f.page.setBounds).not.toHaveBeenCalled();
  const before = f.presenter.readChrome("frame");
  const ack = f.presenter.configureChrome("frame", {
    requestId: "resize",
    sidebarVisible: true,
    expectedGeneration: before.generation,
    preferences: { ...before.preferences, railWidth: 180 },
  });
  expect(() => f.layout(ticket, 3)).toThrow();
  expect(f.layer.present).toHaveBeenLastCalledWith();
  const next = await f.select("new");
  expect(next.chromeGeneration).toBe(ack.layout.generation);
  f.layout(next);
  const expected = f.page.setBounds.mock.lastCall![0];
  expect(expected.x).toBe(440);
  expect(f.shield.view.setBounds).toHaveBeenLastCalledWith(expected);
  const hideCall = f.layer.present.mock.calls.findIndex((args) => args.length === 0);
  expect(hideCall).toBeGreaterThanOrEqual(0);
  await f.presenter.close();
});
it("explicit narrow navigation occupies the viewport and cannot present a native page", async () => {
  const f = fixture();
  f.size([360, 740]);
  const ticket = await f.select();
  expect(f.presenter.readChrome("frame").effective.workspaceHidden).toBe(true);
  expect(f.layout(ticket)).toBe(false);
  expect(f.page.setBounds).not.toHaveBeenCalled();
  await f.presenter.close();
});

it("captures the selected tab position without browser URL credentials, query or fragment", () => {
  const f = fixture();
  vi.spyOn(f.page.presentation.contents, "getURL").mockReturnValue("https://example.com/orders?token=secret#private");
  expect(f.presenter.returnPosition("a")).toBe("https://example.com/orders");
  expect(f.presenter.returnPosition("none")).toBeUndefined();
});

it("synchronizes the workbench view before returning canonical layout after a decoration change", () => {
  const f = fixture();
  f.layer.syncViewport.mockClear();
  f.size([1320, 868]);
  const canonicalMeasurement = vi.spyOn(f.window, "getContentSize");
  expect(f.presenter.readChrome("frame").viewport).toEqual({ width: 1320, height: 868, zoom: 1 });
  expect(f.layer.syncViewport).toHaveBeenCalledOnce();
  expect(f.layer.syncViewport.mock.invocationCallOrder[0]).toBeLessThan(
    canonicalMeasurement.mock.invocationCallOrder[0]!,
  );
});
