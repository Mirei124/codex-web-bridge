import { canonicalServerOrigin } from "@cwb/runtime-core";
import { requestLocalServer } from "./local-http.js";
export { validateLocalSocketDirectory } from "./local-http.js";
export {
  defaultServerConnectionPaths,
  readLocalServerDescriptor,
  readServerDescriptor,
  readServerToken,
} from "./descriptor.js";
import type { RuntimeEventEnvelope, ServerIdentity } from "@cwb/runtime-core";
export type ConnectionState = {
  phase: "connecting" | "connected" | "offline" | "mismatch" | "closed";
  message?: string;
};
export class ConnectionError extends Error {
  declare readonly statusCode?: number;
  constructor(message: string, statusCode?: number) {
    super(message);
    if (statusCode !== undefined) this.statusCode = statusCode;
  }
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const uuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export function serverOrigin(value: string): string {
  try {
    return canonicalServerOrigin(value);
  } catch {
    throw new ConnectionError("Invalid Server HTTP or HTTPS origin", 400);
  }
}
function requestPath(value: string): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\#\x00-\x20]/.test(value))
    throw new ConnectionError("Invalid Server route", 400);
  const path = value.split("?")[0];
  let decoded = path;
  try {
    for (let i = 0; i < 3; i++) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    }
  } catch {
    throw new ConnectionError("Invalid Server route", 400);
  }
  if (
    /[\\?#\x00-\x20]/.test(decoded) ||
    decoded.split("/").some((part) => part === "." || part === "..") ||
    decoded.startsWith("//")
  )
    throw new ConnectionError("Invalid Server route", 400);
  return value;
}
function identity(value: unknown): ServerIdentity {
  if (
    !object(value) ||
    Object.keys(value).some((k) => !["protocolVersion", "instanceId", "role"].includes(k)) ||
    value.protocolVersion !== 1 ||
    !uuid(value.instanceId) ||
    !["primary", "worker"].includes(value.role as string)
  )
    throw new ConnectionError("Unsupported Server identity");
  return { protocolVersion: 1, instanceId: value.instanceId, role: value.role as ServerIdentity["role"] };
}
/** Trusted Node-side transport only. Never expose call(), origin or token through a renderer bridge. */
export class ServerConnection {
  private readonly origin: string;
  private readonly socketPath?: string;
  private token: string;
  private binding?: ServerIdentity;
  private state: ConnectionState = { phase: "offline" };
  private generation = 0;
  private readonly calls = new Set<AbortController>();
  private flight?: Promise<ServerIdentity>;
  private stream?: AbortController;
  private readonly onState?: (state: ConnectionState) => void;
  constructor(options: {
    origin: string;
    token: string;
    socketPath?: string;
    onState?: (state: ConnectionState) => void;
  }) {
    this.onState = options.onState;
    this.origin = serverOrigin(options.origin);
    this.socketPath = options.socketPath;
    if (typeof options.token !== "string" || !options.token || /[\s\x00-\x1f\x7f]/.test(options.token))
      throw new ConnectionError("Invalid Server credential", 400);
    this.token = options.token;
  }
  get identity(): ServerIdentity | undefined {
    return this.binding ? { ...this.binding } : undefined;
  }
  getState(): ConnectionState {
    return { ...this.state };
  }
  private set(state: ConnectionState) {
    this.state = state;
    this.onState?.({ ...state });
  }
  private assertOpen() {
    if (this.state.phase === "closed" || this.state.phase === "mismatch")
      throw new ConnectionError("Server connection is closed; create a new explicit connection", 409);
  }
  private check(generation: number) {
    if (this.generation !== generation || this.state.phase === "closed" || this.state.phase === "mismatch")
      throw new ConnectionError("Server connection changed; the original operation needs read-only review");
  }
  connect(): Promise<ServerIdentity> {
    try {
      this.assertOpen();
    } catch (error) {
      return Promise.reject(error);
    }
    if (this.flight) return this.flight;
    const generation = this.generation;
    this.set({ phase: "connecting" });
    const pending = (async () => {
      try {
        const value = identity(await this.fetchJson("GET", "/connection/identity", undefined, generation));
        this.check(generation);
        if (value.role !== "primary")
          throw new ConnectionError("This Server is a worker; connect explicitly to a primary Server", 409);
        if (this.binding && this.binding.instanceId !== value.instanceId) {
          this.mismatch();
          throw new ConnectionError("Server instance changed; reconnect explicitly", 409);
        }
        this.binding = value;
        this.set({ phase: "connected" });
        return { ...value };
      } catch (error) {
        if (generation === this.generation && this.state.phase !== "closed" && this.state.phase !== "mismatch")
          this.set({ phase: "offline", message: "Server identity could not be verified" });
        throw error;
      }
    })();
    this.flight = pending;
    void pending
      .finally(() => {
        if (this.flight === pending) this.flight = undefined;
      })
      .catch(() => {});
    return pending;
  }
  async call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
    this.assertOpen();
    if (!["GET", "POST", "DELETE"].includes(method)) throw new ConnectionError("Unsupported Server method", 400);
    requestPath(path);
    if (!this.binding || this.state.phase !== "connected")
      throw new ConnectionError("Verify the Server connection before sending an operation", 409);
    return this.fetchJson(method, path, body, this.generation) as Promise<T>;
  }
  /** This capability is issued only on an owned local IPC channel, never a descriptor. */
  async postLocalBrowserControl<T>(path: string, body: unknown, capability: string): Promise<T> {
    this.assertOpen();
    if (
      !(new URL(this.origin).protocol === "http:" && new URL(this.origin).hostname === "127.0.0.1") ||
      !/^[A-Za-z0-9_-]{43}$/.test(capability) ||
      !/^\/browsers\/agents\/[a-zA-Z0-9_-]{1,100}\/(?:takeovers(?:\/[a-zA-Z0-9_-]{1,100}\/finish)?|human-sessions\/control|review-confirmations|operations\/[a-zA-Z0-9_-]{1,100}\/reconcile)$/.test(
        path,
      )
    )
      throw new ConnectionError("Local browser control requires its owned IPC connection", 403);
    if (!this.binding || this.state.phase !== "connected")
      throw new ConnectionError("Verify the Server connection before browser control", 409);
    return this.fetchJson("POST", path, body, this.generation, capability) as Promise<T>;
  }
  private async response(
    method: string,
    path: string,
    body: unknown,
    generation: number,
    signal?: AbortSignal,
    localBrowserControlCapability?: string,
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    timer.unref();
    this.calls.add(controller);
    try {
      this.check(generation);
      const route = requestPath(path);
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const headers = {
        Authorization: `Bearer ${this.token}`,
        ...(localBrowserControlCapability ? { "x-cwb-local-browser-control": localBrowserControlCapability } : {}),
        ...(this.binding ? { "x-cwb-runtime-instance": this.binding.instanceId } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      };
      const requestSignal = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
      if (this.socketPath)
        return await requestLocalServer(this.socketPath, this.origin, route, method, headers, requestSignal, payload);
      return await fetch(this.origin + route, {
        method,
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        headers,
        ...(body === undefined ? {} : { body: payload }),
        signal: requestSignal,
      });
    } catch {
      this.check(generation);
      throw new ConnectionError(
        "Server transport outcome is unconfirmed; inspect the original operation before retrying",
      );
    } finally {
      clearTimeout(timer);
      this.calls.delete(controller);
    }
  }
  private async fetchJson(
    method: string,
    path: string,
    body: unknown,
    generation: number,
    localBrowserControlCapability?: string,
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    timer.unref();
    this.calls.add(controller);
    try {
      const response = await this.response(
        method,
        path,
        body,
        generation,
        controller.signal,
        localBrowserControlCapability,
      );
      let value: unknown;
      try {
        value = await response.json();
      } catch {
        this.check(generation);
        throw new ConnectionError("Server returned an unreadable operation result");
      }
      this.check(generation);
      if (!response.ok) {
        if (response.status === 409 && object(value) && value.code === "INSTANCE_MISMATCH") {
          this.mismatch();
          throw new ConnectionError("Server instance changed; no operation was applied", 409);
        }
        const message =
          object(value) && typeof value.message === "string" ? value.message : "Server operation was rejected";
        const safe = message.split(this.token).join("[redacted]");
        throw new ConnectionError(
          localBrowserControlCapability ? safe.split(localBrowserControlCapability).join("[redacted]") : safe,
          response.status,
        );
      }
      return value;
    } finally {
      clearTimeout(timer);
      this.calls.delete(controller);
    }
  }
  private mismatch() {
    this.generation++;
    this.stream?.abort();
    for (const controller of this.calls) controller.abort();
    this.set({ phase: "mismatch", message: "Server instance changed; reconnect explicitly" });
  }
  events(after: number, onEvent: (event: RuntimeEventEnvelope) => void): () => void {
    this.assertOpen();
    if (!this.binding || this.state.phase !== "connected" || !Number.isSafeInteger(after) || after < 0)
      throw new ConnectionError("Verify the Server before opening events", 409);
    this.stream?.abort();
    const stream = new AbortController();
    this.stream = stream;
    void this.readEvents(stream, after, onEvent);
    return () => {
      stream.abort();
      if (this.stream === stream) this.stream = undefined;
    };
  }
  private async readEvents(stream: AbortController, sequence: number, onEvent: (event: RuntimeEventEnvelope) => void) {
    while (!stream.signal.aborted && this.stream === stream) {
      const generation = this.generation;
      try {
        if (this.state.phase !== "connected") await this.connect();
        this.check(generation);
        if (stream.signal.aborted) break;
        const response = await this.response(
          "GET",
          `/events/stream?after=${sequence}`,
          undefined,
          generation,
          stream.signal,
        );
        if (response.status === 409) {
          const value = await response.json();
          if (object(value) && value.code === "INSTANCE_MISMATCH") {
            this.mismatch();
            break;
          }
        }
        if (!response.ok || !response.body) throw new ConnectionError("Server event stream unavailable");
        const reader = response.body.getReader(),
          decoder = new TextDecoder();
        let buffer = "";
        // Cancel the body directly: some fetch implementations do not wake an idle
        // reader promptly when only the request's abort dependency is cancelled.
        const cancel = () => {
          void reader.cancel().catch(() => {});
        };
        stream.signal.addEventListener("abort", cancel, { once: true });
        if (stream.signal.aborted) cancel();
        try {
          while (!stream.signal.aborted && this.stream === stream) {
            const part = await reader.read();
            this.check(generation);
            if (part.done) break;
            buffer = (buffer + decoder.decode(part.value, { stream: true })).replace(/\r\n/g, "\n");
            if (buffer.length > 8_000_000) throw new ConnectionError("Server event frame exceeds its bound");
            let end;
            while ((end = buffer.indexOf("\n\n")) >= 0) {
              const frame = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const data = frame
                .split("\n")
                .filter((line) => line.startsWith("data:"))
                .map((line) => line.slice(5).trimStart())
                .join("\n");
              if (!data) continue;
              const envelope: unknown = JSON.parse(data);
              if (
                !object(envelope) ||
                !Number.isSafeInteger(envelope.sequence) ||
                (envelope.sequence as number) < 1 ||
                !object(envelope.event) ||
                typeof envelope.event.type !== "string"
              )
                throw new ConnectionError("Invalid Server event frame");
              if ((envelope.sequence as number) <= sequence) continue;
              this.check(generation);
              if (stream.signal.aborted || this.stream !== stream) break;
              sequence = envelope.sequence as number;
              onEvent(envelope as unknown as RuntimeEventEnvelope);
            }
          }
        } finally {
          stream.signal.removeEventListener("abort", cancel);
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (!stream.signal.aborted && this.stream === stream)
          this.set({ phase: "offline", message: "Server event connection interrupted" });
      } catch {
        if (this.state.phase === "closed" || this.state.phase === "mismatch" || stream.signal.aborted) break;
        this.set({ phase: "offline", message: "Server event connection needs read-only verification" });
      }
      if (!stream.signal.aborted)
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            stream.signal.removeEventListener("abort", done);
            resolve();
          };
          const timer = setTimeout(done, 500);
          timer.unref();
          stream.signal.addEventListener("abort", done, { once: true });
          if (stream.signal.aborted) done();
        });
    }
  }
  close() {
    if (this.state.phase === "closed") return;
    this.generation++;
    this.stream?.abort();
    this.stream = undefined;
    for (const controller of this.calls) controller.abort();
    this.token = "";
    this.set({ phase: "closed" });
  }
}
