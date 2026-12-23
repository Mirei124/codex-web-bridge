import type { BaseWindow, BaseWindowConstructorOptions, WebContentsView, WebPreferences } from "electron";
import { workbenchStartupBackground } from "./window-theme.js";
import { BrowserViewLayer } from "./browser/view-layer.js";
import { bounded } from "./browser/scoped-cdp.js";
const owners = new Set<WorkbenchWindow>();
/** Composition, not inheritance. BaseWindow never owns the lifetime of these explicit WebContents. */
export class WorkbenchWindow {
  private window_?: BaseWindow;
  private view_?: WebContentsView;
  private layer_?: BrowserViewLayer;
  private closing?: Promise<void>;
  private cleanupError?: unknown;
  private rendererAlive = false;
  private rendererLost = false;
  private lostListeners = new Set<() => void>();
  private constructor(private readonly reportCleanupError?: (error: unknown) => void) {}
  get window(): BaseWindow {
    if (!this.window_) throw new Error("Workbench window is not initialized");
    return this.window_;
  }
  get view(): WebContentsView {
    if (!this.view_) throw new Error("Workbench view is not initialized");
    return this.view_;
  }
  get contents() {
    return this.view.webContents;
  }
  get layer(): BrowserViewLayer {
    if (!this.layer_) throw new Error("Workbench layer is not initialized");
    return this.layer_;
  }
  get lastCleanupError(): unknown {
    return this.cleanupError;
  }
  static async create(options: {
    window: BaseWindowConstructorOptions;
    webPreferences: WebPreferences;
    onCleanupError?: (error: unknown) => void;
  }): Promise<WorkbenchWindow> {
    const owner = new WorkbenchWindow(options.onCleanupError);
    owners.add(owner);
    try {
      const { BaseWindow, WebContentsView } = await import("electron");
      owner.window_ = new BaseWindow(options.window);
      owner.window_.once("closed", () => {
        void owner.close().catch((error) => {
          owner.cleanupError = error;
          owner.reportCleanupError?.(error);
        });
      });
      owner.view_ = new WebContentsView({ webPreferences: options.webPreferences });
      owner.view_.setBackgroundColor(workbenchStartupBackground);
      owner.view_.webContents.on("did-finish-load", () => {
        owner.rendererAlive = true;
        owner.rendererLost = false;
      });
      owner.view_.webContents.on("render-process-gone", () => owner.invalidateRenderer());
      owner.view_.webContents.on("destroyed", () => owner.invalidateRenderer());
      owner.layer_ = await BrowserViewLayer.create(owner.window_, owner.view_);
      return owner;
    } catch (error) {
      await owner.close().catch(() => undefined); // rollback only: failed handles remain in owners for explicit retry
      throw error;
    }
  }
  onRendererLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    if (this.rendererLost) listener();
    return () => this.lostListeners.delete(listener);
  }
  /** Observation must never throw back through RuntimeHost state transitions or prevent shutdown IPC. */
  forward(channel: "workbench:runtime-event" | "workbench:state-event", value: unknown): boolean {
    if (!this.rendererAlive || !this.view_ || this.contents.isDestroyed()) return false;
    try {
      if (this.contents.mainFrame.isDestroyed()) {
        this.invalidateRenderer();
        return false;
      }
      this.contents.send(channel, value);
      return true;
    } catch {
      this.invalidateRenderer();
      return false;
    }
  }
  private invalidateRenderer(): void {
    this.rendererAlive = false;
    if (this.rendererLost) return;
    this.rendererLost = true;
    for (const listener of this.lostListeners) {
      try {
        listener();
      } catch {
        console.error("Workbench renderer loss observer failed; owned cleanup remains retryable.");
      }
    }
  }
  /** Strict normal-exit barrier. Caller must stop the service/browser children first. */
  closeContents(): Promise<void> {
    return (this.closing ??= this.performCloseContents().finally(() => {
      this.closing = undefined;
    }));
  }
  private async performCloseContents(): Promise<void> {
    const contents = this.view_?.webContents;
    if (contents && !contents.isDestroyed()) {
      let destroyed!: () => void;
      const done = new Promise<void>((resolve) => {
        destroyed = resolve;
        contents.once("destroyed", destroyed);
      });
      try {
        contents.close({ waitForBeforeUnload: false });
        await bounded(done, 3000, "工作台页面尚未确认关闭。");
      } finally {
        contents.removeListener("destroyed", destroyed);
      }
      if (!contents.isDestroyed()) throw new Error("工作台页面尚未确认关闭。");
    }
    this.layer_?.dispose();
    this.cleanupError = undefined;
  }
  /** Also usable for startup rollback and an unexpected native-window close. Failure retains ownership. */
  async close(): Promise<void> {
    await this.closeContents();
    if (this.window_ && !this.window_.isDestroyed()) this.window_.destroy();
    owners.delete(this);
  }
  static async closeOwned(): Promise<void> {
    const results = await Promise.allSettled([...owners].map((owner) => owner.close()));
    const errors = results
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) => result.reason);
    if (errors.length) throw new AggregateError(errors, "自有工作台页面尚未确认关闭。");
  }
}
