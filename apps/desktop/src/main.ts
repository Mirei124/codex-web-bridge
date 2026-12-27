import { attachDockWindows, dockWindowShell } from "./dock-windows.js";
import { nativeSourceStartDirectory } from "./native-source-dialog.js";
import { RuntimeSession } from "./runtime-session.js";
import {
  PrimarySession,
  readPrimarySelection,
  savePrimarySelection,
  type PrimarySelection,
} from "./primary-session.js";
import { LocalServerManager } from "./local-server/manager.js";
import { registerLocalServerHandlers } from "./local-server/handlers.js";
import { packagedResources, validatePackagedEnvironment } from "./packaged-resources.js";
import { createWorkbenchBroker } from "@cwb/workbench-host";
import { readServerDescriptor, serverConnectionArguments } from "./server-startup.js";
import { clientNotificationTitles, workbenchName, type ClientNotification } from "@cwb/desktop-contracts";
import {
  app,
  type BaseWindow,
  type MessageBoxOptions,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  net,
  Notification,
  nativeImage,
  protocol,
  shell,
} from "electron";
import { mkdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import { BrowserPresenter } from "./browser/presenter.js";
import { BrowserInputShield } from "./browser/input-shield.js";
import { registerBrowserHandlers } from "./browser/handlers.js";
import { workbenchStartupBackground } from "./window-theme.js";
import { WorkbenchWindow } from "./workbench-window.js";
import { BrowserHostController, browserExecutable } from "./browser/host-controller.js";
import { RuntimeHost, LocalBrowserDetachError, isRemoteOnlyShutdownError } from "./runtime-host.js";
import { desktopRuntimeDirectory, applicationUrl, trustedFrame } from "./bridge-policy.js";
import { operationError, operationStatus } from "./operation-errors.js";
import { ClientSettings } from "./client-settings.js";
import { QuitController } from "./quit-controller.js";
import { enrichDesktopLaunchPath } from "./launch-path.js";

declare const __CWB_DESKTOP_DISTRIBUTION__: boolean;
declare const __CWB_DESKTOP_ASSET_INDEX_SHA256__: string;
const distribution = typeof __CWB_DESKTOP_DISTRIBUTION__ !== "undefined" && __CWB_DESKTOP_DISTRIBUTION__;

let connectionDescriptor: string | undefined;
let localBrowserBindingDescriptor: string | undefined;
try {
  if (distribution) validatePackagedEnvironment(process.env);
  ({ serverConnection: connectionDescriptor, localBrowserBinding: localBrowserBindingDescriptor } =
    serverConnectionArguments(process.argv, !!process.defaultApp));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid startup options");
  app.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
protocol.registerSchemesAsPrivileged([
  { scheme: "cwb", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.setName(workbenchName);
if (process.platform === "linux") app.setDesktopName("cwb-workbench.desktop");
const dataDirectory = process.env.CWB_DESKTOP_DATA_DIR
  ? resolve(process.env.CWB_DESKTOP_DATA_DIR)
  : join(app.getPath("appData"), "cwb_workbench");
mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
app.setPath("userData", dataDirectory);
let window: BaseWindow | undefined;
let surface: WorkbenchWindow | undefined;
let browserPresenter: BrowserPresenter | undefined;
let mayExit = false;
let host: RuntimeHost;
let quit: QuitController;
let localManager: LocalServerManager | undefined;
const showMessageBox = (options: MessageBoxOptions) => {
  browserPresenter?.invalidate();
  return window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
};
const contentSecurityPolicy =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'";

if (!app.requestSingleInstanceLock()) {
  if (connectionDescriptor) {
    console.error("当前配置已有工作台实例；不能更换其主 Server。请使用独立数据目录或先退出。");
    app.exit(2);
  } else app.quit();
} else {
  app.on("second-instance", () => {
    window?.restore();
    window?.show();
    window?.focus();
  });
  app.on("before-quit", (event) => {
    if (!mayExit) {
      event.preventDefault();
      void quit?.request();
    }
  });
  app.on("window-all-closed", () => {
    /* The application owns the service until explicit quit. */
  });
  app.on("activate", () => {
    window?.restore();
    window?.show();
  });
  void app
    .whenReady()
    .then(async () => {
      const resources = distribution
        ? packagedResources(app.getAppPath(), __CWB_DESKTOP_ASSET_INDEX_SHA256__)
        : undefined;
      const developmentIcon = join(root, "assets/brand/qitai.png");
      if (process.platform === "darwin" && !distribution) app.dock?.setIcon(developmentIcon);
      const icon =
        process.platform === "linux"
          ? resources?.icon
            ? nativeImage.createFromBuffer(resources.icon)
            : nativeImage.createFromPath(developmentIcon)
          : undefined;
      // A failed initialization still has an explicit, retryable owned cleanup path.
      quit = new QuitController({
        confirm: async () =>
          (
            await showMessageBox({
              type: "question",
              message: "退出工作台？",
              buttons: ["取消", "退出"],
              defaultId: 0,
              cancelId: 0,
            })
          ).response === 1,
        stop: async () => {
          await localManager?.sealAndDrain();
          await host?.stop();
          await browserPresenter?.close();
          await BrowserInputShield.closeOwned();
          await WorkbenchWindow.closeOwned();
        },
        exit: () => {
          mayExit = true;
          app.quit();
        },
        failed: async (error) => {
          localManager?.resumeAfterCancelledQuit();
          dialog.showErrorBox("未能确认资源已关闭", error instanceof Error ? error.message : "请重试退出。");
        },
      });
      await enrichDesktopLaunchPath();
      let closingDockWindows = false;
      protocol.handle("cwb", async (request) => {
        const url = new URL(request.url);
        if (url.hostname !== "workbench") return new Response("Not found", { status: 404 });
        let response: Response;
        if (dockWindowShell(url))
          response = new Response(
            "<!doctype html><html lang=zh><head><meta charset=utf-8></head><body></body></html>",
            {
              headers: { "Content-Type": "text/html; charset=utf-8" },
            },
          );
        else if (resources) response = resources.response(url.pathname);
        else {
          const assetRoot = join(root, "apps/web/dist");
          const pathname = url.pathname === "/index.html" ? "/desktop.html" : url.pathname;
          const path = resolve(assetRoot, "." + decodeURIComponent(pathname));
          const subpath = relative(assetRoot, path);
          if (subpath.startsWith("..") || !subpath) return new Response("Not found", { status: 404 });
          response = await net.fetch(pathToFileURL(path).href);
        }
        const headers = new Headers(response.headers);
        headers.set("Content-Security-Policy", contentSecurityPolicy);
        return new Response(response.body, { status: response.status, headers });
      });
      surface = await WorkbenchWindow.create({
        window: {
          width: 1320,
          height: 900,
          minWidth: 720,
          minHeight: 560,
          title: workbenchName,
          ...(process.platform === "linux" ? { autoHideMenuBar: true, show: false, icon } : {}),
          backgroundColor: workbenchStartupBackground,
        },
        webPreferences: {
          preload: resources?.preload ?? join(dirname(fileURLToPath(import.meta.url)), "preload.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });
      window = surface.window;
      const contents = surface.contents;
      localManager = new LocalServerManager(dataDirectory);
      const clientSettings = new ClientSettings(
        join(dataDirectory, "window-close-v1"),
        {
          version: app.getVersion(),
          electronVersion: process.versions.electron,
          platform: process.platform,
          dataDirectory,
        },
        () => shell.openPath(dataDirectory),
        process.platform === "darwin" && distribution
          ? {
              read: () => app.getLoginItemSettings().openAtLogin,
              set: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
            }
          : undefined,
      );
      contents.on("did-start-navigation", () => localManager?.revokeAllSources());
      const dockWindows = attachDockWindows(contents, window, () => mayExit || closingDockWindows, icon);
      contents.on("will-navigate", (event) => event.preventDefault());
      contents.on("will-attach-webview", (event) => event.preventDefault());
      contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      contents.session.setPermissionCheckHandler(() => false);
      window.on("close", (event) => {
        if (!mayExit) {
          event.preventDefault();
          if (clientSettings.closeBehavior === "quit") void quit.request();
          else window?.minimize();
        }
      });
      const selectionPath = join(dataDirectory, "primary-selection-v1.json");
      let selection: PrimarySelection = { kind: "owned" };
      let selectionError: string | undefined;
      try {
        selection = connectionDescriptor
          ? {
              kind: "attached",
              connection: connectionDescriptor,
              ...(localBrowserBindingDescriptor ? { browser: localBrowserBindingDescriptor } : {}),
            }
          : readPrimarySelection(selectionPath);
      } catch (error) {
        selectionError = error instanceof Error ? error.message : "无法读取主 Server 选择。";
      }
      const browserLayer = surface.layer;
      let browserHost: BrowserHostController | undefined;
      let presenterHost: RuntimeHost | undefined;
      let untransition: (() => void) | undefined;
      let bindingFlight: Promise<void> | undefined;
      const clearPresentation = async (source: RuntimeHost) => {
        if (presenterHost !== source) return;
        await browserPresenter?.close();
        untransition?.();
        untransition = undefined;
        presenterHost = undefined;
        browserPresenter = undefined;
        browserHost = undefined;
      };
      const activatePresentation = (source: RuntimeHost, selected: PrimarySelection): Promise<void> => {
        if (bindingFlight) return bindingFlight;
        if (presenterHost === source || (selected.kind === "attached" ? !selected.browser : !source.canProvideBrowser))
          return Promise.resolve();
        const start = (async () => {
          const binary = await browserExecutable(
            resources?.browserExecutable ?? process.env.CWB_AGENT_BROWSER_EXECUTABLE,
          );
          if (!binary || !browserLayer) {
            if (selected.kind === "attached" && selected.browser)
              throw Error("指定本机浏览器绑定需要可用的原生浏览器。");
            return;
          }
          if (!window || window.isDestroyed() || contents.isDestroyed())
            throw Error("工作台窗口已关闭，不能创建本机浏览器。");
          const controller = new BrowserHostController({
            executable: binary,
            parent: browserLayer.parent,
            profileScope: source.state().layoutOwner ?? source.state().instanceId,
          });
          const presenter = new BrowserPresenter({
            window,
            workbench: contents,
            layer: browserLayer,
            page: (id) => controller.page(id),
            snapshot: (id) => source.browserPage(id),
          });
          browserHost = controller;
          browserPresenter = presenter;
          presenterHost = source;
          untransition = controller.onTransition((id) => presenter.transition(id));
          try {
            await source.bindSelectedBrowser(controller, selected.kind === "attached" ? selected.browser : undefined);
          } catch (error) {
            await source.unbindSelectedBrowser();
            await clearPresentation(source);
            throw error;
          }
        })().finally(() => {
          if (bindingFlight === start) bindingFlight = undefined;
        });
        return (bindingFlight = start);
      };
      const generation = (generationHost: RuntimeHost) => ({
        host: generationHost,
        invalidatePresentation: () => {
          if (presenterHost === generationHost) browserPresenter?.invalidate();
        },
        closePresentation: () => clearPresentation(generationHost),
      });
      const runtimeSession = new RuntimeSession("owned", async () =>
        generation(
          new RuntimeHost({
            switchableBrowser: true,
            ...(resources
              ? { launch: { kind: "single-executable" as const, executable: resources.serverExecutable } }
              : {
                  nodeExecutable: process.env.CWB_NODE_EXECUTABLE ?? "",
                  serverEntry: join(root, "apps/server/dist/runtime/cli.js"),
                }),
            dataDirectory: join(dataDirectory, desktopRuntimeDirectory),
            tokenFile: join(dataDirectory, desktopRuntimeDirectory, "local-token"),
            codexExecutable: process.env.CWB_CODEX_EXECUTABLE,
            claudeExecutable: process.env.CWB_CLAUDE_EXECUTABLE,
          }),
        ),
      );
      const primary = new PrimarySession({
        owned: runtimeSession,
        selection,
        selectionError,
        createAttached: (selected) =>
          new RuntimeSession("attached", async () =>
            generation(RuntimeHost.attach(readServerDescriptor(selected.connection))),
          ),
        activatePresentation,
        deactivatePresentation: async (source) => {
          await bindingFlight?.catch(() => {});
          browserPresenter?.invalidate();
          await source.unbindSelectedBrowser();
          await clearPresentation(source);
        },
        confirmSwitch: async () => {
          const controller = browserHost;
          controller?.reserveSwitch(true);
          const occupants = controller?.switchOccupants() ?? [];
          if (!occupants.length) return true;
          const snapshot = await host.snapshot().catch(() => undefined);
          const affected = occupants.map(({ agentId, conversationId }) => {
            const agent = snapshot?.agents.find((value) => value.id === agentId);
            const conversation = snapshot?.conversations.find((value) => value.id === conversationId);
            return `${agent?.name ?? agentId} · ${conversation?.title ?? conversationId ?? "本机人工浏览"}`;
          });
          const answer = await showMessageBox({
            type: "warning",
            message: "当前浏览器仍有本机操作",
            detail: affected.join("\n"),
            buttons: ["返回", "结束本机连接后切换"],
            defaultId: 0,
            cancelId: 0,
          });
          if (answer.response !== 1) controller?.reserveSwitch(false);
          return answer.response === 1;
        },
        clearRenderer: async () => {
          localManager?.revokeAllSources();
          await contents.loadURL("about:blank");
          dockWindows.discardWindows();
        },
        render: (recovery) => contents.loadURL(applicationUrl + (recovery ? "#/local-server" : "")),
        save: (choice) => savePrimarySelection(selectionPath, choice),
      });
      host = primary.facade;
      runtimeSession.facade.on("state", (state) => {
        const selected = runtimeSession.currentHost();
        if (
          state.status === "ready" &&
          selected &&
          primary.selection.kind === "owned" &&
          primary.currentHost() === selected
        )
          void activatePresentation(selected, primary.selection).catch(() => {});
      });
      surface.onRendererLost(() => {
        browserHost?.revoke();
        localManager?.revokeAllSources();
      });
      window.on("closed", () => {
        window = undefined;
        browserHost?.revoke();
        void Promise.allSettled([
          localManager!.sealAndDrain(),
          host.stop(),
          (async () => {
            await browserPresenter?.close();
            await surface!.close();
          })(),
        ]).then((results) => {
          if (results.some((result) => result.status === "rejected"))
            console.error("工作台窗口异常关闭，自有资源停止未确认；退出时将重试。");
        });
      });
      host.on("runtime-event", (event) => {
        surface!.forward("workbench:runtime-event", event);
      });
      host.on("state", (state) => {
        if (state.browserControl !== "native") browserPresenter?.invalidate();
        surface!.forward("workbench:state-event", state);
      });
      quit = new QuitController({
        confirm: async () => {
          const attached = primary.selection.kind === "attached";
          const backgroundOwned = attached && runtimeSession.currentHost()?.ownedProcessRunning;
          const snapshot = await host.snapshot().catch(() => undefined);
          const active =
            snapshot?.executions.filter((value) => ["queued", "running", "retrying"].includes(value.status)).length ??
            0;
          const unknown = snapshot?.executions.filter((value) => value.status === "unknown").length ?? 0;
          const answer = await showMessageBox({
            type: "question",
            buttons: ["取消", "退出"],
            defaultId: 0,
            cancelId: 0,
            message: attached
              ? "断开独立 Server 并退出工作台？"
              : host.state().remoteRecoveryOnly
                ? "本机执行已停止，仍有远端待核对。继续退出？"
                : host.state().status === "failed" || unknown
                  ? "本机服务异常，仅退出工作台界面？"
                  : active
                    ? `仍有 ${active} 项执行。停止执行并退出？`
                    : "退出工作台？",
            detail:
              (dockWindows.draftCount() ? `将丢弃 ${dockWindows.draftCount()} 份未发送草稿。\n\n` : "") +
              (backgroundOwned ? "Electron 自有 Server 仍在后台运行，退出时会尝试停止它。\n\n" : "") +
              (attached
                ? primary.selection.kind === "attached" && primary.selection.browser
                  ? "先确认关闭当前本机浏览器并解绑，再断开连接；独立 Server、其他执行与计划任务会继续运行。"
                  : "仅关闭当前连接；独立 Server、执行与计划任务会继续运行。"
                : host.state().remoteRecoveryOnly
                  ? "将再次尝试确认远端停止；若仍无法确认，可继续核对或明确选择仅断开并退出。"
                  : host.state().status === "failed" || unknown
                    ? "未完成的执行状态需要在下次启动后核对；退出界面不表示这些执行已停止。"
                    : "确认停止本机及当前管理的远端后退出；主窗口关闭只最小化。"),
          });
          closingDockWindows = answer.response === 1;
          return closingDockWindows;
        },
        stop: async () => {
          await localManager!.sealAndDrain();
          await host.stop();
          await browserPresenter?.close();
          await surface!.closeContents();
        },
        exit: () => {
          mayExit = true;
          app.quit();
        },
        recover: async (error) => {
          if (primary.selection.kind === "attached" && error instanceof LocalBrowserDetachError && error.localClosed) {
            window?.restore();
            await showMessageBox({
              type: "warning",
              message: "本机浏览器已关闭，Server 解绑结果待核对",
              detail:
                "将断开并退出工作台；这不表示独立 Server 已确认解绑或网页操作已成功。独立 Server、其他执行与计划任务仍可能继续运行，请在下次连接后核对原浏览器状态和待确认操作。",
              buttons: ["知道了，退出"],
              defaultId: 0,
              cancelId: 0,
            });
            await host.disconnectWithUnconfirmedBrowserDetach();
            await primary.stop();
            await browserPresenter?.close();
            await surface!.closeContents();
            return "exit";
          }
          if (!isRemoteOnlyShutdownError(error)) return "unhandled";
          window?.restore();
          const choice = await showMessageBox({
            type: "warning",
            message: "远端服务停止尚未确认",
            detail:
              "本机执行已确认停止。仅断开并退出会留下远端待核对记录；远端任务可能继续运行，下次连接后需要检查执行与自动计划状态。",
            buttons: ["继续核对", "仅断开并退出"],
            defaultId: 0,
            cancelId: 0,
          });
          if (choice.response !== 1) {
            localManager!.resumeAfterCancelledQuit();
            return "stay";
          }
          await host.detachRemotesAndStop();
          await browserPresenter?.close();
          await surface!.closeContents();
          return "exit";
        },
        failed: async (error) => {
          closingDockWindows = false;
          localManager!.resumeAfterCancelledQuit();
          window?.restore();
          await showMessageBox({
            type: "error",
            message: "未能确认服务已停止",
            detail: error instanceof Error ? error.message : "请检查执行状态后重试。",
            buttons: ["保持打开"],
          });
        },
      });
      const handle = (channel: string, action: (value: unknown, frame: string) => unknown) =>
        ipcMain.handle(channel, async (event, value) => {
          if (!window || !trustedFrame(event.senderFrame, contents.id, event.sender.id))
            throw new Error("Untrusted desktop sender");
          try {
            return {
              ok: true,
              value: await action(value, `${event.senderFrame!.processId}:${event.senderFrame!.routingId}`),
            };
          } catch (error) {
            return {
              ok: false,
              message: error instanceof Error ? error.message : "操作失败，请重试",
              statusCode: operationStatus(error),
            };
          }
        });
      const notifications = new Map<string, Notification>();
      const clearNotifications = () => {
        for (const notice of notifications.values()) notice.close();
        notifications.clear();
      };
      surface.onRendererLost(clearNotifications);
      window.once("closed", clearNotifications);
      handle("workbench:copy-text", (value) => {
        if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 4_000_000)
          throw operationError("待复制文本无效或过长。", 400);
        clipboard.writeText(value);
      });
      handle("workbench:client-notification", (value) => {
        const input = value as Partial<ClientNotification> | null;
        if (
          !input ||
          typeof input.id !== "string" ||
          !/^[0-9a-f-]{36}$/.test(input.id) ||
          !input.kind ||
          !Object.hasOwn(clientNotificationTitles, input.kind) ||
          typeof input.sourceLabel !== "string" ||
          input.sourceLabel.length > 160
        )
          throw new Error("无效的客户端通知。");
        const { id } = input;
        if (!Notification.isSupported() || notifications.has(id)) return;
        if (notifications.size >= 100) {
          const oldest = notifications.keys().next().value!;
          notifications.get(oldest)?.close();
          notifications.delete(oldest);
        }
        const notice = new Notification({
          title: clientNotificationTitles[input.kind],
          body: input.sourceLabel,
        });
        notifications.set(id, notice);
        notice.once("click", () => {
          if (!window || window.isDestroyed() || contents.isDestroyed()) return;
          if (window.isMinimized()) window.restore();
          window.show();
          window.focus();
          contents.send("workbench:client-notification-click", id);
          notifications.delete(id);
        });
        notice.once("close", () => notifications.delete(id));
        notice.once("failed", () => notifications.delete(id));
        notice.show();
      });
      const broker = createWorkbenchBroker({
        host,
        quit: () => quit.request(),
        openPreviewAddress: (address) => shell.openExternal(address),
        openSkillFolder: async (path) => {
          if (await shell.openPath(path)) throw Error("无法打开 Skill 来源目录。");
        },
        choose: async (purpose) => {
          browserPresenter?.invalidate();
          const directory = purpose === "server-package" || purpose === "cwd" || purpose === "skill";
          const defaultPath = nativeSourceStartDirectory(purpose, app.getPath("home"));
          const result = await dialog.showOpenDialog(window!, {
            ...(defaultPath ? { defaultPath } : {}),
            title:
              purpose === "server-package"
                ? "选择主 Server 正式包目录"
                : purpose === "cwd"
                  ? "选择工作目录"
                  : purpose === "skill"
                    ? "选择 Skill 原目录"
                    : purpose === "ssh-identity"
                      ? "选择 SSH 本机身份文件"
                      : purpose === "codex-mcp"
                        ? "选择 Codex MCP 配置文件"
                        : purpose === "claude-mcp"
                          ? "选择 Claude MCP JSON 文件（通常为 ~/.claude.json）"
                          : purpose === "codex-config"
                            ? "选择原生 Codex config.toml"
                            : purpose === "claude-config"
                              ? "选择原生 Claude settings.json"
                              : "选择原生 Codex auth.json",
            properties: directory
              ? ["openDirectory"]
              : purpose === "ssh-identity" || defaultPath !== undefined
                ? ["openFile", "showHiddenFiles"]
                : ["openFile"],
            ...(!directory && purpose !== "ssh-identity"
              ? {
                  filters: [
                    {
                      name: purpose === "codex-config" || purpose === "codex-mcp" ? "TOML 配置" : "JSON 配置",
                      extensions: [purpose === "codex-config" || purpose === "codex-mcp" ? "toml" : "json"],
                    },
                  ],
                }
              : {}),
          });
          return result.canceled ? undefined : result.filePaths[0];
        },
      });
      for (const [channel, action] of broker.actions) handle(channel, action);
      handle("workbench:desktop-client-settings", (value) => {
        if (value !== undefined) throw operationError("读取客户端设置无需参数。", 400);
        return clientSettings.read();
      });
      handle("workbench:change-desktop-client-settings", async (value) => {
        if (value && typeof value === "object" && "kind" in value && value.kind === "open-project-site") {
          await shell.openExternal("https://github.com/Mirei124/codex-web-bridge");
          return clientSettings.read();
        }
        return clientSettings.update(value);
      });
      handle("workbench:local-owned-server-state", (value) => {
        if (value !== undefined) throw Object.assign(Error("本机状态不接受参数。"), { statusCode: 400 });
        return runtimeSession.ownedState();
      });
      handle("workbench:local-owned-server-command", (value) => runtimeSession.ownedCommand(value));
      handle("workbench:local-owned-server-receipt", (value) => runtimeSession.ownedReceipt(value));
      handle("workbench:select-primary-server", async (value) => {
        if (value !== "owned" && value !== "attach" && value !== "attach-local" && value !== "retry")
          throw operationError("主 Server 操作无效。", 400);
        let choice: PrimarySelection;
        if (value === "owned") choice = { kind: "owned" };
        else if (value === "retry") choice = primary.selection;
        else {
          if (!window || window.isDestroyed()) return;
          browserPresenter?.invalidate();
          const select = async (title: string) => {
            const result = await dialog.showOpenDialog(window!, {
              title,
              properties: ["openFile"],
              filters: [{ name: "JSON", extensions: ["json"] }],
            });
            return result.canceled ? undefined : result.filePaths[0];
          };
          const connection = await select("选择独立主 Server 连接描述文件");
          if (!connection) return;
          if (value === "attach-local") {
            const browser = await select("选择同机 Server 的可信浏览器绑定描述文件");
            if (!browser) return;
            choice = { kind: "attached", connection, browser };
          } else choice = { kind: "attached", connection };
        }
        const previous = browserHost;
        try {
          await primary.switch(choice, value === "retry");
        } finally {
          previous?.reserveSwitch(false);
        }
      });
      registerLocalServerHandlers(handle, localManager, async () => {
        browserPresenter?.invalidate();
        const result = await dialog.showOpenDialog(window!, {
          title: "选择此 Electron 执行设备上的正式 Server 安装包目录",
          properties: ["openDirectory"],
        });
        return result.canceled ? undefined : result.filePaths[0];
      });
      registerBrowserHandlers(handle, host, () => browserPresenter);
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: "工作台",
            submenu: [
              {
                label: "快速导航",
                accelerator: "CmdOrCtrl+K",
                click: () => {
                  if (!contents.isDestroyed()) contents.send("workbench:quick-navigation");
                },
              },
              {
                label: "退出工作台",
                accelerator: "CmdOrCtrl+Q",
                click: () => {
                  void quit.request();
                },
              },
            ],
          },
          { role: "editMenu", label: "编辑" },
        ]),
      );
      if (process.platform === "linux") {
        window.setMenuBarVisibility(false);
        window.show();
      }
      browserLayer.syncViewport();
      await contents.loadURL(applicationUrl);
      if (connectionDescriptor && !selectionError) await savePrimarySelection(selectionPath, selection);
      await host.start().catch(async () => {
        // Navigate from a fresh document so Electron does not reject the hash-only recovery load.
        await contents.loadURL("about:blank");
        await contents.loadURL(applicationUrl + "#/local-server");
      });
    })
    .catch(async (error) => {
      dialog.showErrorBox("无法启动工作台", error instanceof Error ? error.message : "桌面初始化失败");
      const cleanup = await Promise.allSettled([
        (async () => {
          await localManager?.sealAndDrain();
          await host?.stop();
          await browserPresenter?.close();
          await BrowserInputShield.closeOwned();
          await WorkbenchWindow.closeOwned();
        })(),
      ]);
      if (cleanup.some((result) => result.status === "rejected")) {
        dialog.showErrorBox("初始化清理未完成", "自有服务或页面尚未确认关闭，请通过退出操作重试。");
        return;
      }
      mayExit = true;
      app.quit();
    });
}
