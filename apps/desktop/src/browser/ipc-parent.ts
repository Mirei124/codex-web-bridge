import { isBrowserIpc, type BrowserIpcMessage } from "@cwb/runtime-core";
import type { DesktopBrowserHostPort } from "./host-controller.js";
export interface BrowserParentChannel {
  readonly connected: boolean;
  send(message: BrowserIpcMessage, callback: (error: Error | null) => void): unknown;
  on(event: "message", listener: (message: unknown) => void): unknown;
  removeListener(event: "message", listener: (message: unknown) => void): unknown;
}
/** Each instance belongs to exactly one spawned child. Not registered with ipcMain or preload. */
export class BrowserIpcParent {
  private runtime?: string;
  private closed = false;
  private active = 0;
  private unsubscribe?: () => void;
  constructor(
    private readonly channel: BrowserParentChannel,
    private readonly host?: DesktopBrowserHostPort,
  ) {
    channel.on("message", this.message);
    this.unsubscribe = host?.onDisconnected(() => {
      if (this.runtime)
        this.send({
          type: "cwb.browser.disconnected",
          version: 1,
          runtimeInstanceId: this.runtime,
          hostInstanceId: host.instanceId,
        });
    });
  }
  get handshaken(): boolean {
    return !!this.runtime && !this.closed;
  }
  dispose(): void {
    this.closed = true;
    this.channel.removeListener("message", this.message);
    this.unsubscribe?.();
  }
  private send(message: BrowserIpcMessage): void {
    if (!this.closed && this.channel.connected)
      try {
        this.channel.send(message, () => undefined);
      } catch {
        /* Child loss is handled by RuntimeHost cleanup; never escape an event callback. */
      }
  }
  private readonly message = (value: unknown) => {
    if (this.closed || !isBrowserIpc(value)) return;
    if (value.type === "cwb.browser.hello") {
      if (this.runtime && this.runtime !== value.runtimeInstanceId) return;
      try {
        this.host?.bind(value.runtimeInstanceId);
      } catch {
        return;
      }
      this.runtime = value.runtimeInstanceId;
      this.send({
        type: "cwb.browser.ready",
        version: 1,
        runtimeInstanceId: this.runtime,
        available: !!this.host,
        ...(this.host ? { hostInstanceId: this.host.instanceId } : {}),
      });
      return;
    }
    if (
      value.type !== "cwb.browser.request" ||
      !this.host ||
      value.runtimeInstanceId !== this.runtime ||
      value.hostInstanceId !== this.host.instanceId ||
      this.active >= 32
    )
      return;
    this.active++;
    const operation = Promise.resolve().then(() =>
      value.method === "close" ? this.host!.close().then(() => undefined) : this.host![value.method](value.request!),
    );
    void operation
      .then(
        (receipt) =>
          this.send({
            type: "cwb.browser.result",
            version: 1,
            runtimeInstanceId: value.runtimeInstanceId,
            hostInstanceId: value.hostInstanceId,
            id: value.id,
            ok: true,
            ...(receipt ? { receipt } : {}),
          }),
        () =>
          this.send({
            type: "cwb.browser.result",
            version: 1,
            runtimeInstanceId: value.runtimeInstanceId,
            hostInstanceId: value.hostInstanceId,
            id: value.id,
            ok: false,
          }),
      )
      .finally(() => {
        this.active--;
      });
  };
}
