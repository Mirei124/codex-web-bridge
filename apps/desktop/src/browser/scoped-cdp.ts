import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { BrowserHostError, browserUrl } from "./commands.js";

export interface PageDebugger {
  attach(version: string): void;
  detach(): void;
  isAttached(): boolean;
  sendCommand(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  on(event: "message", listener: DebugMessage): unknown;
  on(event: "detach", listener: () => void): unknown;
  removeListener(event: "message", listener: DebugMessage): unknown;
  removeListener(event: "detach", listener: () => void): unknown;
}
type DebugMessage = (event: unknown, method: string, params: Record<string, unknown>, sessionId?: string) => void;
type Child = { sessionId: string; parent: string; targetId: string; event: Record<string, unknown> };
const maxBytes = 2 * 1024 * 1024;
const domains = new Set(["Page", "Runtime", "Network", "DOM", "Accessibility", "Input", "WebMCP"]);

/** A private transport for exactly one debugger and its observed descendant sessions. */
export class ScopedCdp {
  readonly generation = randomUUID();
  private readonly secret = randomBytes(32).toString("hex");
  private readonly rootSession = randomUUID();
  private readonly children = new Map<string, Child>();
  private readonly tasks = new Set<Promise<void>>();
  private server?: Server;
  private sockets = new WebSocketServer({ noServer: true, maxPayload: maxBytes });
  private socket?: WebSocket;
  private target?: Record<string, unknown>;
  private version?: Record<string, unknown>;
  private active = false;
  private fenced = false;
  private listening = false;
  private closed = false;
  private url?: string;
  private failure?: Error;

  constructor(private readonly debugger_: PageDebugger) {}

  get endpoint(): string {
    this.assertLive();
    if (!this.url) throw new BrowserHostError("浏览器连接尚未就绪。");
    return this.url;
  }
  get targetId(): string {
    return String(this.target?.targetId ?? "");
  }
  get isFenced(): boolean {
    return this.fenced;
  }

  async start(): Promise<void> {
    if (this.listening || this.closed || this.fenced) throw new BrowserHostError("浏览器连接不可重复启动。");
    try {
      this.debugger_.attach("1.3");
      const reply = (await bounded(this.debugger_.sendCommand("Target.getTargetInfo"), 5000, "网页身份核对超时。")) as {
        targetInfo?: Record<string, unknown>;
      };
      this.assertLive();
      if (!reply.targetInfo || typeof reply.targetInfo.targetId !== "string" || reply.targetInfo.type !== "page")
        throw new BrowserHostError("无法确认内嵌网页身份。");
      this.target = reply.targetInfo;
      const version = (await bounded(
        this.debugger_.sendCommand("Browser.getVersion"),
        5000,
        "网页版本核对超时。",
      )) as Record<string, unknown>;
      this.assertLive();
      if (
        typeof version.product !== "string" ||
        typeof version.protocolVersion !== "string" ||
        version.product.length > 256
      )
        throw new BrowserHostError("无法确认网页引擎版本。");
      this.version = version;
      this.debugger_.on("message", this.onMessage);
      this.debugger_.on("detach", this.onDetach);
      this.server = createServer((_req, res) => {
        res.writeHead(404);
        res.end();
      });
      this.server.on("upgrade", (req, socket, head) => {
        if (
          this.fenced ||
          req.url !== `/browser/${this.secret}` ||
          req.headers.origin ||
          req.headers.host !== `127.0.0.1:${(this.server!.address() as { port: number }).port}` ||
          (this.active && this.socket && this.socket.readyState !== WebSocket.CLOSED)
        ) {
          socket.destroy();
          return;
        }
        this.sockets.handleUpgrade(req, socket, head, (ws) => {
          // Native --cdp URL connect URL can replace its initial connection.
          // Replacement is allowed only during the explicit priming phase.
          if (this.socket) this.socket.terminate();
          this.socket = ws;
          ws.on("error", () => this.fence(new BrowserHostError("浏览器连接中断。", "unknown")));
          ws.on("message", (raw) => {
            if (this.tasks.size >= 32) {
              this.fence(new BrowserHostError("网页在途请求过多。", "unknown"));
              return;
            }
            const task = this.receive(ws, raw.toString());
            this.tasks.add(task);
            void task.finally(() => this.tasks.delete(task));
          });
          ws.on("close", () => {
            if (this.socket !== ws) return;
            this.socket = undefined;
            if (this.active && !this.fenced)
              this.fence(new BrowserHostError("网页连接已断开，请建立新的操作代次。", "unknown"));
          });
        });
      });
      await new Promise<void>((resolve, reject) => {
        this.server!.once("error", reject);
        this.server!.listen(0, "127.0.0.1", () => {
          this.server!.removeListener("error", reject);
          if (this.fenced || this.closed) {
            this.server!.close(() => reject(new BrowserHostError("浏览器启动已取消。")));
            return;
          }
          resolve();
        });
      });
      this.assertLive();
      this.listening = true;
      this.server.on("error", () => this.fence(new BrowserHostError("浏览器传输服务失败。", "unknown")));
      this.url = `ws://127.0.0.1:${(this.server.address() as { port: number }).port}/browser/${this.secret}`;
    } catch (error) {
      this.fence();
      await this.close().catch(() => undefined); // rollback only; preserve original cause
      throw error;
    }
  }

