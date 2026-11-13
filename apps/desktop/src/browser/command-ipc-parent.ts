import { isBrowserCommandIpc, type BrowserCommandIpc, type BrowserCommandHostPort } from "@cwb/runtime-core";
interface Channel {
  readonly connected: boolean;
  send(value: BrowserCommandIpc, callback: (error: Error | null) => void): unknown;
  on(event: "message", listener: (value: unknown) => void): unknown;
  removeListener(event: "message", listener: (value: unknown) => void): unknown;
}
/** Dedicated command/image envelopes; control stop acknowledgements remain on their existing path. */
export class BrowserCommandIpcParent {
  private active = 0;
  private closed = false;
  constructor(
    private readonly channel: Channel,
    private readonly host: BrowserCommandHostPort | undefined,
    private readonly bound: (runtime: string, host: string) => boolean,
  ) {
    channel.on("message", this.message);
  }
  dispose(): void {
    this.closed = true;
    this.channel.removeListener("message", this.message);
  }
  private send(value: BrowserCommandIpc): void {
    if (!this.closed && this.channel.connected && isBrowserCommandIpc(value))
      try {
        this.channel.send(value, () => undefined);
      } catch {
        /* Lost pipe is never a success proof. */
      }
  }
  private readonly message = (value: unknown): void => {
    if (
      this.closed ||
      !isBrowserCommandIpc(value) ||
      value.type !== "cwb.browser.command.request" ||
      !this.host ||
      !this.bound(value.runtimeInstanceId, value.hostInstanceId) ||
      this.active >= 32
    )
      return;
    this.active++;
    void Promise.resolve()
      .then(() =>
        value.method === "run" ? this.host!.runCommand(value.request) : this.host!.inspectCommand(value.request),
      )
      .then(
        (receipt) =>
          this.send({
            type: "cwb.browser.command.result",
            version: 1,
            id: value.id,
            runtimeInstanceId: value.runtimeInstanceId,
            hostInstanceId: value.hostInstanceId,
            ok: true,
            receipt,
          }),
        () =>
          this.send({
            type: "cwb.browser.command.result",
            version: 1,
            id: value.id,
            runtimeInstanceId: value.runtimeInstanceId,
            hostInstanceId: value.hostInstanceId,
            ok: false,
          }),
      )
      .finally(() => {
        this.active--;
      });
  };
}
