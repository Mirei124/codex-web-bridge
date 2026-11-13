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
  const page = { state: "agent", presentation: { view: {}, contents: wc }, setBounds: vi.fn() };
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
  const select = (nonce = "panel") => presenter.select("frame", { agentId: "a", panelNonce: nonce });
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
  expect(f.page.setBounds).toHaveBeenLastCalledWith({ x: 246, y: 224, width: 754, height: 576 });
  expect(f.layer.present).toHaveBeenLastCalledWith(f.page.presentation.view, f.shield.view);
  f.human();
  expect(f.layout(ticket, 2)).toBe(true);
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
  expect(() => f.layout(ticket, 2)).toThrow("区域无效");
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
  expect(f.page.setBounds).toHaveBeenLastCalledWith({ x: 246, y: 304, width: 474, height: 256 });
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
  await expect(f.presenter.select("frame", { agentId: "none", panelNonce: "panel" })).rejects.toThrow("尚无");
  expect(await f.presenter.metadata("none")).toMatchObject({ hasPage: false });
  expect(await f.presenter.metadata("a")).toEqual({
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
