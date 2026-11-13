import type { BaseWindow, WebContentsView, WebContents, View } from "electron";
const backgrounds = new WeakSet<object>();
export function isBrowserBackground(parent: object): boolean {
  return backgrounds.has(parent);
}
/** Main-only sibling layer: background pages stay composited but never cover the workbench or gain its preload. */
export class BrowserViewLayer {
  readonly parent: Pick<View, "addChildView" | "removeChildView">;
  private readonly children = new Set<View>();
  private disposed = false;
  private readonly contents: WebContents;
  private size?: [number, number];
  private presented?: View;
  private shield?: View;
  private constructor(
    private readonly window: BaseWindow,
    private readonly container: View,
    private readonly workbench: WebContentsView,
  ) {
    this.contents = workbench.webContents;
    window.setContentView(container);
    container.addChildView(workbench);
    this.parent = {
      addChildView: (view) => {
        if (this.disposed || view === workbench) throw new Error("Invalid browser background view");
        const contents = (view as Partial<WebContentsView>).webContents;
        const hadFocus = contents?.isFocused();
        container.addChildView(view, 0);
        if (hadFocus && !this.contents.isDestroyed()) this.contents.focus();
        this.children.add(view);
      },
      removeChildView: (view) => {
        if (!this.children.has(view)) throw new Error("Browser view is not owned by this layer");
        const contents = (view as Partial<WebContentsView>).webContents;
        const hadFocus = contents?.isFocused();
        container.removeChildView(view);
        if (hadFocus && !this.contents.isDestroyed()) this.contents.focus();
        this.children.delete(view);
      },
    };
    backgrounds.add(this.parent);
    window.on("resize", this.resize);
    this.resize();
  }
  static async create(window: BaseWindow, workbench: WebContentsView): Promise<BrowserViewLayer> {
    if (!workbench?.webContents || workbench.webContents.isDestroyed())
      throw new Error("Explicit live workbench WebContentsView is required");
    const { View } = await import("electron");
    return new BrowserViewLayer(window, new View(), workbench);
  }
  private readonly resize = () => this.syncViewport();
  /** WM/menu decoration changes may alter content size without a second resize event. */
  syncViewport(): void {
    if (this.disposed || this.window.isDestroyed() || this.contents.isDestroyed()) return;
    const [width, height] = this.window.getContentSize();
    if (this.size?.[0] === width && this.size[1] === height) return;
    this.workbench.setBounds({ x: 0, y: 0, width, height });
    this.size = [width, height];
  }
  /** Only main may promote an already-owned page; hiding preserves the page and its lease. */
  present(view?: View, shield?: View): void {
    if (this.disposed) throw new Error("Browser layer is closed");
    if (view && !this.children.has(view)) throw new Error("Browser page is not owned");
    if (view === this.presented && shield === this.shield && view) {
      if (shield && !this.contents.isDestroyed()) this.contents.focus();
      return;
    }
    const previous = this.presented,
      previousShield = this.shield;
    if (this.shield) this.container.removeChildView(this.shield);
    this.shield = undefined;
    if (this.presented && this.children.has(this.presented)) this.container.addChildView(this.presented, 0);
    this.presented = undefined;
    if (view) {
      this.container.addChildView(view);
      this.presented = view;
      if (shield) {
        this.container.addChildView(shield);
        this.shield = shield;
      }
    }
    if ((!view || view !== previous || shield || previousShield) && !this.contents.isDestroyed()) this.contents.focus();
  }
  dispose(): void {
    if (this.disposed) return;
    if (this.children.size) throw new Error("Browser views must close before their background layer");
    this.present();
    this.disposed = true;
    backgrounds.delete(this.parent);
    this.window.removeListener("resize", this.resize);
    this.container.removeChildView(this.workbench);
  }
}
