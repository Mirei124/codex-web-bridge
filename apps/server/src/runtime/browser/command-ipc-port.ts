import { randomUUID } from "node:crypto";
import {
  isBrowserCommandIpc,
  browserCommandReceiptMatches,
  type BrowserCommandIpc,
  type BrowserCommandRequest,
  type BrowserCommandReceipt,
} from "@cwb/runtime-core";
interface Channel {
  readonly connected?: boolean;
  send?(message: BrowserCommandIpc, callback: (error: Error | null) => void): unknown;
  on(event: "message" | "disconnect", listener: (...values: any[]) => void): unknown;
  removeListener(event: "message" | "disconnect", listener: (...values: any[]) => void): unknown;
}
/** One owned pipe and runtime/host pair. Does not participate in control close proofs. */
export class BrowserCommandIpcClient {
  private closed = false;
  private pending = new Map<
    string,
    {
      request: BrowserCommandRequest;
      resolve(value: BrowserCommandReceipt): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  constructor(
    private readonly channel: Channel,
    private readonly runtime: string,
    private readonly host: string,
    private readonly allowed: (inspect: boolean) => boolean,
    private readonly timeout: number,
  ) {
    channel.on("message", this.message);
    channel.on("disconnect", this.disconnected);
  }
  call(method: "run" | "inspect", request: BrowserCommandRequest): Promise<BrowserCommandReceipt> {
    const message: BrowserCommandIpc = {
      type: "cwb.browser.command.request",
      version: 1,
      id: randomUUID(),
      runtimeInstanceId: this.runtime,
      hostInstanceId: this.host,
      method,
      request,
    };
    if (
      this.closed ||
      !this.channel.connected ||
      !this.allowed(method === "inspect") ||
      !isBrowserCommandIpc(message) ||
      this.pending.size >= 32
    )
      return Promise.reject(Error("Browser command pipe unavailable or request invalid"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(message.id);
        reject(Error("Browser command outcome unknown: acknowledgement timed out"));
      }, this.timeout);
      this.pending.set(message.id, { request: structuredClone(request), resolve, reject, timer });
      try {
        this.channel.send!(message, (error) => {
          if (error) this.disconnected();
        });
      } catch {
        this.disconnected();
      }
    });
  }
  revoke(): void {
    this.rejectPending();
  }
  private rejectPending(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(Error("Browser command outcome unknown: pipe revoked"));
    }
    this.pending.clear();
  }
  private readonly disconnected = (): void => {
    this.closed = true;
    this.rejectPending();
  };
  private readonly message = (value: unknown): void => {
    if (
      this.closed ||
      !isBrowserCommandIpc(value) ||
      value.type !== "cwb.browser.command.result" ||
      value.runtimeInstanceId !== this.runtime ||
      value.hostInstanceId !== this.host
    )
      return;
    const entry = this.pending.get(value.id);
    if (!entry) return;
    this.pending.delete(value.id);
    clearTimeout(entry.timer);
    if (!value.ok || !value.receipt || !browserCommandReceiptMatches(entry.request, value.receipt)) {
      entry.reject(Error("Browser command result requires read-only inspection"));
      return;
    }
    entry.resolve(value.receipt);
  };
  dispose(): void {
    this.disconnected();
    this.channel.removeListener("message", this.message);
    this.channel.removeListener("disconnect", this.disconnected);
  }
}
