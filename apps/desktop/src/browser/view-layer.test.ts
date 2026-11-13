import { EventEmitter } from "node:events";
import { it, expect, vi } from "vitest";
vi.mock("electron", () => ({
  View: class {
    children: unknown[] = [];
    addChildView(view: unknown, index = this.children.length) {
      this.children.splice(index, 0, view);
    }
    removeChildView(view: unknown) {
      this.children.splice(this.children.indexOf(view), 1);
    }
  },
}));
import { BrowserViewLayer, isBrowserBackground } from "./view-layer.js";
it("uses composited siblings beneath the unchanged workbench, resizes it, and detaches it only after browsers close", async () => {
  let size = [1000, 700];
  const workbench = { setBounds: vi.fn(), webContents: { isDestroyed: () => false, focus: vi.fn() } };
  const window = Object.assign(new EventEmitter(), {
    contentView: workbench,
    setContentView: vi.fn(),
    isDestroyed: () => false,
    getContentSize: () => size,
  });
  const layer = await BrowserViewLayer.create(window as any, workbench as any);
  const container = window.setContentView.mock.calls[0]![0];
  expect(isBrowserBackground(layer.parent)).toBe(true);
  expect(container.children).toEqual([workbench]);
  const a = { webContents: { isFocused: () => true } } as any,
    b = {} as any;
  layer.parent.addChildView(a);
  layer.parent.addChildView(b);
  expect(container.children).toEqual([b, a, workbench]);
  expect(workbench.webContents.focus).toHaveBeenCalledOnce();
  size = [720, 560];
  window.emit("resize");
  expect(workbench.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 720, height: 560 });
  expect(() => layer.parent.removeChildView(workbench as any)).toThrow();
  expect(() => layer.dispose()).toThrow("must close");
  layer.parent.removeChildView(a);
  layer.parent.removeChildView(b);
  expect(container.children).toEqual([workbench]);
  layer.dispose();
  layer.dispose();
  expect(isBrowserBackground(layer.parent)).toBe(false);
  expect(window.setContentView).toHaveBeenCalledOnce();
  expect(container.children).toEqual([]);
  expect(window.listenerCount("resize")).toBe(0);
  expect(() => layer.parent.addChildView(a)).toThrow();
});

it("requires the explicit live workbench WebContentsView instead of a BrowserWindow wrapper", async () => {
  await expect(BrowserViewLayer.create({} as any, undefined as any)).rejects.toThrow("Explicit live");
  await expect(BrowserViewLayer.create({} as any, { webContents: { isDestroyed: () => true } } as any)).rejects.toThrow(
    "Explicit live",
  );
});
