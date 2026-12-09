import { connectLocalBrowserProvider, type LocalBrowserProviderClient } from "@cwb/server-connection/browser-local";
import { WorkbenchApiClient } from "@cwb/workbench-host";
import { ServerConnection, type ConnectionState } from "@cwb/server-connection";
import { spawn, type ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { operationError } from "./operation-errors.js";
import { BrowserIpcParent } from "./browser/ipc-parent.js";
import type { DesktopBrowserHostPort } from "./browser/host-controller.js";
import type { DesktopState } from "@cwb/desktop-contracts";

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
export interface OwnedRuntimeOptions {
  ownership?: "owned";
  dataDirectory: string;
  tokenFile: string;
  codexExecutable?: string;
  claudeExecutable?: string;
  startupTimeoutMs?: number;
  stopTimeoutMs?: number;
  browserHost?: DesktopBrowserHostPort;
  switchableBrowser?: true;
}
/** Existing source launches stay explicit; a standalone program never receives a script argument. */
export type RuntimeHostOptions = OwnedRuntimeOptions &
  (
    | { nodeExecutable: string; serverEntry: string; launch?: never }
    | { launch: { kind: "single-executable"; executable: string }; nodeExecutable?: never; serverEntry?: never }
  );
function ownedCommand(options: RuntimeHostOptions): { executable: string; prefix: string[]; standalone: boolean } {
  const absolute = (value: unknown): value is string =>
    typeof value === "string" && isAbsolute(value) && !/[\0\r\n]/.test(value);
  if (!absolute(options.dataDirectory) || !absolute(options.tokenFile))
    throw operationError("本机服务数据与凭据路径必须为绝对路径。", 400);
  if (Object.hasOwn(options, "launch")) {
    const launch = options.launch;
    if (
      Object.hasOwn(options, "nodeExecutable") ||
      Object.hasOwn(options, "serverEntry") ||
      !launch ||
      typeof launch !== "object" ||
      Array.isArray(launch) ||
      Object.keys(launch).some((key) => !["kind", "executable"].includes(key)) ||
      launch.kind !== "single-executable" ||
      !absolute(launch.executable)
    )
      throw operationError("本机独立服务启动参数无效；请显式选择互斥的启动方式和绝对程序路径。", 400);
    return { executable: launch.executable, prefix: [], standalone: true };
  }
  if (!absolute(options.nodeExecutable))
    throw operationError("请设置 CWB_NODE_EXECUTABLE 为系统 Node 的绝对路径。", 400);
  if (!absolute(options.serverEntry)) throw operationError("本机服务脚本必须为绝对路径。", 400);
  return { executable: options.nodeExecutable, prefix: [options.serverEntry], standalone: false };
}
export class LocalBrowserDetachError extends Error {
  constructor(
    readonly localClosed: boolean,
    readonly cause: unknown,
  ) {
    super(localClosed ? "本机浏览器已关闭，但独立 Server 解绑尚未确认。" : "本机浏览器资源尚未确认关闭，请重试。");
  }
}
export interface LocalBrowserBindingOptions {
  descriptorPath: string;
  browserHost: DesktopBrowserHostPort;
}
export interface AttachedRuntimeHostOptions {
  ownership: "attached";
  origin: string;
  token: string;
  localBrowserBinding?: LocalBrowserBindingOptions;
  browserHost?: never;
  stopTimeoutMs?: never;
}
/** Owns a separate Node/script or standalone service; Electron never loads native SQLite. */
export class RuntimeHost extends WorkbenchApiClient {
  private child?: ChildProcess;
  private browserIpc?: BrowserIpcParent;
  private browserCleanup?: Promise<void>;
  private browserCleanupFailed = false;
  private localBrowserClosed = false;
  private connection?: ServerConnection;
  private localBrowserControlCapability?: string;
  private localBrowserControlRevoked = false;
  private unsubscribeBrowserControl?: () => void;
  private starting = false;
  private detached = false;
  private lifecycleFailure = false;
  private stopping?: Promise<void>;
  private status: DesktopState = { status: "starting" };
  private readonly options:
    | RuntimeHostOptions
    | {
        ownership: "attached";
        browserHost?: DesktopBrowserHostPort;
        bindingDescriptorPath?: string;
        stopTimeoutMs?: number;
      };
  private attachedStartup?: Promise<void>;
  private localProvider?: LocalBrowserProviderClient;
  private unsubscribeLocalProvider?: () => void;
  private providerLost = false;
  private localBindingPrepared = false;
  private detachUnconfirmed = false;
  private layoutOwner: string;
  private ownedBindingDescriptor?: string;
  private boundBrowserHost?: DesktopBrowserHostPort;
  private get switchableBrowser() {
    return this.options.ownership !== "attached" && this.options.switchableBrowser === true;
  }
  private get browserHost() {
    return this.boundBrowserHost ?? this.options.browserHost;
  }
  private attachedCredentials?: { origin: string; token: string };
  constructor(options: RuntimeHostOptions | AttachedRuntimeHostOptions) {
    super();
    if (options.ownership === "attached") {
      const binding = options.localBrowserBinding;
      if (binding && (!isAbsolute(binding.descriptorPath) || typeof binding.browserHost?.revoke !== "function"))
        throw operationError("本机浏览器绑定参数无效。", 400);
      this.options = {
        ownership: "attached",
        ...(binding ? { browserHost: binding.browserHost, bindingDescriptorPath: binding.descriptorPath } : {}),
      };
      this.layoutOwner = options.origin;
      this.attachedCredentials = { origin: options.origin, token: options.token };
    } else {
      this.options = options;
      this.layoutOwner = "owned";
    }
  }
  private closeConnection() {
    this.unsubscribeBrowserControl?.();
    this.unsubscribeBrowserControl = undefined;
    this.localBrowserControlCapability = undefined;
    this.connection?.close();
  }
  static attach(options: {
    origin: string;
    token: string;
    localBrowserBinding?: LocalBrowserBindingOptions;
  }): RuntimeHost {
    return new RuntimeHost({ ...options, ownership: "attached" });
  }
  state(): DesktopState {
    return {
      ...this.status,
      browserControl:
        this.status.status === "ready" &&
        !this.localBrowserControlRevoked &&
        !this.providerLost &&
        !!this.browserHost &&
        !!this.browserIpc?.handshaken &&
        (this.options.ownership === "attached" || this.switchableBrowser
          ? !!this.localProvider && !this.localProvider.detached
          : !!this.localBrowserControlCapability)
          ? "native"
          : "readonly",
      ownership: this.options.ownership === "attached" ? "attached" : "owned",
      layoutOwner: this.layoutOwner,
      ...(this.connection?.identity ? { instanceId: this.connection.identity.instanceId } : {}),
    };
  }
  private connectionState = (state: ConnectionState) => {
    if (this.detached || this.lifecycleFailure || this.browserCleanupFailed || this.status.status === "stopping")
      return;
    if (state.phase === "connected") {
      if (!this.starting) this.setState({ status: "ready" });
    } else if (state.phase === "offline" || state.phase === "mismatch") {
      if (state.phase === "mismatch" && (this.options.ownership === "attached" || this.switchableBrowser))
        this.browserHost?.revoke?.();
      this.setState({ status: "failed", message: state.message ?? "服务连接需要核对。" });
    }
  };
  private async connect(origin: string, token: string, finalize = true) {
    this.connection = new ServerConnection({ origin, token, onState: this.connectionState });
    await this.connection.connect();
    const snapshot = await this.snapshot();
    this.layoutOwner =
      snapshot.dataId && /^[0-9a-f-]{36}$/i.test(snapshot.dataId)
        ? `data:${snapshot.dataId}`
        : this.options.ownership === "attached"
          ? `instance:${this.connection.identity!.instanceId}`
          : this.layoutOwner;
    this.connection.events(snapshot.sequence, (event) => this.emit("runtime-event", event));
    if (finalize) {
      this.starting = false;
      this.setState({ status: "ready" });
    }
  }

  async start(): Promise<void> {
    if (this.connection || this.starting || this.detached)
      throw new Error("服务连接不可重复启动，请建立新的明确连接。");
    if (this.options.ownership === "attached") return (this.attachedStartup = this.startAttached());
    if (this.child) throw new Error("本机服务不可重复启动，请重新启动应用。");
    let program: ReturnType<typeof ownedCommand>;
    try {
      program = ownedCommand(this.options);
    } catch (error) {
      this.setState({ status: "failed", message: error instanceof Error ? error.message : "本机服务启动参数无效。" });
      throw error;
    }
    for (const [name, value] of [
      ["CWB_CODEX_EXECUTABLE", this.options.codexExecutable],
      ["CWB_CLAUDE_EXECUTABLE", this.options.claudeExecutable],
    ])
      if (value !== undefined && (!value || !isAbsolute(value) || /[\0\r\n]/.test(value))) {
        const message = `请设置 ${name} 为引擎的绝对可执行路径。`;
        this.setState({ status: "failed", message });
        throw operationError(message, 400);
      }
    this.starting = true;
    const startupTimeout = this.options.startupTimeoutMs ?? 20_000;
    this.setState({ status: "starting" });
    const child = spawn(
      program.executable,
      [
        ...program.prefix,
        "--data-dir",
        this.options.dataDirectory,
        "--token-file",
        this.options.tokenFile,
        "--bind",
        "127.0.0.1",
        "--port",
        "0",
        ...(this.options.codexExecutable !== undefined ? ["--codex", this.options.codexExecutable] : []),
        ...(this.options.claudeExecutable !== undefined ? ["--claude", this.options.claudeExecutable] : []),
      ],
      {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        windowsHide: true,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: undefined,
          CWB_DESKTOP_BROWSER_IPC: this.switchableBrowser ? undefined : "1",
        },
      },
    );
    this.child = child;
    const browserIpc = this.switchableBrowser ? undefined : new BrowserIpcParent(child, this.options.browserHost);
    this.browserIpc = browserIpc;
    this.unsubscribeBrowserControl = this.options.browserHost?.onDisconnected(() => {
      this.localBrowserControlRevoked = true;
      this.localBrowserControlCapability = undefined;
    });
    child.once("disconnect", () => {
      if (this.child !== child) return;
      this.localBrowserControlCapability = undefined;
      browserIpc?.dispose();
      void this.cleanupBrowser().catch(() => {
        this.setState({ status: "failed", message: "浏览器宿主断线，资源停止未确认。" });
      });
    });
    child.once("exit", () => {
      if (this.child !== child) return;
      this.closeConnection();
      browserIpc?.dispose();
      void this.cleanupBrowser().catch(() => {
        this.setState({ status: "failed", message: "浏览器宿主资源停止未确认，请重试退出。" });
      });
      if (this.status.status !== "stopping")
        this.setState({ status: "failed", message: "本机服务已断开，请重新启动应用并核对未完成的执行。" });
    });
    try {
      const address = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(
              new Error(
                program.standalone
                  ? "本机服务启动超时。请检查独立服务程序与引擎安装。"
                  : "本机服务启动超时。请检查 Node 与引擎安装。",
              ),
            ),
          startupTimeout,
        );
        const failed = () => {
          clearTimeout(timer);
          reject(
            new Error(
              program.standalone
                ? "本机服务启动失败。请检查独立服务程序、引擎与数据目录。"
                : "本机服务启动失败。请检查系统 Node 版本、引擎与数据目录。",
            ),
          );
        };
        child.once("error", failed);
        child.once("exit", failed);
        child.on("message", (message) => {
          const value = message as {
            type?: string;
            address?: string;
            localBrowserControlCapability?: unknown;
            browserBindingDescriptorPath?: unknown;
          };
          if (this.child !== child || value.type !== "cwb.runtime.ready" || typeof value.address !== "string") return;
          if (!this.switchableBrowser && !browserIpc?.handshaken) {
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
          if (
            url.protocol !== "http:" ||
            url.hostname !== "127.0.0.1" ||
            url.username ||
            url.password ||
            url.pathname !== "/" ||
            url.search ||
            url.hash
          ) {
            failed();
            return;
          }
          if (this.options.browserHost && value.localBrowserControlCapability === undefined) {
            failed();
            return;
          }
          if (value.localBrowserControlCapability !== undefined) {
            if (
              !this.options.browserHost ||
              this.localBrowserControlRevoked ||
              typeof value.localBrowserControlCapability !== "string" ||
              !/^[A-Za-z0-9_-]{43}$/.test(value.localBrowserControlCapability)
            ) {
              failed();
              return;
            }
            this.localBrowserControlCapability = value.localBrowserControlCapability;
          }
          if (this.switchableBrowser) {
            const descriptor = value.browserBindingDescriptorPath;
            if (
              typeof descriptor === "string" &&
              isAbsolute(descriptor) &&
              dirname(descriptor) ===
                join(this.options.ownership === "attached" ? "" : this.options.dataDirectory, "browser-bindings")
            )
              this.ownedBindingDescriptor = descriptor;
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

  private async startAttached(): Promise<void> {
    if (this.options.ownership !== "attached") throw Error("Invalid connection ownership");
    this.starting = true;
    const credentials = this.attachedCredentials;
    this.attachedCredentials = undefined;
    try {
      if (!credentials) throw new Error("附着连接凭据已清除。");
      await this.connect(credentials.origin, credentials.token, false);
      const host = this.options.browserHost,
        descriptorPath = this.options.bindingDescriptorPath;
      if (host && descriptorPath) {
        await this.bindLocalBrowser(host, descriptorPath);
      }
      if (
        this.detached ||
        this.status.status === "stopping" ||
        this.lifecycleFailure ||
        this.connection!.getState().phase !== "connected"
      )
        throw Error("主 Server 连接在启动完成前已失效。");
      this.starting = false;
      this.setState({ status: "ready" });
    } catch (error) {
      this.starting = false;
      this.detachUnconfirmed ||= this.localBindingPrepared;
      if (this.localProvider?.detached) this.detachUnconfirmed = false;
      if (this.localProvider && !this.localProvider.detached) {
        try {
          await this.localProvider.detach();
          this.detachUnconfirmed = false;
        } catch {
          /* Preserve unknown binding for explicit stop verification. */
        }
      }
      this.browserHost?.revoke?.();
      let cleanupError: unknown;
      try {
        await this.cleanupBrowser();
      } catch (failure) {
        cleanupError = failure;
      }
      this.closeConnection();
      this.setState({ status: "failed", message: "无法核对独立Server或指定本机浏览器绑定，请检查连接与实例。" });
      if (cleanupError) throw new AggregateError([error, cleanupError], "启动失败且本机浏览器资源尚未确认关闭。");
      throw error;
    }
  }

  get ownedProcessRunning() {
    return !!this.child?.pid && this.child.exitCode === null && this.child.signalCode === null;
  }
  async retryConnection(): Promise<void> {
    if (!this.connection) throw operationError("原服务正在运行，连接信息尚未确认。", 409);
    if (this.lifecycleFailure) throw operationError("原服务停止结果需要核对。", 409);
    await this.connection.connect();
    this.setState({ status: "ready" });
  }
  get canProvideBrowser() {
    return (
      !!this.ownedBindingDescriptor || (this.options.ownership === "attached" && !!this.options.bindingDescriptorPath)
    );
  }
  async bindSelectedBrowser(host: DesktopBrowserHostPort, descriptor?: string): Promise<void> {
    const path = descriptor ?? this.ownedBindingDescriptor;
    if (!path || this.localProvider || this.status.status !== "ready")
      throw operationError("当前 Server 的可信本机浏览器绑定尚未就绪。", 409);
    try {
      await this.bindLocalBrowser(host, path);
    } catch (error) {
      this.detachUnconfirmed ||= this.localBindingPrepared && !this.localProvider;
      throw error;
    }
    this.setState({ ...this.status });
  }
  private async bindLocalBrowser(host: DesktopBrowserHostPort, descriptorPath: string) {
    this.boundBrowserHost = host;
    this.providerLost = false;
    this.localBrowserControlRevoked = false;
    this.localBrowserClosed = false;
    this.localBindingPrepared = false;
    this.browserCleanup = undefined;
    this.browserCleanupFailed = false;
    this.unsubscribeBrowserControl = host.onDisconnected(() => {
      this.localBrowserControlRevoked = true;
      this.setState({ ...this.status });
    });
    if (this.localBrowserControlRevoked) throw Error("本机浏览器宿主在绑定前已失效。");
    const client = await connectLocalBrowserProvider({
      descriptorPath,
      expectedRuntimeInstanceId: this.connection!.identity!.instanceId,
      hostInstanceId: host.instanceId,
      prepare: (channel) => {
        this.localBindingPrepared = true;
        const parent = new BrowserIpcParent(channel, host);
        this.browserIpc = parent;
        return () => parent.dispose();
      },
    });
    this.localProvider = client;
    this.unsubscribeLocalProvider = client.onDisconnected(() => {
      if (this.localProvider !== client) return;
      this.providerLost = true;
      if (!client.detached) {
        this.detachUnconfirmed = true;
        host.revoke?.();
      }
      this.setState({ ...this.status });
    });
    if (this.providerLost || this.localBrowserControlRevoked || !this.browserIpc?.handshaken || client.detached)
      throw Error("本机浏览器绑定在启动完成前已失效。");
  }
  async unbindSelectedBrowser(): Promise<void> {
    if (!this.boundBrowserHost) return;
    const client = this.localProvider;
    if (!client && this.detachUnconfirmed) {
      await this.cleanupBrowser();
      throw new LocalBrowserDetachError(true, undefined);
    }
    try {
      if (client && !client.detached) await client.detach();
    } catch (error) {
      this.detachUnconfirmed = true;
      throw new LocalBrowserDetachError(false, error);
    }
    this.detachUnconfirmed = false;
    this.unsubscribeLocalProvider?.();
    this.unsubscribeLocalProvider = undefined;
    this.unsubscribeBrowserControl?.();
    this.unsubscribeBrowserControl = undefined;
    this.browserIpc?.dispose();
    this.browserIpc = undefined;
    this.localProvider = undefined;
    if (this.browserCleanupFailed) {
      this.browserCleanup = undefined;
      this.browserCleanupFailed = false;
    }
    await this.cleanupBrowser();
    this.boundBrowserHost = undefined;
    this.setState({ ...this.status });
  }

  stop(): Promise<void> {
    this.localBrowserControlCapability = undefined;
    if (this.options.ownership === "attached") {
      if (this.browserCleanupFailed) {
        this.browserCleanup = undefined;
        this.browserCleanupFailed = false;
      }
      return (this.stopping ??= this.stopAttached().catch((error) => {
        this.stopping = undefined;
        throw error;
      }));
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
  private async stopAttached(): Promise<void> {
    this.attachedCredentials = undefined;
    this.setState({ status: "stopping" });
    await this.attachedStartup?.catch(() => undefined);
    let detachError: unknown;
    if (this.localProvider && !this.localProvider.detached) {
      try {
        await this.localProvider.detach();
        this.detachUnconfirmed = false;
      } catch (error) {
        detachError = error;
        this.detachUnconfirmed = true;
        this.browserHost?.revoke?.();
      }
    }
    try {
      await this.cleanupBrowser();
    } catch (error) {
      this.lifecycleFailure = true;
      this.setState({ status: "failed", message: "本机浏览器关闭未确认，请重试退出。" });
      throw new LocalBrowserDetachError(false, error);
    }
    if (detachError || this.detachUnconfirmed) {
      this.lifecycleFailure = true;
      this.setState({ status: "failed", message: "本机浏览器已关闭，独立 Server 解绑尚待核对。" });
      throw new LocalBrowserDetachError(true, detachError);
    }
    this.unsubscribeLocalProvider?.();
    this.unsubscribeLocalProvider = undefined;
    this.localProvider?.close();
    this.localProvider = undefined;
    this.detached = true;
    this.closeConnection();
    this.setState({ status: "failed", message: "客户端已断开；独立Server及其任务仍由服务端管理。" });
  }
  /** Explicit exit only: this releases client transports, never acknowledges Server detach. */
  async disconnectWithUnconfirmedBrowserDetach(): Promise<void> {
    if (
      this.options.ownership !== "attached" ||
      !this.browserHost ||
      !this.detachUnconfirmed ||
      !this.localBrowserClosed
    )
      throw Error("本机浏览器关闭尚未确认，不能仅断开退出。");
    this.unsubscribeLocalProvider?.();
    this.unsubscribeLocalProvider = undefined;
    this.localProvider?.close();
    this.localProvider = undefined;
    this.detached = true;
    this.closeConnection();
    // Repeated window-close cleanup must not retry Server detach after this explicit client-only exit.
    this.stopping = Promise.resolve();
    this.setState({ status: "failed", message: "客户端已断开；独立 Server 的浏览器解绑结果仍待核对。" });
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
      .then(() => this.browserHost?.close())
      .then(() => {
        this.localBrowserClosed = true;
      })
      .catch((error) => {
        this.browserCleanupFailed = true;
        throw error;
      }));
  }

  protected callBrowserControl<T>(path: string, body?: unknown): Promise<T> {
    if (this.options.ownership === "attached" || this.switchableBrowser) {
      const client = this.localProvider;
      if (
        this.status.status !== "ready" ||
        this.connection?.getState().phase !== "connected" ||
        !client ||
        client.detached ||
        this.providerLost ||
        this.localBrowserControlRevoked ||
        !this.browserIpc?.handshaken
      )
        return Promise.reject(operationError("浏览器人工操作仅允许当前可信本机提供者。", 403));
      const match =
        /^\/browsers\/agents\/([^/]+)\/(takeovers|review-confirmations|human-sessions\/control|takeovers\/([^/]+)\/finish|operations\/([^/]+)\/reconcile)$/.exec(
          path,
        );
      if (!match) return Promise.reject(operationError("不支持的本机浏览器操作。", 400));
      const agentId = decodeURIComponent(match[1]!);
      if (match[2] === "human-sessions/control") return client.manual<T>("human", { agentId, ...(body as object) });
      if (match[2] === "takeovers") return client.manual<T>("takeover", { agentId, ...(body as object) });
      if (match[2] === "review-confirmations") return client.manual<T>("review", { agentId, ...(body as object) });
      if (match[3])
        return client.manual<T>("finish", { agentId, takeoverId: decodeURIComponent(match[3]), ...(body as object) });
      return client.manual<T>("reconcile", { agentId, operationId: decodeURIComponent(match[4]!) });
    }
    if (
      !this.localBrowserControlCapability ||
      !this.browserIpc?.handshaken ||
      !this.child?.connected ||
      !this.connection
    )
      return Promise.reject(operationError("浏览器人工操作仅允许可信同机 Electron 宿主。", 403));
    return this.connection.postLocalBrowserControl<T>(path, body, this.localBrowserControlCapability);
  }
  protected async call<T>(method: string, path: string, body?: unknown): Promise<T> {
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
