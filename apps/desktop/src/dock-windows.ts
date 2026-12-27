import { workbenchName } from "@cwb/desktop-contracts";
import { dialog, ipcMain, type BaseWindow, type NativeImage, type BrowserWindow, type WebContents } from "electron";
import { workbenchStartupBackground } from "./window-theme.js";
import { trustedFrame } from "./bridge-policy.js";

const shellUrl = "cwb://workbench/dock-window.html";
const layoutId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const shellLayout = (url: URL) => {
  const id = url.searchParams.get("id");
  return id && layoutId.test(id) && url.href === `${shellUrl}?id=${id}` ? id : undefined;
};
export const dockWindowShell = (url: URL) => !!shellLayout(url);

export function attachDockWindows(
  contents: WebContents,
  mainWindow: BaseWindow,
  disposing: () => boolean,
  icon?: NativeImage,
) {
  const openWindows = new Map<string, BrowserWindow>();
  ipcMain.on("workbench:dock-window-focus", (event, id: unknown) => {
    if (!trustedFrame(event.senderFrame, contents.id, event.sender.id)) return;
    const target = id === null ? mainWindow : typeof id === "string" ? openWindows.get(id) : undefined;
    if (!target || target.isDestroyed()) return;
    if (target.isMinimized()) target.restore();
    target.focus();
  });
  ipcMain.on("workbench:dock-window-close", (event, id: unknown) => {
    if (!trustedFrame(event.senderFrame, contents.id, event.sender.id) || typeof id !== "string") return;
    const target = openWindows.get(id);
    if (target && !target.isDestroyed()) target.close();
  });
  const counts = new Map<string, { windows: Record<string, number>; total: number }>();
  const count = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 10000;
  const key = (value: string) => /^[#A-Za-z0-9_-]{1,100}$/.test(value);
  ipcMain.on("workbench:dock-window-counts", (event, input: unknown) => {
    if (!trustedFrame(event.senderFrame, contents.id, event.sender.id) || !input || typeof input !== "object") return;
    const { source, total, windows } = input as { source: string; total: unknown; windows: unknown };
    if (
      typeof source !== "string" ||
      source.length > 400 ||
      !count(total) ||
      !windows ||
      typeof windows !== "object" ||
      Array.isArray(windows)
    )
      return;
    const entries = Object.entries(windows);
    if (entries.length > 64 || !entries.every(([id, value]) => key(id) && count(value))) return;
    counts.set(source, { total, windows: Object.fromEntries(entries) });
  });
  contents.setWindowOpenHandler(({ url, frameName }) => {
    if (shellLayout(new URL(url)) !== frameName) return { action: "deny" };
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        title: workbenchName,
        minWidth: 400,
        minHeight: 320,
        autoHideMenuBar: true,
        ...(icon ? { icon } : {}),
        backgroundColor: workbenchStartupBackground,
        webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false },
      },
    };
  });
  contents.on("did-create-window", (window, { frameName }) => {
    openWindows.set(frameName, window);
    window.once("closed", () => openWindows.delete(frameName));
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    let loadingShell = true;
    window.webContents.once("did-finish-load", () => (loadingShell = false));
    window.webContents.on("will-navigate", (event) => {
      if (!loadingShell || shellLayout(new URL(event.url)) !== frameName) event.preventDefault();
    });
    window.webContents.on("will-attach-webview", (event) => event.preventDefault());
    window.on("close", (event) => {
      if (disposing()) return;
      const drafts = [...counts.values()].reduce((total, value) => total + (value.windows[frameName] ?? 0), 0);
      if (!drafts) return;
      const close = dialog.showMessageBoxSync(window, {
        type: "question",
        buttons: ["取消", "丢弃并关闭"],
        defaultId: 0,
        cancelId: 0,
        message: `关闭此窗口将丢弃 ${drafts} 份未发送草稿。已提交任务继续运行。`,
      });
      if (close !== 1) event.preventDefault();
    });
  });
  return {
    draftCount: () => [...counts.values()].reduce((total, value) => total + value.total, 0),
    discardWindows() {
      for (const target of openWindows.values()) if (!target.isDestroyed()) target.destroy();
      openWindows.clear();
      counts.clear();
    },
  };
}
