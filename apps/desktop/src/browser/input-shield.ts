import type { WebContents, WebContentsView } from "electron";
import { bounded } from "./scoped-cdp.js";
const owned = new Set<BrowserInputShield>();
/** Static, unprivileged native input sink. No preload, navigation, or renderer IPC. */
export class BrowserInputShield {
  private view_?: WebContentsView;
  private contents?: WebContents;
  private closing?: Promise<void>;
  private expectedClose = false;
  private failed = false;
  private assertOpen(): void {
    if (this.expectedClose || this.failed) throw Error("浏览器输入遮挡已关闭。");
  }
  private constructor(private readonly lost: () => void) {}
  get view(): WebContentsView {
    if (this.failed || this.expectedClose || !this.view_ || !this.contents || this.contents.isDestroyed())
      throw Error("浏览器输入遮挡不可用。");
    return this.view_;
  }
  static async create(lost: () => void): Promise<BrowserInputShield> {
    const owner = new BrowserInputShield(lost);
    owned.add(owner);
    try {
      const { WebContentsView } = await import("electron");
      owner.assertOpen();
      owner.view_ = new WebContentsView({
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          webviewTag: false,
        },
      });
      const contents = (owner.contents = owner.view_.webContents);
      contents.on("destroyed", () => {
        if (!owner.expectedClose) {
          owner.failed = true;
          lost();
        }
      });
      contents.on("render-process-gone", () => {
        if (!owner.expectedClose) {
          owner.failed = true;
          lost();
        }
      });
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (event) => event.preventDefault());
      contents.on("will-attach-webview", (event) => event.preventDefault());
      contents.session.setPermissionRequestHandler((_c, _p, callback) => callback(false));
      contents.session.setPermissionCheckHandler(() => false);
      owner.view_.setBackgroundColor("#00000000");
      await bounded(
        contents.loadURL(
          "data:text/html," +
            encodeURIComponent(
              "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';style-src 'unsafe-inline'\"><style>html,body{margin:0;width:100%;height:100%;background:transparent}</style>",
            ),
        ),
        5000,
        "浏览器输入遮挡加载超时。",
      );
      owner.assertOpen();
      return owner;
    } catch (error) {
      await owner.close().catch(() => undefined);
      throw error;
    }
  }
  close(): Promise<void> {
    this.expectedClose = true;
    return (this.closing ??= this.performClose().finally(() => {
      this.closing = undefined;
    }));
  }
  private async performClose(): Promise<void> {
    this.expectedClose = true;
    const contents = this.contents;
    if (contents && !contents.isDestroyed()) {
      let destroyed!: () => void;
      const done = new Promise<void>((resolve) => {
        destroyed = resolve;
        contents.once("destroyed", destroyed);
      });
      try {
        contents.close({ waitForBeforeUnload: false });
        await bounded(done, 3000, "浏览器输入遮挡尚未关闭。");
      } finally {
        contents.removeListener("destroyed", destroyed);
      }
      if (!contents.isDestroyed()) throw Error("浏览器输入遮挡尚未关闭。");
    }
    owned.delete(this);
  }
  static async closeOwned(): Promise<void> {
    const results = await Promise.allSettled([...owned].map((owner) => owner.close()));
    const errors = results.filter((v): v is PromiseRejectedResult => v.status === "rejected").map((v) => v.reason);
    if (errors.length) throw new AggregateError(errors, "浏览器输入遮挡清理未确认。");
  }
}