  /** Driver calls this only after the explicit CLI connect response has completed. */
  activate(generation: string): void {
    this.assertGeneration(generation);
    if (this.active) return;
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) throw new BrowserHostError("浏览器连接尚未建立。");
    this.active = true;
    for (const child of this.children.values()) this.emit("Target.attachedToTarget", child.event, child.parent);
  }
  assertGeneration(generation: string): void {
    this.assertLive();
    if (generation !== this.generation) throw new BrowserHostError("浏览器操作代次已失效。");
  }
  fence(error?: Error): void {
    this.fenced = true;
    this.active = false;
    this.failure ??= error;
    for (const socket of this.sockets.clients) socket.terminate();
    this.children.clear();
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.fence();
    // In-flight debugger requests can include a page promise. Detach settles them;
    // it does not undo page effects or stop the site's own scheduled JavaScript.
    if (this.debugger_.isAttached()) this.debugger_.detach();
    this.debugger_.removeListener("message", this.onMessage);
    this.debugger_.removeListener("detach", this.onDetach);
    await bounded(Promise.all([...this.tasks]), 3000, "浏览器请求尚未收尾。");
    if (this.server?.listening) {
      this.server.closeAllConnections();
      await bounded(
        new Promise<void>((resolve, reject) => this.server!.close((error) => (error ? reject(error) : resolve()))),
        3000,
        "浏览器传输尚未关闭。",
      );
    }
    this.sockets.close();
    this.closed = true;
  }
  private assertLive(): void {
    if (this.fenced || this.closed || this.failure) throw new BrowserHostError("浏览器连接已封闭，不能继续操作。");
  }
  private readonly onDetach = () => this.fence(new BrowserHostError("网页调试连接已断开。", "unknown"));
  private readonly onMessage: DebugMessage = (_event, method, params, parentSession) => {
    if (this.fenced) return;
    const parent = parentSession || this.rootSession;
    if (parent !== this.rootSession && !this.children.has(parent)) return;
    if (method === "Target.attachedToTarget") {
      const target = params.targetInfo as Record<string, unknown> | undefined;
      if (typeof params.sessionId !== "string" || !target || typeof target.targetId !== "string") {
        this.fence(new BrowserHostError("网页附属目标身份无效。"));
        return;
      }
      if (!["iframe", "worker"].includes(String(target.type))) {
        this.fence(new BrowserHostError("网页创建了不支持的附属目标。"));
        return;
      }
      if (this.children.size >= 64 || Buffer.byteLength(JSON.stringify(params)) > 65536) {
        this.fence(new BrowserHostError("网页附属目标过多或信息过长。"));
        return;
      }
      this.children.set(params.sessionId, {
        sessionId: params.sessionId,
        parent,
        targetId: target.targetId,
        event: params,
      });
      if (!this.active) return;
    }
    if (method === "Target.detachedFromTarget" && typeof params.sessionId === "string") {
      this.dropChild(params.sessionId);
      if (!this.active) return;
    }
    if (!this.active && method.startsWith("Target.")) return;
    this.emit(method, params, parent);
  };
  private dropChild(sessionId: string): void {
    this.children.delete(sessionId);
    for (const child of [...this.children.values()]) if (child.parent === sessionId) this.dropChild(child.sessionId);
  }
  private emit(method: string, params: Record<string, unknown>, sessionId?: string): void {
    this.send(this.socket, { method, params, ...(sessionId ? { sessionId } : {}) });
  }
  private send(socket: WebSocket | undefined, value: unknown): void {
    if (!socket || socket.readyState !== WebSocket.OPEN || this.fenced) return;
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized) > maxBytes || socket.bufferedAmount > maxBytes) {
      this.fence(new BrowserHostError("网页传输超过大小限制。", "unknown"));
      return;
    }
    socket.send(serialized, (error) => {
      if (error) this.fence(new BrowserHostError("网页传输失败。", "unknown"));
    });
  }
  private async receive(socket: WebSocket, raw: string): Promise<void> {
    let message: { id?: unknown; method?: unknown; params?: Record<string, unknown>; sessionId?: unknown } = {};
    try {
      this.assertLive();
      message = JSON.parse(raw);
      if (
        !Number.isSafeInteger(message.id) ||
        typeof message.method !== "string" ||
        (message.params !== undefined &&
          (!message.params || typeof message.params !== "object" || Array.isArray(message.params)))
      )
        throw new BrowserHostError("浏览器协议请求无效。");
      const session = message.sessionId;
      if (
        session !== undefined &&
        session !== this.rootSession &&
        (typeof session !== "string" || !this.children.has(session))
      )
        throw new BrowserHostError("拒绝访问其他网页会话。");
      const result = await this.command(
        message.method,
        message.params ?? {},
        typeof session === "string" ? session : undefined,
      );
      this.send(socket, { id: message.id, result, ...(session ? { sessionId: session } : {}) });
    } catch {
      // CDP error text is intentionally constant: page/transport exceptions may contain URL credentials.
      this.send(socket, {
        id: message.id,
        error: { code: -32000, message: "Scoped browser command rejected" },
        ...(message.sessionId ? { sessionId: message.sessionId } : {}),
      });
    }
  }
  private async command(method: string, params: Record<string, unknown>, session?: string): Promise<unknown> {
    this.assertLive();
    if (method === "Browser.getVersion") return this.version;
    if (method === "Browser.getBrowserContexts") return { browserContextIds: [this.generation] };
    if (method === "Target.getTargets") return { targetInfos: [{ ...this.target, browserContextId: this.generation }] };
    if (method === "Target.attachToTarget") {
      if (params.targetId !== this.targetId || session !== undefined) throw new BrowserHostError("拒绝其他网页目标。");
      this.emit("Target.attachedToTarget", {
        sessionId: this.rootSession,
        targetInfo: this.target,
        waitingForDebugger: false,
      });
      return { sessionId: this.rootSession };
    }
    if (method === "Target.setDiscoverTargets" || method === "Browser.setDownloadBehavior") return {};
    if (method === "Target.setAutoAttach") {
      if (!session) return {};
      return this.debugger_.sendCommand(
        method,
        { autoAttach: true, flatten: true, waitForDebuggerOnStart: true },
        session === this.rootSession ? undefined : session,
      );
    }
    if (
      method.startsWith("Target.") ||
      method.startsWith("Browser.") ||
      !session ||
      (!domains.has(method.split(".")[0]!) && method !== "Emulation.setFocusEmulationEnabled") ||
      [
        "DOM.setFileInputFiles",
        "Page.setWebLifecycleState",
        "Page.crash",
        "Page.close",
        "Page.handleJavaScriptDialog",
      ].includes(method)
    )
      throw new BrowserHostError("不支持此网页控制命令。");
    // The main host owns activation for the current generation. CLI setup cannot clear it.
    if (method === "Emulation.setFocusEmulationEnabled") {
      if (Object.keys(params).length !== 1 || typeof params.enabled !== "boolean")
        throw new BrowserHostError("网页激活参数无效。");
      this.assertLive();
      return {};
    }
    // Background pages must not steal workbench focus through the automation client.
    if (method === "Page.bringToFront") return {};
    if (method === "Page.navigate") browserUrl(String(params.url));
    if (method === "Page.setInterceptFileChooserDialog") params = { enabled: true };
    // Recheck immediately before handing the command to the owned debugger.
    this.assertLive();
    return this.debugger_.sendCommand(method, params, session === this.rootSession ? undefined : session);
  }
}

export async function bounded<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new BrowserHostError(message, "unknown")), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
