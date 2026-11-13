import {
  groupId,
  createGroupInput,
  groupMessageInput,
  groupPauseInput,
  groupContinueInput,
  groupRoutingInput,
  remoteGroupMemberInput,
  groupMemberInput,
} from "./group-policy.js";
import type { RemoteDirectorySelection } from "@cwb/runtime-core";
import { registerRemoteHandlers } from "./remote-handlers.js";
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol } from "electron";
import { mkdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import { BrowserViewLayer } from "./browser/view-layer.js";
import { BrowserHostController, browserExecutable } from "./browser/host-controller.js";
import { RuntimeHost, isRemoteOnlyShutdownError } from "./runtime-host.js";
import {
  agentInput,
  desktopRuntimeDirectory,
  engineConfigurationId,
  engineConfigurationInput,
  engineFileKind,
  claudeImportInput,
  engineConfigurationTarget,
  nativeImportInput,
  chatgptAuthImportInput,
  chatgptAuthConfirmationInput,
  nativeImportPreviewId,
  agentEngineConfigurationInput,
  cronPlanInput,
  cronPendingInput,
  cronEnabledInput,
  cronRunInput,
  knowledgeDocumentId,
  knowledgeListInput,
  knowledgeWriteInput,
  agentDocumentInput,
  applicationUrl,
  conversationInput,
  directoryInput,
  executionId,
  messageInput,
  responseInput,
  steeringInput,
  trustedFrame,
} from "./bridge-policy.js";
import { operationStatus } from "./operation-errors.js";
import { QuitController } from "./quit-controller.js";
import { mcpResourceInput, skillResourceInput, resourceSelectionInput } from "./resource-policy.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
protocol.registerSchemesAsPrivileged([
  { scheme: "cwb", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.setName("CWB Workbench");
if (process.env.CWB_DESKTOP_DATA_DIR) {
  const path = resolve(process.env.CWB_DESKTOP_DATA_DIR);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  app.setPath("userData", path);
}
let window: BrowserWindow | undefined;
let mayExit = false;
let host: RuntimeHost;
let quit: QuitController;
const groupRemoteSelections = new Map<string, RemoteDirectorySelection>();
const selectedDirectories = new Set<string>();
const selectedSkillDirectories = new Set<string>();
const selectedNativeConfigs = new Set<string>(),
  selectedNativeAuthFiles = new Set<string>(),
  authorizedImportPreviews = new Set<string>(),
  authorizedChatgptPreviews = new Map<string, string>();
const contentSecurityPolicy =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'";

if (!app.requestSingleInstanceLock()) app.quit();
else {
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
      protocol.handle("cwb", async (request) => {
        const url = new URL(request.url);
        if (url.hostname !== "workbench") return new Response("Not found", { status: 404 });
        const assetRoot = join(root, "apps/web/dist");
        const pathname = url.pathname === "/index.html" ? "/desktop.html" : url.pathname;
        const path = resolve(assetRoot, "." + decodeURIComponent(pathname));
        const subpath = relative(assetRoot, path);
        if (subpath.startsWith("..") || !subpath) return new Response("Not found", { status: 404 });
        const response = await net.fetch(pathToFileURL(path).href);
        const headers = new Headers(response.headers);
        headers.set("Content-Security-Policy", contentSecurityPolicy);
        return new Response(response.body, { status: response.status, headers });
      });
      window = new BrowserWindow({
        width: 1320,
        height: 900,
        minWidth: 720,
        minHeight: 560,
        title: "CWB Workbench",
        backgroundColor: "#f7f7f8",
        webPreferences: {
          preload: join(dirname(fileURLToPath(import.meta.url)), "preload.cjs"),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (event) => event.preventDefault());
      window.webContents.on("will-attach-webview", (event) => event.preventDefault());
      window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      window.webContents.session.setPermissionCheckHandler(() => false);
      window.on("close", (event) => {
        if (!mayExit) {
          event.preventDefault();
          window?.minimize();
        }
      });
      const browserBinary = await browserExecutable(process.env.CWB_AGENT_BROWSER_EXECUTABLE);
      const browserLayer = browserBinary ? await BrowserViewLayer.create(window) : undefined;
      const browserHost =
        browserBinary && browserLayer
          ? new BrowserHostController({ executable: browserBinary, parent: browserLayer.parent })
          : undefined;
      // Losing the trusted workbench removes the user's takeover surface; never leave old automation live.
      window.webContents.on("render-process-gone", () => browserHost?.revoke());
      window.webContents.on("destroyed", () => browserHost?.revoke());
      host = new RuntimeHost({
        browserHost,
        nodeExecutable: process.env.CWB_NODE_EXECUTABLE ?? "",
        serverEntry: join(root, "apps/server/dist/runtime/cli.js"),
        dataDirectory: join(app.getPath("userData"), desktopRuntimeDirectory),
        tokenFile: join(app.getPath("userData"), desktopRuntimeDirectory, "local-token"),
        codexExecutable: process.env.CWB_CODEX_EXECUTABLE,
        claudeExecutable: process.env.CWB_CLAUDE_EXECUTABLE,
      });
      host.on("runtime-event", (event) => {
        if (!window?.isDestroyed()) window?.webContents.send("workbench:runtime-event", event);
      });
      host.on("state", (state) => {
        if (!window?.isDestroyed()) window?.webContents.send("workbench:state-event", state);
      });
      quit = new QuitController({
        confirm: async () => {
          const snapshot = await host.snapshot().catch(() => undefined);
          const active =
            snapshot?.executions.filter((value) => ["queued", "running", "retrying"].includes(value.status)).length ??
            0;
          const unknown = snapshot?.executions.filter((value) => value.status === "unknown").length ?? 0;
          const answer = await dialog.showMessageBox(window!, {
            type: "question",
            buttons: ["取消", "退出"],
            defaultId: 0,
            cancelId: 0,
            message: host.state().remoteRecoveryOnly
              ? "本机执行已停止，仍有远端待核对。继续退出？"
              : host.state().status === "failed" || unknown
                ? "本机服务异常，仅退出工作台界面？"
                : active
                  ? `仍有 ${active} 项执行。停止执行并退出？`
                  : "退出工作台？",
            detail: host.state().remoteRecoveryOnly
              ? "将再次尝试确认远端停止；若仍无法确认，可继续核对或明确选择仅断开并退出。"
              : host.state().status === "failed" || unknown
                ? "未完成的执行状态需要在下次启动后核对；退出界面不表示这些执行已停止。"
                : "确认停止本机及当前管理的远端后退出；窗口关闭只最小化。",
          });
          return answer.response === 1;
        },
        stop: () => host.stop(),
        exit: () => {
          mayExit = true;
          app.quit();
        },
        recover: async (error) => {
          if (!isRemoteOnlyShutdownError(error)) return "unhandled";
          window?.restore();
          const choice = await dialog.showMessageBox(window!, {
            type: "warning",
            message: "远端服务停止尚未确认",
            detail:
              "本机执行已确认停止。仅断开并退出会留下远端待核对记录；远端任务可能继续运行，下次连接后需要检查执行与自动计划状态。",
            buttons: ["继续核对", "仅断开并退出"],
            defaultId: 0,
            cancelId: 0,
          });
          if (choice.response !== 1) return "stay";
          await host.detachRemotesAndStop();
          return "exit";
        },
        failed: async (error) => {
          window?.restore();
          await dialog.showMessageBox(window!, {
            type: "error",
            message: "未能确认服务已停止",
            detail: error instanceof Error ? error.message : "请检查执行状态后重试。",
            buttons: ["保持打开"],
          });
        },
      });
      const selectedClaudeConfigs = new Set<string>(),
        authorizedClaudePreviews = new Set<string>();
      const handle = (channel: string, action: (value: unknown) => unknown) =>
        ipcMain.handle(channel, async (event, value) => {
          if (!window || !trustedFrame(event.senderFrame, window.webContents.id, event.sender.id))
            throw new Error("Untrusted desktop sender");
          try {
            return { ok: true, value: await action(value) };
          } catch (error) {
            return {
              ok: false,
              message: error instanceof Error ? error.message : "操作失败，请重试",
              statusCode: operationStatus(error),
            };
          }
        });
      registerRemoteHandlers(
        handle,
        host,
        async () => {
          const result = await dialog.showOpenDialog(window!, {
            title: "选择 SSH 本机身份文件",
            properties: ["openFile", "showHiddenFiles"],
          });
          return result.canceled ? undefined : result.filePaths[0];
        },
        (selection) => {
          for (const [id, value] of groupRemoteSelections)
            if (Date.parse(value.expiresAt) <= Date.now()) groupRemoteSelections.delete(id);
          if (groupRemoteSelections.size >= 200)
            groupRemoteSelections.delete(groupRemoteSelections.keys().next().value!);
          groupRemoteSelections.set(selection.selectionId, selection);
        },
      );
      handle("workbench:state", () => host.state());
      handle("workbench:snapshot", () => host.snapshot());
      handle("workbench:choose-skill-directory", async () => {
        const result = await dialog.showOpenDialog(window!, {
          title: "选择 Skill 原目录",
          properties: ["openDirectory"],
        });
        const path = result.filePaths[0];
        if (result.canceled || !path) return undefined;
        selectedSkillDirectories.add(path);
        return path;
      });
      handle("workbench:skill-resources", () => host.skillResources());
      handle("workbench:skill-source", (value) => host.skillSource(engineConfigurationId(value)));
      handle("workbench:create-skill-resource", (value) =>
        host.createSkillResource(skillResourceInput(value, selectedSkillDirectories)),
      );
      handle("workbench:update-skill-resource", (value) =>
        host.updateSkillResource(skillResourceInput(value, selectedSkillDirectories, true)),
      );
      handle("workbench:delete-skill-resource", (value) => host.deleteSkillResource(engineConfigurationId(value)));
      handle("workbench:mcp-resources", () => host.mcpResources());
      handle("workbench:create-mcp-resource", (value) => host.createMcpResource(mcpResourceInput(value)));
      handle("workbench:update-mcp-resource", (value) => host.updateMcpResource(mcpResourceInput(value, true)));
      handle("workbench:delete-mcp-resource", (value) => host.deleteMcpResource(engineConfigurationId(value)));
      handle("workbench:agent-resources", (value) => host.agentResources(executionId(value)));
      handle("workbench:select-agent-resources", (value) => host.selectAgentResources(resourceSelectionInput(value)));
      handle("workbench:choose-native-engine-file", async (value) => {
        const kind = engineFileKind(value);
        const result = await dialog.showOpenDialog(window!, {
          title:
            kind === "claude-config"
              ? "选择原生 Claude settings.json"
              : kind === "config"
                ? "选择原生 Codex config.toml"
                : "选择原生 Codex auth.json",
          properties: ["openFile"],
          filters: [
            {
              name: kind === "claude-config" ? "JSON 配置" : kind === "config" ? "TOML 配置" : "JSON 认证",
              extensions: [kind === "config" ? "toml" : "json"],
            },
          ],
        });
        const path = result.filePaths[0];
        if (result.canceled || !path) return undefined;
        (kind === "claude-config"
          ? selectedClaudeConfigs
          : kind === "config"
            ? selectedNativeConfigs
            : selectedNativeAuthFiles
        ).add(path);
        return path;
      });
      handle("workbench:groups", () => host.groups());
      handle("workbench:group-snapshot", (value) => host.groupSnapshot(groupId(value)));
      handle("workbench:create-group", (value) => host.createGroup(createGroupInput(value, selectedDirectories)));
      handle("workbench:post-group-message", (value) => host.postGroupMessage(groupMessageInput(value)));
      handle("workbench:set-group-paused", (value) => host.setGroupPaused(groupPauseInput(value)));
      handle("workbench:continue-group", (value) => host.continueGroup(groupContinueInput(value)));
      handle("workbench:configure-group-routing", (value) => host.configureGroupRouting(groupRoutingInput(value)));
      handle("workbench:add-remote-group-member", (value) =>
        host.addRemoteGroupMember(remoteGroupMemberInput(value, groupRemoteSelections)),
      );
      handle("workbench:reconcile-remote-group-member", (value) =>
        host.reconcileRemoteGroupMember(groupMemberInput(value)),
      );
      handle("workbench:engine-configurations", () => host.engineConfigurations());
      handle("workbench:preview-claude-import", async (value) => {
        const preview = await host.previewClaudeImport(claudeImportInput(value, selectedClaudeConfigs));
        authorizedClaudePreviews.add(engineConfigurationId(preview.id));
        return preview;
      });
      handle("workbench:confirm-claude-import", (value) =>
        host.confirmClaudeImport(nativeImportPreviewId(value, authorizedClaudePreviews)),
      );
      handle("workbench:preview-codex-import", async (value) => {
        const preview = await host.previewCodexImport(
          nativeImportInput(value, selectedNativeConfigs, selectedNativeAuthFiles),
        );
        authorizedImportPreviews.add(engineConfigurationId(preview.id));
        return preview;
      });
      handle("workbench:confirm-codex-import", (value) =>
        host.confirmCodexImport(nativeImportPreviewId(value, authorizedImportPreviews)),
      );
      handle("workbench:preview-chatgpt-auth-import", async (value) => {
        const input = chatgptAuthImportInput(value, selectedNativeAuthFiles),
          preview = await host.previewChatgptAuthImport(input);
        authorizedChatgptPreviews.set(engineConfigurationId(preview.id), input.id);
        return preview;
      });
      handle("workbench:confirm-chatgpt-auth-import", (value) =>
        host.confirmChatgptAuthImport(chatgptAuthConfirmationInput(value, authorizedChatgptPreviews)),
      );
      handle("workbench:create-engine-configuration", (value) =>
        host.createEngineConfiguration(engineConfigurationInput(value)),
      );
      handle("workbench:update-engine-configuration", (value) =>
        host.updateEngineConfiguration(engineConfigurationInput(value, true)),
      );
      handle("workbench:delete-engine-configuration", (value) =>
        host.deleteEngineConfiguration(engineConfigurationTarget(value)),
      );
      handle("workbench:agent-engine-configuration", (value) => host.agentEngineConfiguration(executionId(value)));
      handle("workbench:select-agent-engine-configuration", (value) =>
        host.selectAgentEngineConfiguration(agentEngineConfigurationInput(value)),
      );
      handle("workbench:cron-snapshot", () => host.cronSnapshot());
      handle("workbench:create-cron-plan", (value) => {
        const input = cronPlanInput(value, false);
        if (!("conversationId" in input)) throw new Error("Invalid cron create request");
        return host.createCronPlan(input);
      });
      handle("workbench:edit-cron-plan", (value) => {
        const input = cronPlanInput(value, true);
        if (!("expectedRevision" in input)) throw new Error("Invalid cron edit request");
        return host.editCronPlan(input);
      });
      handle("workbench:enable-cron-plan", (value) => host.enableCronPlan(cronEnabledInput(value)));
      handle("workbench:run-cron-plan", (value) => host.runCronPlan(cronRunInput(value)));
      handle("workbench:cancel-cron-pending", (value) => host.cancelCronPending(cronPendingInput(value)));
      handle("workbench:delete-cron-plan", (value) => host.deleteCronPlan(executionId(value)));
      handle("workbench:knowledge-list", (value) => host.knowledgeList(knowledgeListInput(value)));
      handle("workbench:knowledge-document", (value) => host.knowledgeDocument(knowledgeDocumentId(value)));
      handle("workbench:create-knowledge-document", (value) =>
        host.createKnowledgeDocument(knowledgeWriteInput(value, false)),
      );
      handle("workbench:save-knowledge-document", (value) => {
        const input = knowledgeWriteInput(value, true);
        return host.saveKnowledgeDocument({ ...input, expectedHash: input.expectedHash! });
      });
      handle("workbench:agent-documents", (value) => host.agentDocuments(executionId(value)));
      handle("workbench:save-agent-document", (value) => host.saveAgentDocument(agentDocumentInput(value)));
      handle("workbench:create-agent", (value) => host.createAgent(agentInput(value)));
      handle("workbench:create-conversation", (value) =>
        host.createConversation(conversationInput(value, selectedDirectories)),
      );
      handle("workbench:change-directory", (value) => host.changeDirectory(directoryInput(value, selectedDirectories)));
      handle("workbench:send-message", (value) => host.sendMessage(messageInput(value)));
      handle("workbench:steer-message", (value) => host.steerMessage(steeringInput(value)));
      handle("workbench:cancel-execution", (value) => host.cancelExecution(executionId(value)));
      handle("workbench:reconcile-execution", (value) => host.reconcileExecution(executionId(value)));
      handle("workbench:respond", (value) => host.respond(responseInput(value)));
      handle("workbench:quit", () => quit.request());
      handle("workbench:choose-directory", async () => {
        const result = await dialog.showOpenDialog(window!, { title: "选择工作目录", properties: ["openDirectory"] });
        if (result.canceled || !result.filePaths[0]) return undefined;
        selectedDirectories.add(result.filePaths[0]);
        return result.filePaths[0];
      });
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: "工作台",
            submenu: [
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
      await window.loadURL(applicationUrl);
      await host.start().catch(() => {}); // Status is visible; keep the window available after startup failure.
    })
    .catch((error) => {
      dialog.showErrorBox("无法启动工作台", error instanceof Error ? error.message : "桌面初始化失败");
      mayExit = true;
      app.quit();
    });
}
