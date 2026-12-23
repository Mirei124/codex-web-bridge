import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ failClose: false, hangClose: false, failLayer: false }));
vi.mock("electron", () => ({
  BaseWindow: class extends EventEmitter {
    dead = false;
    contentView: unknown;
    setContentView(view: unknown) {
      if (state.failLayer) throw Error("layer creation failed");
      this.contentView = view;
    }
    isDestroyed() {
      return this.dead;
    }
    getContentSize() {
      return [720, 560];
    }
    destroy() {
      this.dead = true;
      this.emit("closed");
    }
  },
  View: class {
    addChildView = vi.fn();
    removeChildView = vi.fn();
  },
  WebContentsView: class {
    setBounds = vi.fn();
    setBackgroundColor = vi.fn();
    webContents = Object.assign(new EventEmitter(), {
      dead: false,
      mainFrame: { isDestroyed: () => false },
      send: vi.fn(),
      isDestroyed() {
        return this.dead;
      },
      close: () => {
        if (state.failClose) throw Error("contents close failed");
        if (!state.hangClose)
          queueMicrotask(() => {
            this.webContents.dead = true;
            this.webContents.emit("destroyed");
          });
      },
    });
    constructor(public options: unknown) {}
  },
}));
import { workbenchStartupBackground } from "./window-theme.js";
import { WorkbenchWindow } from "./workbench-window.js";
afterEach(async () => {
  state.failClose = state.hangClose = state.failLayer = false;
  vi.useRealTimers();
  await WorkbenchWindow.closeOwned();
});
const create = (onCleanupError?: (error: unknown) => void) =>
  WorkbenchWindow.create({
    window: { width: 1000 },
    webPreferences: { preload: "/owned/preload.cjs", sandbox: true, contextIsolation: true, nodeIntegration: false },
    onCleanupError,
  });
it("always owns an explicit workbench WC with preload and resize even without a browser binary", async () => {
  const owner = await create();
  expect((owner.view as any).options.webPreferences.preload).toBe("/owned/preload.cjs");
  expect(owner.view.setBackgroundColor).toHaveBeenCalledWith(workbenchStartupBackground);
  expect(owner.view.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 720, height: 560 });
  expect(owner.contents.isDestroyed()).toBe(false);
  await owner.closeContents();
  expect(owner.contents.isDestroyed()).toBe(true);
  expect(owner.window.isDestroyed()).toBe(false);
  await owner.close();
  expect(owner.window.isDestroyed()).toBe(true);
});
it("keeps failed explicit close owned and retryable instead of destroying its native window", async () => {
  const owner = await create();
  state.failClose = true;
  await expect(owner.close()).rejects.toThrow("contents close failed");
  expect(owner.window.isDestroyed()).toBe(false);
  state.failClose = false;
  await WorkbenchWindow.closeOwned();
  expect(owner.contents.isDestroyed()).toBe(true);
  expect(owner.window.isDestroyed()).toBe(true);
});
it("requires actual destroyed confirmation with bounded timeout before exit", async () => {
  vi.useFakeTimers();
  const owner = await create();
  state.hangClose = true;
  const rejected = expect(owner.closeContents()).rejects.toThrow("尚未确认关闭");
  await vi.advanceTimersByTimeAsync(3001);
  await rejected;
  expect(owner.window.isDestroyed()).toBe(false);
  state.hangClose = false;
  const closing = owner.closeContents();
  await vi.advanceTimersByTimeAsync(1);
  await closing;
  expect(owner.contents.isDestroyed()).toBe(true);
});
it("reports an unexpected native close failure and retains the WC for explicit cleanup retry", async () => {
  const report = vi.fn(),
    owner = await create(report);
  state.failClose = true;
  owner.window.destroy();
  await vi.waitFor(() => expect(report).toHaveBeenCalled());
  expect(owner.contents.isDestroyed()).toBe(false);
  expect(owner.lastCleanupError).toBeInstanceOf(Error);
  state.failClose = false;
  await WorkbenchWindow.closeOwned();
  expect(owner.contents.isDestroyed()).toBe(true);
});
it("retains partially initialized cleanup after layer construction fails", async () => {
  state.failLayer = true;
  state.failClose = true;
  await expect(create()).rejects.toThrow("layer creation failed");
  state.failLayer = state.failClose = false;
  await WorkbenchWindow.closeOwned();
});

it("contains renderer send races so a state observer cannot prevent native stop after a crash", async () => {
  const owner = await create(),
    lost = vi.fn();
  owner.onRendererLost(lost);
  expect(owner.forward("workbench:state-event", {})).toBe(false);
  owner.contents.emit("did-finish-load");
  expect(owner.forward("workbench:state-event", {})).toBe(true);
  (owner.contents.send as any).mockImplementationOnce(() => {
    throw Error("no render frame");
  });
  expect(() => owner.forward("workbench:state-event", { status: "stopping" })).not.toThrow();
  expect(lost).toHaveBeenCalledOnce();
  expect(owner.forward("workbench:runtime-event", {})).toBe(false);
  owner.contents.emit("render-process-gone", {});
  expect(lost).toHaveBeenCalledOnce();
  await owner.closeContents();
  expect(owner.contents.isDestroyed()).toBe(true);
});
