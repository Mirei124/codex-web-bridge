import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
const control = vi.hoisted(() => ({
  hangLoad: false,
  generation: 0,
  startFailure: false,
  stopFailure: false,
  detachFailure: false,
  gone: false,
  release: undefined as (() => void) | undefined,
  views: [] as any[],
}));
vi.mock("electron", () => ({
  View: class {
    addChildView = vi.fn();
    removeChildView = vi.fn();
  },
  WebContentsView: class {
    webContents = Object.assign(new EventEmitter(), {
      session: Object.assign(new EventEmitter(), {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
      }),
      getLastWebPreferences: () => (this.options as any)?.webPreferences ?? {},
      debugger: { sendCommand: vi.fn() },
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn(async () => {
        if (control.hangLoad) await new Promise(() => undefined);
      }),
      isDestroyed: () => this.destroyed,
      isFocused: () => false,
      focus: vi.fn(),
      capturePage: vi.fn(async () => ({ toPNG: () => Buffer.from("89504e470d0a1a0a", "hex") })),
      throttling: true,
      getBackgroundThrottling() {
        return this.throttling;
      },
      setBackgroundThrottling(value: boolean) {
        this.throttling = value;
      },
      close: vi.fn(() => {
        queueMicrotask(() => {
          this.destroyed = true;
          this.webContents.emit("destroyed");
        });
      }),
    });
    destroyed = false;
    setBounds = vi.fn();
    setVisible = vi.fn();
    constructor(public options: unknown) {
      if ((options as any)?.webContents) this.webContents = (options as any).webContents;
      control.views.push(this);
    }
  },
}));
vi.mock("./scoped-cdp.js", async (importOriginal) => ({
  ...(await importOriginal<any>()),
  ScopedCdp: class {
    generation = `test-generation-${++control.generation}`;
    isFenced = false;
    start = vi.fn(async () => undefined);
    fence() {
      this.isFenced = true;
    }
    close = vi.fn(async () => {
      if (control.detachFailure) throw Error("debugger detach failed");
    });
  },
}));
vi.mock("./agent-browser-driver.js", () => ({
  AgentBrowserDriver: class {
    start = vi.fn(async () => {
      if (control.startFailure) throw Error("CLI start failed");
    });
    stop = vi.fn(async () => {
      if (control.release)
        await new Promise<void>((resolve) => {
          control.release = resolve;
        });
      if (control.stopFailure) throw Error("CLI still running");
    });
    close = vi.fn(async () => {
      if (control.stopFailure) throw Error("CLI still running");
    });
    run = vi.fn(async () => ({ data: {} }));
    invalidateRefs = vi.fn();
  },
}));
import { BrowserViewLayer } from "./view-layer.js";
import { BrowserViewHost } from "./view-host.js";
const hosts: BrowserViewHost[] = [];
afterEach(async () => {
  control.stopFailure = false;
  control.detachFailure = false;
  control.release?.();
  control.release = undefined;
  control.startFailure = false;
  control.hangLoad = false;
  vi.useRealTimers();
  for (const host of hosts.splice(0)) await host.close();
  control.views.length = 0;
});
async function fixture(id = "agent-a", manual = false) {
  const parent = { addChildView: vi.fn(), removeChildView: vi.fn() };
  const options = {
    agentId: id,
    manual,
    parent,
    bounds: { x: 0, y: 0, width: 500, height: 500 },
    driver: { executable: "/native/agent-browser" },
  };
  const host = await BrowserViewHost.create(options);
  hosts.push(host);
  return { host, parent, options, view: control.views.at(-1) };
}
describe("visible browser host strict lifecycle", () => {
  it("does not grant human ownership until CLI and transport have stopped", async () => {
    const { host } = await fixture();
    control.release = () => undefined;
    const takeover = host.takeOver();
    expect(host.state).toBe("fenced");
    expect(() => host.run("test-generation", { kind: "snapshot" })).toThrow();
    await expect(host.finishHuman()).rejects.toThrow();
    control.release!();
    control.release = undefined;
    await takeover;
    expect(host.state).toBe("human");
    expect(await host.finishHuman()).toEqual({ agentId: "agent-a" });
  });
  it("retains a fenced failed stop and permits explicit retry without losing the view", async () => {
    const { host, view } = await fixture();
    control.stopFailure = true;
    await expect(host.takeOver()).rejects.toThrow("CLI still running");
    expect(host.state).toBe("fenced");
    expect(view.destroyed).toBe(false);
    await expect(host.close()).rejects.toThrow();
    control.stopFailure = false;
    await host.close();
    expect(host.state).toBe("closed");
    expect(view.destroyed).toBe(true);
  });
  it("awaits asynchronous native destruction and keeps per-Agent ownership until cleanup succeeds", async () => {
    const { host, options, parent, view } = await fixture();
    await expect(BrowserViewHost.create(options)).rejects.toThrow("占用");
    control.detachFailure = true;
    await expect(host.close()).rejects.toThrow("debugger detach failed");
    expect(parent.removeChildView).not.toHaveBeenCalled();
    control.detachFailure = false;
    await host.close();
    expect(view.destroyed).toBe(true);
    expect(parent.removeChildView).toHaveBeenCalledTimes(1);
    const replacement = await BrowserViewHost.create(options);
    hosts.push(replacement);
  });
  it("isolates permissions and prevents downloads and privileged navigation", async () => {
    const { view } = await fixture();
    expect(view.options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    });
    expect(view.options.webPreferences.preload).toBeUndefined();
    expect(view.webContents.session.setDevicePermissionHandler.mock.calls[0][0]()).toBe(false);
    expect(view.webContents.setWindowOpenHandler.mock.calls[0][0]({ url: "file:///etc/passwd" })).toEqual({
      action: "deny",
    });
    const preventDefault = vi.fn(),
      cancel = vi.fn();
    view.webContents.emit("will-navigate", { preventDefault }, "file:///etc/passwd");
    expect(preventDefault).toHaveBeenCalledTimes(1);
    view.webContents.session.emit("will-download", { preventDefault }, { cancel });
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("adopts native popups in the background without changing automation generation", async () => {
    const { host, view } = await fixture();
    const generation = host.generation;
    const handler = view.webContents.setWindowOpenHandler.mock.calls[0][0];
    expect(handler({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
    const response = handler({ url: "about:blank" });
    expect(response.overrideBrowserWindowOptions.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: view.options.webPreferences.partition,
    });
    const native = new (view.constructor as any)({ webPreferences: view.options.webPreferences });
    native.webContents.session = view.webContents.session;
    const contents = response.createWindow({ webContents: native.webContents });
    const popup = control.views.at(-1);
    expect(popup.options).toEqual({ webContents: native.webContents });
    expect(contents).toBe(popup.webContents);
    expect(popup.webContents.loadURL).not.toHaveBeenCalled();
    expect(popup.setVisible).toHaveBeenCalledWith(false);
    expect(host.listTabs()).toHaveLength(2);
    expect(host.listTabs()[0].selected).toBe(true);
    expect(host.generation).toBe(generation);
    popup.webContents.emit("close");
    await expect(host.selectTab(host.listTabs()[1].id)).rejects.toThrow("正在关闭");
    await vi.waitFor(() => expect(host.listTabs()).toHaveLength(1));
    expect(host.generation).toBe(generation);
  });
  it("rejects a popup that starts closing while selection waits for the old driver", async () => {
    const { host, view } = await fixture();
    const native = new (view.constructor as any)({ webPreferences: view.options.webPreferences });
    native.webContents.session = view.webContents.session;
    view.webContents.setWindowOpenHandler.mock.calls[0]
      [0]({ url: "about:blank" })
      .createWindow({ webContents: native.webContents });
    const popupId = host.listTabs()[1].id;
    control.release = () => {};
    const selecting = host.selectTab(popupId);
    native.webContents.emit("close");
    control.release?.();
    control.release = undefined;
    await expect(selecting).rejects.toThrow("正在关闭");
    expect(host.listTabs()[0].selected).toBe(true);
    await vi.waitFor(() => expect(host.listTabs()).toHaveLength(1));
  });
  it("returns an agent self-close to fenced blank until an explicit tab selection grants a generation", async () => {
    const { host, view } = await fixture();
    const selected = host.listTabs()[0].id;
    view.webContents.emit("close");
    expect(() => host.generation).toThrow("不可由 Agent 操作");
    await vi.waitFor(() => expect(host.canRecover({ kind: "tabs_list" })).toBe(true));
    expect(host.state).toBe("fenced");
    expect(view.webContents.isDestroyed()).toBe(true);
    expect(host.listTabs()[0].id).not.toBe(selected);
    expect(host.canRecover({ kind: "snapshot" })).toBe(false);
    await host.selectTab(host.listTabs()[0].id);
    expect(host.state).toBe("agent");
    expect(host.canRecover({ kind: "tabs_list" })).toBe(false);
  });
  it("returns a self-closing human popup to its opener without granting automation", async () => {
    const { host, view, options } = await fixture("manual-popup", true);
    const changing = vi.fn();
    Object.assign(options, { onPageChanging: changing });
    const opener = host.listTabs()[0].id;
    const native = new (view.constructor as any)({ webPreferences: view.options.webPreferences });
    native.webContents.session = view.webContents.session;
    view.webContents.setWindowOpenHandler.mock.calls[0]
      [0]({ url: "about:blank" })
      .createWindow({ webContents: native.webContents });
    await host.selectTab(host.listTabs()[1].id);
    native.webContents.emit("close");
    expect(changing).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(host.listTabs()).toEqual([{ id: opener, selected: true }]));
    expect(host.state).toBe("human");
    expect(() => host.generation).toThrow();
  });
  it("uses a human blank page when the self-closing popup's opener was closed", async () => {
    const { host, view } = await fixture("manual-orphan", true);
    const opener = host.listTabs()[0].id;
    const native = new (view.constructor as any)({ webPreferences: view.options.webPreferences });
    native.webContents.session = view.webContents.session;
    view.webContents.setWindowOpenHandler.mock.calls[0]
      [0]({ url: "about:blank" })
      .createWindow({ webContents: native.webContents });
    await host.selectTab(host.listTabs()[1].id);
    await host.closeTab(opener);
    native.webContents.emit("close");
    await vi.waitFor(() => expect(native.webContents.isDestroyed()).toBe(true));
    await vi.waitFor(() => expect(host.state).toBe("human"));
    expect(host.listTabs()).toHaveLength(1);
    expect(() => host.generation).toThrow();
  });
  it("retains unsafe native popup handles for strict shutdown cleanup", async () => {
    const { host, view } = await fixture();
    const native = new (view.constructor as any)({ webPreferences: { sandbox: false } });
    native.webContents.session = view.webContents.session;
    const response = view.webContents.setWindowOpenHandler.mock.calls[0][0]({ url: "about:blank" });
    expect(() => response.createWindow({ webContents: native.webContents })).toThrow("安全隔离");
    expect(host.listTabs()).toHaveLength(1);
    await host.close();
    expect(native.webContents.isDestroyed()).toBe(true);
  });
  it("denies popup creation at the handle limit and while closing", async () => {
    const { host, view } = await fixture();
    const handler = view.webContents.setWindowOpenHandler.mock.calls[0][0];
    for (let i = 1; i < 32; i++) {
      const native = new (view.constructor as any)({ webPreferences: view.options.webPreferences });
      native.webContents.session = view.webContents.session;
      handler({ url: "about:blank" }).createWindow({ webContents: native.webContents });
    }
    expect(handler({ url: "https://example.com" })).toEqual({ action: "deny" });
    const closing = host.close();
    expect(handler({ url: "about:blank" })).toEqual({ action: "deny" });
    await closing;
  });
  it("keeps a failed-start cleanup handle available for strict shutdown retry", async () => {
    const parent = { addChildView: vi.fn(), removeChildView: vi.fn() };
    control.startFailure = true;
    control.stopFailure = true;
    const options = {
      agentId: "failed-start",
      parent,
      bounds: { x: 0, y: 0, width: 500, height: 500 },
      driver: { executable: "/native/agent-browser" },
    };
    await expect(BrowserViewHost.create(options)).rejects.toThrow("CLI start failed");
    await expect(BrowserViewHost.create(options)).rejects.toThrow("占用");
    control.startFailure = false;
    control.stopFailure = false;
    await BrowserViewHost.closeOwned("failed-start");
    expect(control.views.at(-1).destroyed).toBe(true);
    const host = await BrowserViewHost.create(options);
    hosts.push(host);
  });
  it("regrants the same background page without navigating and invalidates the old generation", async () => {
    const workbench = { setBounds: vi.fn(), webContents: { isDestroyed: () => false, focus: vi.fn() } };
    const window = Object.assign(new EventEmitter(), {
      contentView: workbench,
      isDestroyed: () => false,
      setContentView: vi.fn(),
      getContentSize: () => [800, 600],
    });
    const layer = await BrowserViewLayer.create(window as any, workbench as any);
    const host = await BrowserViewHost.create({
      agentId: "same-page",
      parent: layer.parent,
      hidden: true,
      bounds: { x: 0, y: 0, width: 500, height: 500 },
      driver: { executable: "/native/agent-browser" },
    });
    hosts.push(host);
    const contents = control.views.at(-1).webContents;
    const first = host.generation;
    await host.release();
    expect(host.state).toBe("fenced");
    const second = await host.grant();
    expect(second).not.toBe(first);
    await host.takeOver();
    await host.finishHuman();
    expect(host.state).toBe("fenced");
    const third = await host.grant();
    expect(third).not.toBe(second);
    expect(contents.loadURL).toHaveBeenCalledOnce();
    expect(contents.isDestroyed()).toBe(false);
    await host.close();
    layer.dispose();
    expect(window.setContentView).toHaveBeenCalledOnce();
  });
  it("rejects a raw parent pretending to provide an invisible background", async () => {
    await expect(
      BrowserViewHost.create({
        agentId: "unsafe-hidden",
        parent: { addChildView() {}, removeChildView() {} },
        hidden: true,
        bounds: { x: 0, y: 0, width: 800, height: 600 },
        driver: { executable: "/native/agent-browser" },
      }),
    ).rejects.toThrow("可信工作台兄弟层");
  });
  it("bounds a page that never finishes initial loading and rolls back the owned view", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    control.hangLoad = true;
    const parent = { addChildView: vi.fn(), removeChildView: vi.fn() };
    const creating = BrowserViewHost.create({
      agentId: "never-load",
      parent,
      bounds: { x: 0, y: 0, width: 500, height: 500 },
      driver: { executable: "/native/agent-browser" },
    });
    const rejected = expect(creating).rejects.toThrow("加载超时");
    await vi.waitFor(() => expect(parent.addChildView).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(15001);
    await rejected;
    expect(parent.removeChildView).toHaveBeenCalledTimes(1);
    expect(control.views.at(-1).destroyed).toBe(true);
    control.hangLoad = false;
    await BrowserViewHost.closeOwned("never-load");
  });
});
it("restores activation before human ACK and accepts actual page destruction as the failed-reset cleanup proof", async () => {
  const { host, view } = await fixture();
  expect(view.webContents.throttling).toBe(false);
  view.webContents.debugger.sendCommand.mockImplementation(async (method: string, params: { enabled: boolean }) => {
    if (method === "Emulation.setFocusEmulationEnabled" && params.enabled === false)
      throw Error("reset not acknowledged");
    return {};
  });
  await expect(host.takeOver()).rejects.toThrow("尚未确认");
  expect(host.state).toBe("fenced");
  expect(view.webContents.throttling).toBe(true);
  await host.close();
  expect(view.webContents.isDestroyed()).toBe(true);
  expect(host.state).toBe("closed");
});
it("re-enables rendering activation on a fresh generation after human release", async () => {
  const { host, view } = await fixture();
  await host.takeOver();
  expect(view.webContents.throttling).toBe(true);
  await host.finishHuman();
  await host.grant();
  expect(view.webContents.throttling).toBe(false);
  const enabling = view.webContents.debugger.sendCommand.mock.calls.filter(
    (call: any[]) => call[0] === "Emulation.setFocusEmulationEnabled" && call[1].enabled === true,
  );
  expect(enabling).toHaveLength(2);
});

it("captures a reused hidden page directly without changing focus and rejects stale generation or late human results", async () => {
  const { host, view } = await fixture("native-screenshot");
  const first = host.generation;
  expect(await host.run(first, { kind: "screenshot" })).toMatchObject({ generation: first, png: expect.any(Buffer) });
  expect(view.webContents.capturePage).toHaveBeenCalledWith(undefined, { stayHidden: true, stayAwake: true });
  expect(view.webContents.focus).not.toHaveBeenCalled();
  await host.release();
  const second = await host.grant();
  expect(second).not.toBe(first);
  await expect(host.run(first, { kind: "screenshot" })).rejects.toThrow("当前");
  expect(view.webContents.capturePage).toHaveBeenCalledTimes(1);
  let finish!: (image: { toPNG: () => Buffer }) => void;
  view.webContents.capturePage.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = host.run(second, { kind: "screenshot" });
  const rejected = expect(pending).rejects.toThrow("当前");
  await host.takeOver();
  finish({ toPNG: () => Buffer.from("89504e470d0a1a0a", "hex") });
  await rejected;
  expect(view.webContents.focus).not.toHaveBeenCalled();
});
it("rejects malformed native screenshot bytes", async () => {
  const { host, view } = await fixture("invalid-native-screenshot");
  view.webContents.capturePage.mockResolvedValueOnce({ toPNG: () => Buffer.from("not PNG") });
  await expect(host.run(host.generation, { kind: "screenshot" })).rejects.toThrow("格式");
});

describe("Agent browser tab ownership", () => {
  it("switches only after fencing and gives each selection a fresh generation on the original document", async () => {
    const { host, view: first } = await fixture("tabs-switch");
    const original = host.listTabs()[0].id;
    const generation = host.generation;
    const second = await host.createTab("https://example.test/");
    expect(host.listTabs()).toEqual([
      { id: original, selected: false },
      { id: second, selected: true },
    ]);
    expect(first.setVisible).toHaveBeenLastCalledWith(false);
    expect(first.webContents.throttling).toBe(true);
    const next = host.presentation.contents;
    expect(next).not.toBe(first.webContents);
    const secondGeneration = host.generation;
    await host.selectTab(original);
    expect(host.presentation.contents).toBe(first.webContents);
    expect(host.generation).not.toBe(generation);
    expect(host.generation).not.toBe(secondGeneration);
    expect(first.webContents.loadURL).toHaveBeenCalledOnce();
    expect(first.setVisible).toHaveBeenLastCalledWith(true);
    expect(next.getBackgroundThrottling()).toBe(true);
  });
  it("does not create another page when draining the old generation fails, and remains retryable", async () => {
    const { host } = await fixture("tabs-drain");
    const original = host.listTabs()[0].id;
    control.stopFailure = true;
    await expect(host.createTab()).rejects.toThrow("CLI still running");
    expect(host.listTabs()).toEqual([{ id: original, selected: true }]);
    expect(host.state).toBe("fenced");
    control.stopFailure = false;
    await host.createTab();
    expect(host.state).toBe("fenced");
  });
  it("retains all documents and failed-start handles until explicit close confirms cleanup", async () => {
    const { host, view } = await fixture("tabs-failed-create");
    control.startFailure = true;
    control.stopFailure = true;
    await expect(host.createTab()).rejects.toThrow();
    control.stopFailure = false;
    control.startFailure = false;
    await host.createTab();
    const pages = [...control.views];
    await host.close();
    expect(view.destroyed).toBe(true);
    expect(pages.every((page) => page.destroyed)).toBe(true);
  });
  it("keeps human mode across new/select/close, uses one partition and replaces the last tab", async () => {
    const { host, view } = await fixture("tabs-human");
    const first = host.listTabs()[0].id;
    await host.takeOver();
    const second = await host.createTab();
    expect(host.state).toBe("human");
    expect(control.views.at(-1).options.webPreferences.partition).toBe(view.options.webPreferences.partition);
    await host.selectTab(first);
    expect(host.state).toBe("human");
    await host.closeTab(second);
    expect(host.presentation.contents).toBe(view.webContents);
    await host.closeTab(first);
    expect(view.destroyed).toBe(true);
    expect(host.listTabs()).toHaveLength(1);
    expect(host.listTabs()[0].id).not.toBe(first);
    expect(host.state).toBe("human");
  });
});

it("seals tab mutations synchronously during close and shares the same close result", async () => {
  const { host } = await fixture("tabs-close-gate");
  control.release = () => undefined;
  const closing = host.close();
  expect(host.close()).toBe(closing);
  await expect(host.createTab()).rejects.toThrow("已关闭");
  await expect(host.selectTab(host.listTabs()[0].id)).rejects.toThrow("已关闭");
  expect(() => host.run("old", { kind: "snapshot" })).toThrow();
  control.release!();
  control.release = undefined;
  await closing;
  expect(host.state).toBe("closed");
});
it("installs the singleflight before a native control callback can reenter tab mutation", async () => {
  const { host, view } = await fixture("tabs-reentry");
  let nested: Promise<unknown> | undefined;
  view.webContents.debugger.sendCommand.mockImplementation(async () => {
    nested = host.createTab();
    void nested.catch(() => undefined);
    return {};
  });
  await host.takeOver();
  await expect(nested).rejects.toThrow("正忙");
  expect(host.listTabs()).toHaveLength(1);
});

it("bounds retained creation handles as well as successfully registered tabs", async () => {
  const { host } = await fixture("tabs-handle-limit");
  control.startFailure = true;
  for (let index = 0; index < 31; index++) {
    // Explicitly regrant the original selected page so the next creation exercises failed automation startup.
    control.startFailure = false;
    if (host.state === "fenced") await host.grant();
    control.startFailure = true;
    await expect(host.createTab()).rejects.toThrow("CLI start failed");
  }
  expect(host.listTabs()).toHaveLength(1);
  await expect(host.createTab()).rejects.toThrow("达到上限");
  control.startFailure = false;
  await host.close();
  expect(host.state).toBe("closed");
});

it("creates a manual document without a CDP generation and later grants a fresh automation transport", async () => {
  const before = control.generation;
  const { host } = await fixture("manual-agent", true);
  expect(host.state).toBe("human");
  expect(control.generation).toBe(before);
  expect(() => host.generation).toThrow();
  await host.finishHuman();
  expect(host.state).toBe("fenced");
  await host.grant();
  expect(host.state).toBe("agent");
  expect(control.generation).toBeGreaterThan(before);
});
