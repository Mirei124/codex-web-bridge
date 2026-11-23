import { ServerConnection, type ConnectionState } from "@cwb/server-connection";
import { WorkbenchApiClient } from "@cwb/workbench-host";
import type { DesktopState } from "@cwb/desktop-contracts";
/** Owns a client connection only; there is deliberately no Server stop operation. */
export class DashboardHost extends WorkbenchApiClient {
  private connection: ServerConnection;
  private status: DesktopState = { status: "starting", ownership: "attached" };
  constructor(origin: string, token: string, socketPath?: string) {
    super();
    this.setMaxListeners(70); // At most 32 sessions, two disposable authorization listeners each.
    this.connection = new ServerConnection({ origin, token, socketPath, onState: (state) => this.changed(state) });
  }
  private changed(state: ConnectionState) {
    if (state.phase === "connected")
      this.status = { status: "ready", ownership: "attached", instanceId: this.connection.identity!.instanceId };
    else if (state.phase !== "connecting")
      this.status = { ...this.status, status: "failed", message: state.message ?? "主 Server 连接需要核对。" };
    this.emit("state", this.state());
  }
  state(): DesktopState {
    return { ...this.status, browserControl: "readonly" };
  }
  async start() {
    await this.connection.connect();
    return await this.snapshot();
  }
  watch(sequence: number) {
    return this.connection.events(sequence, (event) => this.emit("runtime-event", event));
  }
  protected call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (method !== "GET" && method !== "POST" && method !== "DELETE") throw Error("Unsupported fixed service method");
    return this.connection.call<T>(method, path, body);
  }
  close() {
    this.connection.close();
  }
}
