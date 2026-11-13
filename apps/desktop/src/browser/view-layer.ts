import type { BrowserWindow, View } from "electron";
const backgrounds = new WeakSet<object>();
export function isBrowserBackground(parent: object): boolean {
  return backgrounds.has(parent);
}
/** Main-only sibling layer: background pages stay composited but never cover the workbench or gain its preload. */
export class BrowserViewLayer {
  readonly parent: Pick<View, "addChildView" | "removeChildView">;
  private readonly children = new Set<View>();
  private disposed = false;
  private constructor(
    private readonly window: BrowserWindow,
    private readonly container: View,
    private readonly workbench: View,
  ) {
    window.setContentView(container);
    container.addChildView(workbench);
    this.parent = {
      addChildView: (view) => {
        if (this.disposed || view === workbench) throw new Error("Invalid browser background view");
        container.addChildView(view, 0);
        this.children.add(view);
      },
      removeChildView: (view) => {
        if (!this.children.has(view)) throw new Error("Browser view is not owned by this layer");
        container.removeChildView(view);
        this.children.delete(view);
      },
    };
    backgrounds.add(this.parent);
    window.on("resize", this.resize);
    this.resize();
  }
  static async create(window: BrowserWindow): Promise<BrowserViewLayer> {
    const { View } = await import("electron");
    return new BrowserViewLayer(window, new View(), window.contentView);
  }
  private readonly resize = () => {
    if (this.disposed || this.window.isDestroyed()) return;
    const [width, height] = this.window.getContentSize();
    this.workbench.setBounds({ x: 0, y: 0, width, height });
  };
  dispose(): void {
    if (this.disposed) return;
    if (this.children.size) throw new Error("Browser views must close before their background layer");
    this.disposed = true;
    backgrounds.delete(this.parent);
    this.window.removeListener("resize", this.resize);
    this.container.removeChildView(this.workbench);
    if (!this.window.isDestroyed()) this.window.setContentView(this.workbench);
  }
}
