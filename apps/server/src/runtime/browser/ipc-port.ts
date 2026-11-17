import { BrowserCommandIpcClient } from "./command-ipc-port.js";
import { randomUUID } from "node:crypto";
import type {
  BrowserControlRequest,
  BrowserHumanRequest,
  BrowserHumanReceipt,
  BrowserControlReceipt,
  BrowserCommandHostPort,
  BrowserCommandRequest,
  BrowserCommandReceipt,
  BrowserCommandIpc,
  BrowserIpcMessage,
  BrowserIpcMethod,
} from "@cwb/runtime-core";
import { isBrowserIpc } from "@cwb/runtime-core";
export interface BrowserIpcChannel {
  readonly connected?: boolean;
  send?(message: BrowserIpcMessage | BrowserCommandIpc, callback: (error: Error | null) => void): boolean | void;
  on(event: "message" | "disconnect", listener: (...args: any[]) => void): unknown;
  removeListener(event: "message" | "disconnect", listener: (...args: any[]) => void): unknown;
}
/** Child side. Only the inherited owned-parent pipe is accepted, never an HTTP host registration. */
export class IpcBrowserHost implements BrowserCommandHostPort {
  readonly human?: (request: BrowserHumanRequest, inspect: boolean) => Promise<BrowserHumanReceipt>;
  private online = true;
  private revoked = false;
  private pending = new Map<
    string,
    {
      resolve(value?: BrowserControlReceipt | BrowserHumanReceipt): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
      request?: BrowserControlRequest | BrowserHumanRequest;
    }
  >();
  private commands: BrowserCommandIpcClient;
  private listeners = new Set<() => void>();
  private constructor(
    private readonly channel: BrowserIpcChannel,
    readonly instanceId: string,
    private readonly runtimeInstanceId: string,
    private readonly timeoutMs: number,
    commandTimeoutMs: number,
    humanAvailable = false,
  ) {
    if (humanAvailable) this.human = (request, inspect) => this.humanControl(request, inspect);
    this.commands = new BrowserCommandIpcClient(
      channel,
      runtimeInstanceId,
      instanceId,
      (inspect) => this.online && (!this.revoked || inspect),
      commandTimeoutMs,
    );
    channel.on("message", this.message);
    channel.on("disconnect", this.disconnect);
  }
  static async connect(
    channel: BrowserIpcChannel,
    runtimeInstanceId: string,
    timeoutMs = 10000,
    commandTimeoutMs = 25000,
  ): Promise<IpcBrowserHost | undefined> {
    if (!channel.connected || !channel.send) throw new Error("Desktop browser IPC is not connected");
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        channel.removeListener("message", message);
        channel.removeListener("disconnect", disconnected);
      };
      const disconnected = () => {
        cleanup();
        reject(new Error("Desktop browser IPC disconnected during startup"));
      };
      const message = (value: unknown) => {
        if (!isBrowserIpc(value) || value.type !== "cwb.browser.ready" || value.runtimeInstanceId !== runtimeInstanceId)
          return;
        cleanup();
        resolve(
          value.available
            ? new IpcBrowserHost(
                channel,
                value.hostInstanceId!,
                runtimeInstanceId,
                timeoutMs,
                commandTimeoutMs,
                value.humanAvailable === true,
              )
            : undefined,
        );
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Desktop browser handshake timed out"));
      }, timeoutMs);
      // Install listeners before hello: ready can arrive synchronously in a local channel.
      channel.on("message", message);
      channel.on("disconnect", disconnected);
      try {
        channel.send!({ type: "cwb.browser.hello", version: 1, runtimeInstanceId }, (error) => {
          if (error) disconnected();
        });
      } catch {
        disconnected();
      }
    });
  }
  get canCloseDisconnected(): boolean {
    return this.online && this.channel.connected === true;
  }
  onDisconnected(listener: () => void): () => void {
    this.listeners.add(listener);
    if (!this.online || this.revoked) listener();
    return () => this.listeners.delete(listener);
  }
  runCommand(request: BrowserCommandRequest): Promise<BrowserCommandReceipt> {
    return this.commands.call("run", request);
  }
  inspectCommand(request: BrowserCommandRequest): Promise<BrowserCommandReceipt> {
    return this.commands.call("inspect", request);
  }
  grant(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    return this.control("grant", request);
  }
  fence(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    return this.control("fence", request);
  }
  finish(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    return this.control("finish", request);
  }
  inspect(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    return this.control("inspect", request);
  }
  private async control(method: BrowserIpcMethod, request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    const result = await this.call(method, request);
    if (!result) throw new Error("Browser host omitted its receipt");
    return result as BrowserControlReceipt;
  }
  private async humanControl(request: BrowserHumanRequest, inspect: boolean): Promise<BrowserHumanReceipt> {
    const result = await this.call(inspect ? "human-inspect" : "human", request);
    if (!result) throw Error("Browser host omitted its human receipt");
    return result as BrowserHumanReceipt;
  }
  async close(): Promise<void> {
    await this.call("close");
    this.commands.revoke(); // A confirmed host close seals pending command effects; never alter the control proof path.
  }
  dispose(): void {
    this.commands.dispose();
    this.listeners.clear();
    this.disconnect();
    this.channel.removeListener("message", this.message);
    this.channel.removeListener("disconnect", this.disconnect);
  }
  private call(
    method: BrowserIpcMethod,
    request?: BrowserControlRequest | BrowserHumanRequest,
  ): Promise<BrowserControlReceipt | BrowserHumanReceipt | undefined> {
    const id = randomUUID();
    const message: BrowserIpcMessage = {
      type: "cwb.browser.request",
      version: 1,
      runtimeInstanceId: this.runtimeInstanceId,
      hostInstanceId: this.instanceId,
      id,
      method,
      ...(request ? { request } : {}),
    };
    if (!isBrowserIpc(message)) return Promise.reject(new Error("Invalid browser control identity"));
    if (
      !this.online ||
      !this.channel.connected ||
      (this.revoked && !["close", "inspect", "human-inspect"].includes(method)) ||
      this.pending.size >= 32
    )
      return Promise.reject(new Error("Browser parent IPC unavailable or busy"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Browser control outcome unknown: parent acknowledgement timed out"));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, request });
      try {
        this.channel.send!(message, (error) => {
          if (error) this.disconnect();
        });
      } catch {
        this.disconnect();
      }
    });
  }
  private readonly message = (value: unknown) => {
    if (
      !isBrowserIpc(value) ||
      value.runtimeInstanceId !== this.runtimeInstanceId ||
      !("hostInstanceId" in value) ||
      value.hostInstanceId !== this.instanceId
    )
      return;
    if (value.type === "cwb.browser.disconnected") {
      this.revoke();
      return;
    }
    if (value.type !== "cwb.browser.result") return;
    const pending = this.pending.get(value.id);
    if (!pending) return;
    this.pending.delete(value.id);
    clearTimeout(pending.timer);
    if (!value.ok || !!pending.request !== !!value.receipt) {
      pending.reject(new Error("Browser control result requires read-only reconciliation"));
      return;
    }
    if (pending.request && value.receipt) {
      const { state: _state, generation, ...identity } = value.receipt as BrowserControlReceipt;
      const expected = { ...pending.request };
      delete (expected as { generation?: string }).generation;
      if (
        JSON.stringify(identity) !== JSON.stringify(expected) ||
        ("generation" in pending.request &&
          pending.request.generation !== undefined &&
          generation !== pending.request.generation)
      ) {
        pending.reject(new Error("Browser host receipt identity mismatch"));
        return;
      }
    }
    pending.resolve(value.receipt);
  };
  private revoke(error = new Error("Browser control revoked; outcome unknown")): void {
    if (this.revoked) return;
    this.revoked = true;
    this.commands.revoke();
    for (const [id, entry] of this.pending) {
      // A still-connected original pipe may finish a strict close proof, even during logical revocation.
      if (!entry.request) continue;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(error);
    }
    for (const listener of this.listeners) listener();
  }
  private readonly disconnect = () => {
    if (!this.online) return;
    this.online = false;
    this.revoke(new Error("Browser parent IPC disconnected; outcome unknown"));
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error("Browser parent IPC disconnected; outcome unknown"));
    }
    this.pending.clear();
  };
}
