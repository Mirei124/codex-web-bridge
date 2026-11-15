import { ServerConnection, type ConnectionState } from "@cwb/server-connection";
import { spawn, type ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { operationError } from "./operation-errors.js";
import { BrowserIpcParent } from "./browser/ipc-parent.js";
import type { DesktopBrowserHostPort } from "./browser/host-controller.js";
import { EventEmitter } from "node:events";
import type { Agent, Conversation, RuntimeEventEnvelope, StoredExecution } from "@cwb/runtime-core";
import type { DesktopBridge, DesktopState, NativeResponse, RuntimeSnapshot } from "@cwb/desktop-contracts";

/** Created only from the owned server's typed IPC stop acknowledgement. */
export class RuntimeStopError extends Error {
  constructor(
    message: string,
    readonly remoteOnly = false,
  ) {
    super(message);
  }
}
export const isRemoteOnlyShutdownError = (error: unknown): error is RuntimeStopError =>
  error instanceof RuntimeStopError && error.remoteOnly;
export interface RuntimeHostOptions {
  ownership?: "owned";
  nodeExecutable: string;
  serverEntry: string;
  dataDirectory: string;
  tokenFile: string;
  codexExecutable?: string;
  claudeExecutable?: string;
  startupTimeoutMs?: number;
  stopTimeoutMs?: number;
  browserHost?: DesktopBrowserHostPort;
}
export interface AttachedRuntimeHostOptions {
  ownership: "attached";
  origin: string;
  token: string;
  browserHost?: never;
  stopTimeoutMs?: never;
}
/** Owns an independent system-Node service. No native SQLite module is loaded by Electron. */
export class RuntimeHost extends EventEmitter {
  private child?: ChildProcess;
  private browserIpc?: BrowserIpcParent;
  private browserCleanup?: Promise<void>;
  private browserCleanupFailed = false;
  private connection?: ServerConnection;
  private starting = false;
  private detached = false;
  private lifecycleFailure = false;
  private stopping?: Promise<void>;
  private status: DesktopState = { status: "starting" };
  private readonly options:
    RuntimeHostOptions | Pick<AttachedRuntimeHostOptions, "ownership" | "browserHost" | "stopTimeoutMs">;
  private attachedCredentials?: { origin: string; token: string };
  constructor(options: RuntimeHostOptions | AttachedRuntimeHostOptions) {
    super();
    if (options.ownership === "attached") {
      this.options = { ownership: "attached" };
      this.attachedCredentials = { origin: options.origin, token: options.token };
    } else this.options = options;
  }
  private closeConnection() {
    this.connection?.close();
  }
  static attach(options: { origin: string; token: string }): RuntimeHost {
    return new RuntimeHost({ ...options, ownership: "attached" });
  }
  state(): DesktopState {
    return {
      ...this.status,
      ownership: this.options.ownership === "attached" ? "attached" : "owned",
      ...(this.connection?.identity ? { instanceId: this.connection.identity.instanceId } : {}),
    };
  }
  private connectionState = (state: ConnectionState) => {
    if (this.detached || this.lifecycleFailure || this.browserCleanupFailed || this.status.status === "stopping")
      return;
    if (state.phase === "connected") {
      if (!this.starting) this.setState({ status: "ready" });
    } else if (state.phase === "offline" || state.phase === "mismatch")
      this.setState({ status: "failed", message: state.message ?? "服务连接需要核对。" });
  };
  private async connect(origin: string, token: string) {
    this.connection = new ServerConnection({ origin, token, onState: this.connectionState });
    await this.connection.connect();
    const snapshot = await this.snapshot();
    this.connection.events(snapshot.sequence, (event) => this.emit("runtime-event", event));
    this.starting = false;
    this.setState({ status: "ready" });
  }

  async start(): Promise<void> {
    if (this.connection || this.starting || this.detached)
      throw new Error("服务连接不可重复启动，请建立新的明确连接。");
    if (this.options.ownership === "attached") {
      this.starting = true;
      const credentials = this.attachedCredentials;
      this.attachedCredentials = undefined;
      try {
        if (!credentials) throw new Error("附着连接凭据已清除。");
        await this.connect(credentials.origin, credentials.token);
      } catch (error) {
        this.starting = false;
        this.closeConnection();
        this.setState({ status: "failed", message: "无法核对独立Server，请检查连接与实例。" });
        throw error;
      }
      return;
    }
    if (this.child) throw new Error("本机服务不可重复启动，请重新启动应用。");
    if (!isAbsolute(this.options.nodeExecutable)) {
      const error = new Error("请设置 CWB_NODE_EXECUTABLE 为系统 Node 的绝对路径。");
      this.setState({ status: "failed", message: error.message });
      throw error;
    }
    for (const [name, value] of [
      ["CWB_CODEX_EXECUTABLE", this.options.codexExecutable],
      ["CWB_CLAUDE_EXECUTABLE", this.options.claudeExecutable],
    ])
      if (value !== undefined && (!value || !isAbsolute(value))) {
        const message = `请设置 ${name} 为引擎的绝对可执行路径。`;
        this.setState({ status: "failed", message });
        throw new Error(message);
      }
    this.starting = true;
    const startupTimeout = this.options.startupTimeoutMs ?? 20_000;
    this.setState({ status: "starting" });
    const child = spawn(
      this.options.nodeExecutable,
      [
        this.options.serverEntry,
        "--data-dir",
        this.options.dataDirectory,
        "--token-file",
        this.options.tokenFile,
        "--port",
        "0",
        ...(this.options.codexExecutable !== undefined ? ["--codex", this.options.codexExecutable] : []),
        ...(this.options.claudeExecutable !== undefined ? ["--claude", this.options.claudeExecutable] : []),
      ],
      {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, CWB_DESKTOP_BROWSER_IPC: "1" },
      },
    );
    this.child = child;
    const browserIpc = new BrowserIpcParent(child, this.options.browserHost);
    this.browserIpc = browserIpc;
    child.once("disconnect", () => {
      if (this.child !== child) return;
      browserIpc.dispose();
      void this.cleanupBrowser().catch(() => {
        this.setState({ status: "failed", message: "浏览器宿主断线，资源停止未确认。" });
      });
    });
    child.once("exit", () => {
      if (this.child !== child) return;
      this.closeConnection();
      browserIpc.dispose();
      void this.cleanupBrowser().catch(() => {
        this.setState({ status: "failed", message: "浏览器宿主资源停止未确认，请重试退出。" });
      });
      if (this.status.status !== "stopping")
        this.setState({ status: "failed", message: "本机服务已断开，请重新启动应用并核对未完成的执行。" });
    });
    try {
      const address = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("本机服务启动超时。请检查 Node 与引擎安装。")), startupTimeout);
        const failed = () => {
          clearTimeout(timer);
          reject(new Error("本机服务启动失败。请检查系统 Node 版本、引擎与数据目录。"));
        };
        child.once("error", failed);
        child.once("exit", failed);
        child.on("message", (message) => {
          const value = message as { type?: string; address?: string };
          if (this.child !== child || value.type !== "cwb.runtime.ready" || typeof value.address !== "string") return;
          if (!browserIpc.handshaken) {
            failed();
            return;
          }
          let url: URL;
          try {
            url = new URL(value.address);
          } catch {
            failed();
            return;
          }
          if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port) {
            failed();
            return;
          }
          clearTimeout(timer);
          child.removeListener("error", failed);
          child.removeListener("exit", failed);
          resolve(url.origin);
        });
      });
      await this.connect(address, (await readFile(this.options.tokenFile, "utf8")).trim());
    } catch (error) {
      this.starting = false;
      this.closeConnection();
      this.setState({ status: "failed", message: error instanceof Error ? error.message : "本机服务不可用" });
      // Startup rollback may terminate this newly owned child, never an unrelated daemon.
      this.browserIpc?.dispose();
      // Seal browser automation before rolling back the newly owned service.
      const rollback = await Promise.allSettled([this.cleanupBrowser(), this.rollback(child)]);
      const cleanupErrors = rollback
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => result.reason);
      if (cleanupErrors.length)
        throw new AggregateError([error, ...cleanupErrors], "启动失败且自有浏览器或服务资源尚未确认关闭，请重试退出。");
      throw error;
    }
  }

  remoteEngineSources(
    input: Parameters<DesktopBridge["remoteEngineSources"]>[0],
  ): ReturnType<DesktopBridge["remoteEngineSources"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    if (input.kind !== undefined) query.set("kind", String(input.kind));
    if (input.path !== undefined) query.set("path", String(input.path));
    if (input.cursor !== undefined) query.set("cursor", String(input.cursor));
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/engine-import-sources?${query}`);
  }
  selectRemoteEngineSource(
    input: Parameters<DesktopBridge["selectRemoteEngineSource"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteEngineSource"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-import-sources/select`, body);
  }
  previewRemoteEngineImport(
    input: Parameters<DesktopBridge["previewRemoteEngineImport"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteEngineImport"]> {
    const { hostId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/import-preview`,
      body,
    );
  }
  previewRemoteEngineAuthImport(
    input: Parameters<DesktopBridge["previewRemoteEngineAuthImport"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteEngineAuthImport"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/auth-import-preview`,
      body,
    );
  }
  remoteEngineImportReceipt(
    input: Parameters<DesktopBridge["remoteEngineImportReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteEngineImportReceipt"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    if (input.engine !== undefined) query.set("engine", String(input.engine));
    if (input.previewId !== undefined) query.set("previewId", String(input.previewId));
    if (input.configurationId !== undefined) query.set("configurationId", String(input.configurationId));
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/engine-import-receipt?${query}`);
  }
  updateRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["updateRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteEngineConfiguration"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/edit`,
      body,
    );
  }
  removeRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["removeRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteEngineConfiguration"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/remove`,
      body,
    );
  }
  confirmRemoteEngineImport(
    input: Parameters<DesktopBridge["confirmRemoteEngineImport"]>[0],
  ): ReturnType<DesktopBridge["confirmRemoteEngineImport"]> {
    const { hostId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/import-confirm`,
      body,
    );
  }
  confirmRemoteEngineAuthImport(
    input: Parameters<DesktopBridge["confirmRemoteEngineAuthImport"]>[0],
  ): ReturnType<DesktopBridge["confirmRemoteEngineAuthImport"]> {
    const { hostId, configurationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations/${encodeURIComponent(configurationId)}/auth-import-confirm`,
      body,
    );
  }
  remoteCronSnapshot(
    input: Parameters<DesktopBridge["remoteCronSnapshot"]>[0],
  ): ReturnType<DesktopBridge["remoteCronSnapshot"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/cron/snapshot?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteCronManualReceipt(
    input: Parameters<DesktopBridge["remoteCronManualReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteCronManualReceipt"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/cron/plans/${encodeURIComponent(input.planId)}/manual-requests/${encodeURIComponent(input.manualRequestId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  createRemoteCronPlan(
    input: Parameters<DesktopBridge["createRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["createRemoteCronPlan"]> {
    const { hostId, plan, ...rest } = input;
    const { conversationId, input: message, ...fields } = plan;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans`, {
      ...rest,
      plan: { ...fields, action: { type: "agent.message", payload: { conversationId, input: message } } },
    });
  }
  updateRemoteCronPlan(
    input: Parameters<DesktopBridge["updateRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/edit`,
      body,
    );
  }
  enableRemoteCronPlan(
    input: Parameters<DesktopBridge["enableRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["enableRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/enabled`,
      body,
    );
  }
  runRemoteCronPlan(
    input: Parameters<DesktopBridge["runRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["runRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/run`,
      body,
    );
  }
  cancelRemoteCronPending(
    input: Parameters<DesktopBridge["cancelRemoteCronPending"]>[0],
  ): ReturnType<DesktopBridge["cancelRemoteCronPending"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/cancel-pending`,
      body,
    );
  }
  removeRemoteCronPlan(
    input: Parameters<DesktopBridge["removeRemoteCronPlan"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteCronPlan"]> {
    const { hostId, planId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/cron/plans/${encodeURIComponent(planId)}/remove`,
      body,
    );
  }
  remoteAgentDocuments(
    input: Parameters<DesktopBridge["remoteAgentDocuments"]>[0],
  ): ReturnType<DesktopBridge["remoteAgentDocuments"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/agents/${encodeURIComponent(input.agentId)}/documents?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  saveRemoteAgentDocument(
    input: Parameters<DesktopBridge["saveRemoteAgentDocument"]>[0],
  ): ReturnType<DesktopBridge["saveRemoteAgentDocument"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/documents`,
      body,
    );
  }
  remoteSkills(input: Parameters<DesktopBridge["remoteSkills"]>[0]): ReturnType<DesktopBridge["remoteSkills"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/skills?${query}`);
  }
  remoteMcp(input: Parameters<DesktopBridge["remoteMcp"]>[0]): ReturnType<DesktopBridge["remoteMcp"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/mcp?${query}`);
  }
  remoteSkillSource(
    input: Parameters<DesktopBridge["remoteSkillSource"]>[0],
  ): ReturnType<DesktopBridge["remoteSkillSource"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/resources/skills/${encodeURIComponent(input.resourceId)}/source?${query}`,
    );
  }
  remoteAgentResources(
    input: Parameters<DesktopBridge["remoteAgentResources"]>[0],
  ): ReturnType<DesktopBridge["remoteAgentResources"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/agents/${encodeURIComponent(input.agentId)}/resources?${query}`,
    );
  }
  remoteKnowledgeList(
    input: Parameters<DesktopBridge["remoteKnowledgeList"]>[0],
  ): ReturnType<DesktopBridge["remoteKnowledgeList"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    for (const key of ["query", "offset", "limit"] as const)
      if (input[key] !== undefined) query.set(key, String(input[key]));
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/knowledge/documents?${query}`);
  }
  remoteKnowledgeDocument(
    input: Parameters<DesktopBridge["remoteKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["remoteKnowledgeDocument"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/knowledge/documents/${encodeURIComponent(input.documentId)}?${query}`,
    );
  }
  selectRemoteSkillDirectory(
    input: Parameters<DesktopBridge["selectRemoteSkillDirectory"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteSkillDirectory"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/skills/select`, body);
  }
  createRemoteSkill(
    input: Parameters<DesktopBridge["createRemoteSkill"]>[0],
  ): ReturnType<DesktopBridge["createRemoteSkill"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/skills`, body);
  }
  updateRemoteSkill(
    input: Parameters<DesktopBridge["updateRemoteSkill"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteSkill"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/skills/${encodeURIComponent(resourceId)}/edit`,
      body,
    );
  }
  removeRemoteSkill(
    input: Parameters<DesktopBridge["removeRemoteSkill"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteSkill"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/skills/${encodeURIComponent(resourceId)}/remove`,
      body,
    );
  }
  createRemoteMcp(
    input: Parameters<DesktopBridge["createRemoteMcp"]>[0],
  ): ReturnType<DesktopBridge["createRemoteMcp"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp`, body);
  }
  updateRemoteMcp(
    input: Parameters<DesktopBridge["updateRemoteMcp"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteMcp"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp/${encodeURIComponent(resourceId)}/edit`,
      body,
    );
  }
  removeRemoteMcp(
    input: Parameters<DesktopBridge["removeRemoteMcp"]>[0],
  ): ReturnType<DesktopBridge["removeRemoteMcp"]> {
    const { hostId, resourceId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/resources/mcp/${encodeURIComponent(resourceId)}/remove`,
      body,
    );
  }
  selectRemoteAgentResources(
    input: Parameters<DesktopBridge["selectRemoteAgentResources"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteAgentResources"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/resources`,
      body,
    );
  }
  createRemoteKnowledge(
    input: Parameters<DesktopBridge["createRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["createRemoteKnowledge"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/documents`, body);
  }
  saveRemoteKnowledge(
    input: Parameters<DesktopBridge["saveRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["saveRemoteKnowledge"]> {
    const { hostId, documentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/documents/${encodeURIComponent(documentId)}`,
      body,
    );
  }
  remoteProjects(input: Parameters<DesktopBridge["remoteProjects"]>[0]): ReturnType<DesktopBridge["remoteProjects"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/projects?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteProject(input: Parameters<DesktopBridge["remoteProject"]>[0]): ReturnType<DesktopBridge["remoteProject"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/projects/${encodeURIComponent(input.projectId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  remoteProjectOperation(
    input: Parameters<DesktopBridge["remoteProjectOperation"]>[0],
  ): ReturnType<DesktopBridge["remoteProjectOperation"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/projects/operations/${encodeURIComponent(input.requestId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  createRemoteProject(
    input: Parameters<DesktopBridge["createRemoteProject"]>[0],
  ): ReturnType<DesktopBridge["createRemoteProject"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/projects`, body);
  }
  updateRemoteProject(
    input: Parameters<DesktopBridge["updateRemoteProject"]>[0],
  ): ReturnType<DesktopBridge["updateRemoteProject"]> {
    const { hostId, projectId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/projects/${encodeURIComponent(projectId)}`,
      body,
    );
  }
  remoteHosts(): ReturnType<DesktopBridge["remoteHosts"]> {
    return this.call("GET", "/remote-hosts");
  }
  previewRemoteHost(
    input: Parameters<DesktopBridge["previewRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["previewRemoteHost"]> {
    return this.call("POST", "/remote-hosts/preview", input);
  }
  confirmRemoteHost(
    input: Parameters<DesktopBridge["confirmRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["confirmRemoteHost"]> {
    return this.call("POST", "/remote-hosts/confirm", input);
  }
  remoteHostState(hostId: string): ReturnType<DesktopBridge["remoteHostState"]> {
    return this.call("GET", `/remote-hosts/${encodeURIComponent(hostId)}/state`);
  }
  remoteHostOperations(hostId: string): ReturnType<DesktopBridge["remoteHostOperations"]> {
    return this.call("GET", `/remote-hosts/${encodeURIComponent(hostId)}/operations`);
  }
  disconnectRemoteHost(hostId: string): ReturnType<DesktopBridge["disconnectRemoteHost"]> {
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/disconnect`);
  }
  connectRemoteHost(
    input: Parameters<DesktopBridge["connectRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["connectRemoteHost"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/connect`, body);
  }
  startRemoteHost(
    input: Parameters<DesktopBridge["startRemoteHost"]>[0],
  ): ReturnType<DesktopBridge["startRemoteHost"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/start`, body);
  }
  stopRemoteHost(input: Parameters<DesktopBridge["stopRemoteHost"]>[0]): ReturnType<DesktopBridge["stopRemoteHost"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/stop`, body);
  }
  remoteSnapshot(input: Parameters<DesktopBridge["remoteSnapshot"]>[0]): ReturnType<DesktopBridge["remoteSnapshot"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/snapshot?${query}`);
  }
  remoteDirectoryList(
    input: Parameters<DesktopBridge["remoteDirectoryList"]>[0],
  ): ReturnType<DesktopBridge["remoteDirectoryList"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    for (const key of ["path", "cursor"] as const) if (input[key] !== undefined) query.set(key, input[key]);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/directories?${query}`);
  }
  remoteEngineConfigurations(
    input: Parameters<DesktopBridge["remoteEngineConfigurations"]>[0],
  ): ReturnType<DesktopBridge["remoteEngineConfigurations"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/engine-configurations?${query}`);
  }
  remoteAgentEngineConfiguration(
    input: Parameters<DesktopBridge["remoteAgentEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["remoteAgentEngineConfiguration"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/agents/${encodeURIComponent(input.agentId)}/engine-configuration?${query}`,
    );
  }
  remoteExecution(
    input: Parameters<DesktopBridge["remoteExecution"]>[0],
  ): ReturnType<DesktopBridge["remoteExecution"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/executions/${encodeURIComponent(input.executionId)}?${query}`,
    );
  }
  remoteRuntimeOperations(
    input: Parameters<DesktopBridge["remoteRuntimeOperations"]>[0],
  ): ReturnType<DesktopBridge["remoteRuntimeOperations"]> {
    const query = new URLSearchParams();
    if (input.instanceId !== undefined) query.set("instanceId", input.instanceId);
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/operations?${query}`);
  }
  selectRemoteDirectory(
    input: Parameters<DesktopBridge["selectRemoteDirectory"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteDirectory"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/directories/select`, body);
  }
  createRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["createRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["createRemoteEngineConfiguration"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/engine-configurations`, body);
  }
  createRemoteAgent(
    input: Parameters<DesktopBridge["createRemoteAgent"]>[0],
  ): ReturnType<DesktopBridge["createRemoteAgent"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents`, body);
  }
  selectRemoteEngineConfiguration(
    input: Parameters<DesktopBridge["selectRemoteEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["selectRemoteEngineConfiguration"]> {
    const { hostId, agentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/agents/${encodeURIComponent(agentId)}/engine-configuration`,
      body,
    );
  }
  createRemoteConversation(
    input: Parameters<DesktopBridge["createRemoteConversation"]>[0],
  ): ReturnType<DesktopBridge["createRemoteConversation"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversations`, body);
  }
  changeRemoteDirectory(
    input: Parameters<DesktopBridge["changeRemoteDirectory"]>[0],
  ): ReturnType<DesktopBridge["changeRemoteDirectory"]> {
    const { hostId, conversationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversations/${encodeURIComponent(conversationId)}/directory`,
      body,
    );
  }
  sendRemoteMessage(
    input: Parameters<DesktopBridge["sendRemoteMessage"]>[0],
  ): ReturnType<DesktopBridge["sendRemoteMessage"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/executions`, body);
  }
  cancelRemoteExecution(
    input: Parameters<DesktopBridge["cancelRemoteExecution"]>[0],
  ): ReturnType<DesktopBridge["cancelRemoteExecution"]> {
    const { hostId, executionId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/executions/${encodeURIComponent(executionId)}/cancel`,
      body,
    );
  }
  reconcileRemoteExecution(
    input: Parameters<DesktopBridge["reconcileRemoteExecution"]>[0],
  ): ReturnType<DesktopBridge["reconcileRemoteExecution"]> {
    const { hostId, executionId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/executions/${encodeURIComponent(executionId)}/reconcile`,
      body,
    );
  }
  steerRemoteMessage(
    input: Parameters<DesktopBridge["steerRemoteMessage"]>[0],
  ): ReturnType<DesktopBridge["steerRemoteMessage"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/steering`, body);
  }
  respondRemote(input: Parameters<DesktopBridge["respondRemote"]>[0]): ReturnType<DesktopBridge["respondRemote"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/requests/respond`, body);
  }

  browserReview(agentId: string): ReturnType<DesktopBridge["browserReview"]> {
    return this.call("GET", `/browsers/agents/${encodeURIComponent(agentId)}/review`);
  }
  confirmBrowserReview(
    input: Parameters<DesktopBridge["confirmBrowserReview"]>[0],
  ): ReturnType<DesktopBridge["confirmBrowserReview"]> {
    const { agentId, ...body } = input;
    return this.call("POST", `/browsers/agents/${encodeURIComponent(agentId)}/review-confirmations`, body);
  }
  browserReviewReceipt(id: string): ReturnType<DesktopBridge["browserReviewReceipt"]> {
    return this.call("GET", `/browsers/review-confirmations/${encodeURIComponent(id)}`);
  }
  browserPages(): ReturnType<DesktopBridge["browserPages"]> {
    return this.call("GET", "/browsers");
  }
  browserPage(agentId: string): ReturnType<DesktopBridge["browserPage"]> {
    return this.call("GET", `/browsers/agents/${encodeURIComponent(agentId)}`);
  }
  browserOperation(id: string): ReturnType<DesktopBridge["browserOperation"]> {
    return this.call("GET", `/browsers/operations/${encodeURIComponent(id)}`);
  }
  takeOverBrowser(
    input: Parameters<DesktopBridge["takeOverBrowser"]>[0],
  ): ReturnType<DesktopBridge["takeOverBrowser"]> {
    const { agentId, ...body } = input;
    return this.call("POST", `/browsers/agents/${encodeURIComponent(agentId)}/takeovers`, body);
  }
  finishBrowser(input: Parameters<DesktopBridge["finishBrowser"]>[0]): ReturnType<DesktopBridge["finishBrowser"]> {
    const { agentId, takeoverId, ...body } = input;
    return this.call(
      "POST",
      `/browsers/agents/${encodeURIComponent(agentId)}/takeovers/${encodeURIComponent(takeoverId)}/finish`,
      body,
    );
  }
  reconcileBrowser(
    input: Parameters<DesktopBridge["reconcileBrowser"]>[0],
  ): ReturnType<DesktopBridge["reconcileBrowser"]> {
    return this.call(
      "POST",
      `/browsers/agents/${encodeURIComponent(input.agentId)}/operations/${encodeURIComponent(input.id)}/reconcile`,
    );
  }
  snapshot(): Promise<RuntimeSnapshot> {
    return this.call("GET", "/snapshot");
  }
  groups(): ReturnType<DesktopBridge["groups"]> {
    return this.call("GET", "/groups");
  }
  groupSnapshot(id: string): ReturnType<DesktopBridge["groupSnapshot"]> {
    return this.call("GET", `/groups/${encodeURIComponent(id)}/snapshot`);
  }
  createGroup(input: Parameters<DesktopBridge["createGroup"]>[0]): ReturnType<DesktopBridge["createGroup"]> {
    return this.call("POST", "/groups", input);
  }
  postGroupMessage(
    input: Parameters<DesktopBridge["postGroupMessage"]>[0],
  ): ReturnType<DesktopBridge["postGroupMessage"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/messages`, body);
  }
  setGroupPaused(input: Parameters<DesktopBridge["setGroupPaused"]>[0]): ReturnType<DesktopBridge["setGroupPaused"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/paused`, body);
  }
  continueGroup(input: Parameters<DesktopBridge["continueGroup"]>[0]): ReturnType<DesktopBridge["continueGroup"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/continue`, body);
  }
  configureGroupRouting(
    input: Parameters<DesktopBridge["configureGroupRouting"]>[0],
  ): ReturnType<DesktopBridge["configureGroupRouting"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/routing`, body);
  }
  addRemoteGroupMember(
    input: Parameters<DesktopBridge["addRemoteGroupMember"]>[0],
  ): ReturnType<DesktopBridge["addRemoteGroupMember"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/remote-members`, body);
  }
  reconcileRemoteGroupMember(
    input: Parameters<DesktopBridge["reconcileRemoteGroupMember"]>[0],
  ): ReturnType<DesktopBridge["reconcileRemoteGroupMember"]> {
    return this.call(
      "POST",
      `/groups/${encodeURIComponent(input.groupId)}/members/${encodeURIComponent(input.memberId)}/reconcile`,
    );
  }
  engineImportReceipt(
    input: Parameters<DesktopBridge["engineImportReceipt"]>[0],
  ): ReturnType<DesktopBridge["engineImportReceipt"]> {
    const prefix = `/engine-configurations/${input.engine}`;
    return this.call(
      "GET",
      input.configurationId
        ? `${prefix}/${encodeURIComponent(input.configurationId)}/auth-import-receipts/${encodeURIComponent(input.previewId)}`
        : `${prefix}/import-receipts/${encodeURIComponent(input.previewId)}`,
    );
  }
  engineConfigurations(): ReturnType<DesktopBridge["engineConfigurations"]> {
    return this.call("GET", "/engine-configurations");
  }
  skillResources(): ReturnType<DesktopBridge["skillResources"]> {
    return this.call("GET", "/resources/skills");
  }
  skillSource(id: string): ReturnType<DesktopBridge["skillSource"]> {
    return this.call("GET", `/resources/skills/${encodeURIComponent(id)}/source`);
  }
  createSkillResource(
    input: Parameters<DesktopBridge["createSkillResource"]>[0],
  ): ReturnType<DesktopBridge["createSkillResource"]> {
    return this.call("POST", "/resources/skills", input);
  }
  updateSkillResource(
    input: Parameters<DesktopBridge["updateSkillResource"]>[0],
  ): ReturnType<DesktopBridge["updateSkillResource"]> {
    const { id, ...body } = input;
    return this.call("POST", `/resources/skills/${encodeURIComponent(id)}/edit`, body);
  }
  async deleteSkillResource(id: string): Promise<void> {
    await this.call("DELETE", `/resources/skills/${encodeURIComponent(id)}`);
  }
  mcpResources(): ReturnType<DesktopBridge["mcpResources"]> {
    return this.call("GET", "/resources/mcp");
  }
  createMcpResource(
    input: Parameters<DesktopBridge["createMcpResource"]>[0],
  ): ReturnType<DesktopBridge["createMcpResource"]> {
    return this.call("POST", "/resources/mcp", input);
  }
  updateMcpResource(
    input: Parameters<DesktopBridge["updateMcpResource"]>[0],
  ): ReturnType<DesktopBridge["updateMcpResource"]> {
    const { id, ...body } = input;
    return this.call("POST", `/resources/mcp/${encodeURIComponent(id)}/edit`, body);
  }
  async deleteMcpResource(id: string): Promise<void> {
    await this.call("DELETE", `/resources/mcp/${encodeURIComponent(id)}`);
  }
  agentResources(id: string): ReturnType<DesktopBridge["agentResources"]> {
    return this.call("GET", `/agents/${encodeURIComponent(id)}/resources`);
  }
  selectAgentResources(
    input: Parameters<DesktopBridge["selectAgentResources"]>[0],
  ): ReturnType<DesktopBridge["selectAgentResources"]> {
    const { agentId, ...body } = input;
    return this.call("POST", `/agents/${encodeURIComponent(agentId)}/resources`, body);
  }
  previewClaudeImport(
    input: Parameters<DesktopBridge["previewClaudeImport"]>[0],
  ): ReturnType<DesktopBridge["previewClaudeImport"]> {
    return this.call("POST", "/engine-configurations/claude/import-preview", input);
  }
  confirmClaudeImport(previewId: string): ReturnType<DesktopBridge["confirmClaudeImport"]> {
    return this.call("POST", "/engine-configurations/claude/import-confirm", { previewId });
  }
  previewCodexImport(
    input: Parameters<DesktopBridge["previewCodexImport"]>[0],
  ): ReturnType<DesktopBridge["previewCodexImport"]> {
    return this.call("POST", "/engine-configurations/codex/import-preview", input);
  }
  confirmCodexImport(previewId: string): ReturnType<DesktopBridge["confirmCodexImport"]> {
    return this.call("POST", "/engine-configurations/codex/import-confirm", { previewId });
  }
  previewChatgptAuthImport(
    input: Parameters<DesktopBridge["previewChatgptAuthImport"]>[0],
  ): ReturnType<DesktopBridge["previewChatgptAuthImport"]> {
    const { id, ...body } = input;
    return this.call("POST", `/engine-configurations/codex/${encodeURIComponent(id)}/auth-import-preview`, body);
  }
  confirmChatgptAuthImport(
    input: Parameters<DesktopBridge["confirmChatgptAuthImport"]>[0],
  ): ReturnType<DesktopBridge["confirmChatgptAuthImport"]> {
    return this.call("POST", `/engine-configurations/codex/${encodeURIComponent(input.id)}/auth-import-confirm`, {
      previewId: input.previewId,
    });
  }
  createEngineConfiguration(
    input: Parameters<DesktopBridge["createEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["createEngineConfiguration"]> {
    const { engine = "codex", ...body } = input;
    return this.call("POST", `/engine-configurations/${engine}`, body);
  }
  updateEngineConfiguration(
    input: Parameters<DesktopBridge["updateEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["updateEngineConfiguration"]> {
    const { id, engine = "codex", ...body } = input;
    return this.call("POST", `/engine-configurations/${engine}/${encodeURIComponent(id)}`, body);
  }
  async deleteEngineConfiguration(input: Parameters<DesktopBridge["deleteEngineConfiguration"]>[0]): Promise<void> {
    const { id, engine } = typeof input === "string" ? { id: input, engine: "codex" } : input;
    await this.call("DELETE", `/engine-configurations/${engine}/${encodeURIComponent(id)}`);
  }
  agentEngineConfiguration(id: string): ReturnType<DesktopBridge["agentEngineConfiguration"]> {
    return this.call("GET", `/agents/${encodeURIComponent(id)}/engine-configuration`);
  }
  selectAgentEngineConfiguration(
    input: Parameters<DesktopBridge["selectAgentEngineConfiguration"]>[0],
  ): ReturnType<DesktopBridge["selectAgentEngineConfiguration"]> {
    return this.call("POST", `/agents/${encodeURIComponent(input.agentId)}/engine-configuration`, {
      configurationId: input.configurationId,
    });
  }
  cronManualReceipt(
    input: Parameters<DesktopBridge["cronManualReceipt"]>[0],
  ): ReturnType<DesktopBridge["cronManualReceipt"]> {
    return this.call(
      "GET",
      `/cron/plans/${encodeURIComponent(input.id)}/manual-requests/${encodeURIComponent(input.requestId)}`,
    );
  }
  cronSnapshot(): ReturnType<DesktopBridge["cronSnapshot"]> {
    return this.call("GET", "/cron/snapshot");
  }
  createCronPlan(input: Parameters<DesktopBridge["createCronPlan"]>[0]): ReturnType<DesktopBridge["createCronPlan"]> {
    return this.call("POST", "/cron/plans", {
      id: input.id,
      name: input.name,
      expression: input.expression,
      action: { type: "agent.message", payload: { conversationId: input.conversationId, input: input.input } },
    });
  }
  editCronPlan(input: Parameters<DesktopBridge["editCronPlan"]>[0]): ReturnType<DesktopBridge["editCronPlan"]> {
    const { id, ...body } = input;
    return this.call("POST", `/cron/plans/${encodeURIComponent(id)}/edit`, body);
  }
  enableCronPlan(input: Parameters<DesktopBridge["enableCronPlan"]>[0]): ReturnType<DesktopBridge["enableCronPlan"]> {
    return this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/enabled`, { enabled: input.enabled });
  }
  runCronPlan(input: Parameters<DesktopBridge["runCronPlan"]>[0]): ReturnType<DesktopBridge["runCronPlan"]> {
    return this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/run`, { requestId: input.requestId });
  }
  async cancelCronPending(input: Parameters<DesktopBridge["cancelCronPending"]>[0]): Promise<void> {
    await this.call("POST", `/cron/plans/${encodeURIComponent(input.id)}/cancel-pending`, { runId: input.runId });
  }
  async deleteCronPlan(id: string): Promise<void> {
    await this.call("DELETE", `/cron/plans/${encodeURIComponent(id)}`);
  }
  knowledgeList(input: Parameters<DesktopBridge["knowledgeList"]>[0] = {}): ReturnType<DesktopBridge["knowledgeList"]> {
    const query = new URLSearchParams();
    if (input?.query !== undefined) query.set("query", input.query);
    if (input?.offset !== undefined) query.set("offset", String(input.offset));
    if (input?.limit !== undefined) query.set("limit", String(input.limit));
    return this.call("GET", `/knowledge/documents?${query}`);
  }
  knowledgeDocument(id: string): ReturnType<DesktopBridge["knowledgeDocument"]> {
    return this.call("GET", `/knowledge/documents/${encodeURIComponent(id)}`);
  }
  createKnowledgeDocument(
    input: Parameters<DesktopBridge["createKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["createKnowledgeDocument"]> {
    return this.call("POST", "/knowledge/documents", input);
  }
  saveKnowledgeDocument(
    input: Parameters<DesktopBridge["saveKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["saveKnowledgeDocument"]> {
    return this.call("POST", `/knowledge/documents/${encodeURIComponent(input.id)}`, {
      expectedHash: input.expectedHash,
      text: input.text,
    });
  }
  agentDocuments(agentId: string): ReturnType<DesktopBridge["agentDocuments"]> {
    return this.call("GET", `/agents/${encodeURIComponent(agentId)}/documents`);
  }
  saveAgentDocument(
    input: Parameters<DesktopBridge["saveAgentDocument"]>[0],
  ): ReturnType<DesktopBridge["saveAgentDocument"]> {
    return this.call("POST", `/agents/${encodeURIComponent(input.agentId)}/documents/${input.field}`, {
      expectedHash: input.expectedHash,
      text: input.text,
    });
  }
  createAgent(input: { id: string; engine: "codex" | "claude"; name?: string }): Promise<Agent> {
    return this.call("POST", "/agents", input);
  }
  private workspacePath(
    input: { conversationId: string; remote?: { hostId: string; instanceId: string } },
    suffix: string,
    query: Record<string, string | number | undefined> = {},
  ): string {
    const params = new URLSearchParams();
    if (input.remote) params.set("instanceId", input.remote.instanceId);
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
    const prefix = input.remote ? `/remote-hosts/${encodeURIComponent(input.remote.hostId)}/runtime` : "";
    return `${prefix}/workspaces/${encodeURIComponent(input.conversationId)}${suffix}${params.size ? `?${params}` : ""}`;
  }
  workspaceEvents(
    input: Parameters<DesktopBridge["workspaceEvents"]>[0],
  ): ReturnType<DesktopBridge["workspaceEvents"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/events", { scopeId: input.scopeId, after: input.after, limit: input.limit }),
    );
  }
  workspaceScope(input: Parameters<DesktopBridge["workspaceScope"]>[0]): ReturnType<DesktopBridge["workspaceScope"]> {
    return this.call("GET", this.workspacePath(input, "", {}));
  }
  workspaceTree(input: Parameters<DesktopBridge["workspaceTree"]>[0]): ReturnType<DesktopBridge["workspaceTree"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/tree", { scopeId: input.scopeId, path: input.path, cursor: input.cursor }),
    );
  }
  workspaceFile(input: Parameters<DesktopBridge["workspaceFile"]>[0]): ReturnType<DesktopBridge["workspaceFile"]> {
    return this.call("GET", this.workspacePath(input, "/file", { scopeId: input.scopeId, path: input.path }));
  }
  workspaceGitStatus(
    input: Parameters<DesktopBridge["workspaceGitStatus"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitStatus"]> {
    return this.call("GET", this.workspacePath(input, "/git", { scopeId: input.scopeId }));
  }
  workspaceGitHistory(
    input: Parameters<DesktopBridge["workspaceGitHistory"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitHistory"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/git/history", { scopeId: input.scopeId, offset: input.offset }),
    );
  }
  workspaceGitCommit(
    input: Parameters<DesktopBridge["workspaceGitCommit"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitCommit"]> {
    return this.call("GET", this.workspacePath(input, "/git/commit", { scopeId: input.scopeId, commit: input.commit }));
  }
  workspaceGitDiff(
    input: Parameters<DesktopBridge["workspaceGitDiff"]>[0],
  ): ReturnType<DesktopBridge["workspaceGitDiff"]> {
    return this.call(
      "GET",
      this.workspacePath(input, "/git/diff", {
        scopeId: input.scopeId,
        path: input.path,
        kind: input.kind,
        commit: input.commit,
      }),
    );
  }
  projects(): ReturnType<DesktopBridge["projects"]> {
    return this.call("GET", "/projects");
  }
  project(id: string): ReturnType<DesktopBridge["project"]> {
    return this.call("GET", `/projects/${encodeURIComponent(id)}`);
  }
  projectOperation(id: string): ReturnType<DesktopBridge["projectOperation"]> {
    return this.call("GET", `/projects/operations/${encodeURIComponent(id)}`);
  }
  createProject(input: Parameters<DesktopBridge["createProject"]>[0]): ReturnType<DesktopBridge["createProject"]> {
    return this.call("POST", "/projects", input);
  }
  updateProject(input: Parameters<DesktopBridge["updateProject"]>[0]): ReturnType<DesktopBridge["updateProject"]> {
    const { id, ...body } = input;
    return this.call("POST", `/projects/${encodeURIComponent(id)}`, body);
  }
  createConversation(input: Parameters<DesktopBridge["createConversation"]>[0]): Promise<Conversation> {
    return this.call("POST", "/conversations", input);
  }
  changeDirectory(input: { conversationId: string; cwd: string }): Promise<Conversation> {
    return this.call("POST", `/conversations/${encodeURIComponent(input.conversationId)}/directory`, {
      cwd: input.cwd,
    });
  }
  sendMessage(input: { id: string; conversationId: string; input: string }): Promise<StoredExecution> {
    return this.call("POST", "/executions", input);
  }
  steerMessage(input: Parameters<DesktopBridge["steerMessage"]>[0]): ReturnType<DesktopBridge["steerMessage"]> {
    return this.call("POST", "/steering", input);
  }
  cancelExecution(id: string): Promise<StoredExecution> {
    return this.call("POST", `/executions/${encodeURIComponent(id)}/cancel`);
  }
  reconcileExecution(id: string): Promise<StoredExecution> {
    return this.call("POST", `/executions/${encodeURIComponent(id)}/reconcile`);
  }
  async respond(input: NativeResponse): Promise<void> {
    await this.call("POST", "/requests/respond", input);
  }

  stop(): Promise<void> {
    if (this.options.ownership === "attached") {
      this.attachedCredentials = undefined;
      this.detached = true;
      this.closeConnection();
      this.setState({ status: "failed", message: "客户端已断开；独立Server及其任务仍由服务端管理。" });
      return Promise.resolve();
    }
    if (!this.stopping && this.browserCleanupFailed) {
      this.browserCleanup = undefined;
      this.browserCleanupFailed = false;
    }
    return (this.stopping ??= this.stopOwned().catch((error) => {
      this.stopping = undefined;
      throw error;
    }));
  }
  detachRemotesAndStop(): Promise<void> {
    if (this.options.ownership === "attached") return Promise.reject(new Error("附着客户端不能将退出解释为服务停止。"));
    if (!this.status.serviceOnline || !this.status.remoteRecoveryOnly)
      return Promise.reject(new Error("本机执行停止尚未确认，不能仅断开退出。"));
    return (this.stopping ??= this.stopOwned(true).catch((error) => {
      this.stopping = undefined;
      throw error;
    }));
  }
  private async stopOwned(detachRemotes = false): Promise<void> {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      this.closeConnection();
      await this.cleanupBrowser();
      return;
    }
    this.setState({ status: "stopping" });
    try {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          child.removeListener("exit", exited);
          child.removeListener("message", message);
        };
        const fail = (error: Error) => {
          cleanup();
          reject(error);
        };
        const exited = (code: number | null) => {
          cleanup();
          code === 0 ? resolve() : reject(new Error("服务异常退出，未完成的执行需要核对。"));
        };
        const message = (value: unknown) => {
          if ((value as { type?: string })?.type === "cwb.runtime.shutdownFailed")
            fail(
              new RuntimeStopError(
                "服务无法确认所有执行已停止，请检查状态后重试。",
                (value as { remoteOnly?: boolean }).remoteOnly === true,
              ),
            );
        };
        const timer = setTimeout(
          () => fail(new Error("无法确认本机服务停止。应用将保持打开，请检查执行状态后重试。")),
          this.options.stopTimeoutMs ?? 20_000,
        );
        child.once("exit", exited);
        child.on("message", message);
        child.send?.({ type: "cwb.runtime.shutdown", ...(detachRemotes ? { detachRemotes: true } : {}) }, (error) => {
          if (error) fail(error);
        });
      });
      await this.cleanupBrowser();
      this.closeConnection();
    } catch (error) {
      this.lifecycleFailure = true;
      this.setState({
        status: "failed",
        message: error instanceof Error ? error.message : "停止失败",
        ...(error instanceof RuntimeStopError ? { serviceOnline: true, remoteRecoveryOnly: error.remoteOnly } : {}),
      });
      throw error;
    }
  }

  private cleanupBrowser(): Promise<void> {
    return (this.browserCleanup ??= Promise.resolve()
      .then(() => this.options.browserHost?.close())
      .catch((error) => {
        this.browserCleanupFailed = true;
        throw error;
      }));
  }

  async primarySourceRequest(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    return this.call(method, path, body);
  }
  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.connection) throw new Error("服务尚未就绪");
    if (method !== "GET" && method !== "POST" && method !== "DELETE") throw operationError("不支持的服务方法", 400);
    return this.connection.call<T>(method, path, body);
  }
  private async rollback(child: ChildProcess): Promise<void> {
    const wait = (timeout: number) =>
      new Promise<boolean>((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolve(true);
          return;
        }
        const finish = (result: boolean) => {
          clearTimeout(timer);
          child.removeListener("exit", exited);
          resolve(result);
        };
        const exited = () => finish(true);
        const timer = setTimeout(() => finish(false), timeout);
        child.once("exit", exited);
      });
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    if (await wait(2000)) return;
    child.kill("SIGKILL");
    if (!(await wait(2000))) throw new Error("启动失败且无法确认新服务进程已退出，请检查本机进程。");
  }
  private setState(state: DesktopState): void {
    this.status = state;
    this.emit("state", this.state());
  }
}
