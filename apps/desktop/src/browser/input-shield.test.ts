import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  created: [] as any[],
  failClose: false,
  failLoad: false,
  waitLoad: undefined as Promise<void> | undefined,
}));
vi.mock("electron", () => ({
  WebContentsView: class {
    setBackgroundColor = vi.fn();
    webContents = Object.assign(new EventEmitter(), {
      dead: false,
      session: { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() },
      setWindowOpenHandler: vi.fn(),
      isDestroyed() {
        return this.dead;
      },
      loadURL: async () => {
        if (state.failLoad) throw Error("load failed");
        await state.waitLoad;
      },
      close: () => {
        if (state.failClose) throw Error("close failed");
        queueMicrotask(() => {
          this.webContents.dead = true;
          this.webContents.emit("destroyed");
        });
      },
    });
    constructor(public options: any) {
      state.created.push(this);
    }
  },
}));
import { BrowserInputShield } from "./input-shield.js";
afterEach(async () => {
  state.failClose = state.failLoad = false;
  state.waitLoad = undefined;
  await BrowserInputShield.closeOwned();
  state.created = [];
});
it("uses no preload or privileged world and fences a crashed-but-not-destroyed shield", async () => {
  const lost = vi.fn(),
    shield = await BrowserInputShield.create(lost),
    view = shield.view as any;
  expect(view.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
  expect(view.options.webPreferences.preload).toBeUndefined();
  view.webContents.emit("render-process-gone", {});
  expect(lost).toHaveBeenCalledOnce();
  expect(view.webContents.isDestroyed()).toBe(false);
  expect(() => shield.view).toThrow();
  await shield.close();
});
it("retains failed initialization cleanup and retries the actual owned WC", async () => {
  state.failLoad = state.failClose = true;
  await expect(BrowserInputShield.create(vi.fn())).rejects.toThrow("load failed");
  expect(state.created[0].webContents.isDestroyed()).toBe(false);
  state.failClose = false;
  await BrowserInputShield.closeOwned();
  expect(state.created[0].webContents.isDestroyed()).toBe(true);
});
it("cannot return a live view after closeOwned interrupts async initialization", async () => {
  let resolve!: () => void;
  state.waitLoad = new Promise((r) => {
    resolve = r;
  });
  const creating = BrowserInputShield.create(vi.fn()),
    rejected = expect(creating).rejects.toThrow("已关闭");
  await vi.waitFor(() => expect(state.created).toHaveLength(1));
  await BrowserInputShield.closeOwned();
  resolve();
  await rejected;
  expect(state.created[0].webContents.isDestroyed()).toBe(true);
});
