import { notifyNativeDirectory } from "./native-directory-events";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import {
  isNativeBridgeCapability,
  nativeSessionReadOnly,
  sameNativeSessionIdentity,
  isNativeSessionResponse,
  type NativeBridgeCapability,
  type NativeBridgeFailure,
  type NativeSessionBridgeResult,
  type NativeSessionIdentity,
  type NativeSessionRequest,
  type NativeSessionResponse,
  type NativeWireState,
  type NativeSessionCacheView,
  type NativeSessionCacheTarget,
} from "@cwb/runtime-core";

type ReadableHistory = NativeWireState | NativeSessionCacheView;
const offline = (): NativeBridgeFailure => ({ state: "offline", message: "设备离线，请重连后核对。" });

/** One window owns this in-memory view. Disposing the window releases all known leases. */
export class NativeSessionsClient {
  private capability?: NativeBridgeCapability;
  private lastIdentity?: NativeSessionIdentity;
  private readonly historyReads = new Map<string, number>();
  private nextRead = 0;
  private generation = 0;
  private disposed = false;
  private readonly histories = new Map<string, ReadableHistory>();
  private readonly leases = new Map<string, NativeSessionRequest<"close">>();

  constructor(
    private readonly bridge: Pick<DesktopBridge, "nativeSession">,
    private readonly hostId?: string,
  ) {}

  localScope({ source, associationId }: NativeSessionCacheTarget) {
    return {
      owner: this.bridge,
      key: JSON.stringify([this.hostId, source.deviceId, source.engine, source.environmentId, associationId]),
    };
  }

  async connect(instanceId?: string): Promise<NativeSessionBridgeResult> {
    if (this.disposed) return offline();
    const generation = ++this.generation;
    const value = await this.bridge.nativeSession({ hostId: this.hostId, capability: true, instanceId }).catch(offline);
    if (generation !== this.generation || this.disposed) return offline();
    const previous = this.capability;
    if (isNativeBridgeCapability(value)) {
      if (this.lastIdentity && !sameNativeSessionIdentity(this.lastIdentity, value)) {
        this.histories.clear();
        this.historyReads.clear();
      }
      this.lastIdentity = value;
      if (value.connectionId !== previous?.connectionId) this.leases.clear();
      this.capability = value;
    } else {
      this.capability = undefined;
    }
    return value;
  }

  identity(): NativeSessionIdentity | undefined {
    if (!this.capability) return;
    const { version, deviceId, instanceId } = this.capability;
    return { version, deviceId, instanceId };
  }

  directory(instanceId?: string) {
    return this.hostId && !this.disposed
      ? this.bridge.nativeSession({ hostId: this.hostId, offlineDirectory: true, instanceId })
      : Promise.resolve(offline());
  }

  /** Reconnect a receipt read without replacing another view's active connection or leases. */
  async readReceipt(request: NativeSessionRequest<"managementReceipt" | "associationReceipt">) {
    return this.readFromOriginalInstance(request);
  }

  readManagementState(request: NativeSessionRequest<"managementState">) {
    return this.readFromOriginalInstance(request);
  }

  private async readFromOriginalInstance(
    request: NativeSessionRequest<"managementReceipt" | "associationReceipt" | "managementState">,
  ) {
    if (this.disposed) return offline();
    const reader = new NativeSessionsClient(this.bridge, this.hostId);
    try {
      const connection = await reader.connect(request.target.instanceId);
      if (!isNativeBridgeCapability(connection)) return connection;
      if (!sameNativeSessionIdentity(connection, request.target))
        return { state: "instance-changed", message: "原执行实例已变化，无法核对原请求。" } as const;
      return await reader.perform(request);
    } finally {
      reader.dispose();
    }
  }

  async perform(request: NativeSessionRequest): Promise<NativeSessionBridgeResult> {
    const capability = this.capability;
    if (this.disposed || !capability || !sameNativeSessionIdentity(request.target, capability)) return offline();
    const generation = this.generation;
    const read = nativeSessionReadOnly(request);
    const historyRead =
      request.operation === "history" ||
      request.operation === "refreshHistory" ||
      request.operation === "state" ||
      request.operation === "open";
    const key = historyRead ? this.cacheKey(request) : undefined;
    const sequence = ++this.nextRead;
    if (key) this.historyReads.set(key, sequence);
    const clean = { ...request, target: this.identity()! };
    const value = await this.bridge
      .nativeSession({ hostId: this.hostId, connectionId: capability.connectionId, request: clean })
      .catch((error: unknown): NativeBridgeFailure => {
        const status = typeof error === "object" && error && "statusCode" in error ? error.statusCode : undefined;
        if (typeof status === "number" && status >= 400 && status <= 499) throw error;
        return read ? offline() : { state: "unknown", message: "远端操作结果未知，请只读核对原请求。" };
      });
    if (this.disposed || generation !== this.generation) {
      if ("operation" in value && value.operation === "open" && request.operation === "open")
        void this.bridge
          .nativeSession({
            hostId: this.hostId,
            connectionId: capability.connectionId,
            request: {
              operation: "close",
              target: clean.target,
              input: { ...request.input, watchId: value.value.watchId },
            },
          })
          .catch(() => undefined);
      return nativeSessionReadOnly(request)
        ? offline()
        : {
            state: "unknown",
            message: "连接已变化，请只读核对原请求。",
          };
    }
    if ("operation" in value) {
      const fresh = !key || this.historyReads.get(key) === sequence;
      this.remember(clean, value, fresh);
      if (!fresh && value.operation !== "open") return offline();
    }
    return value;
  }

  cached(request: NativeSessionRequest<"history">): ReadableHistory | undefined {
    return this.histories.get(this.cacheKey(request));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const request of this.leases.values())
      void this.bridge
        .nativeSession({ hostId: this.hostId, connectionId: this.capability?.connectionId, request })
        .catch(() => undefined);
    this.leases.clear();
    this.histories.clear();
    this.historyReads.clear();
    this.capability = undefined;
  }

  private cacheKey(request: NativeSessionRequest<"history" | "refreshHistory" | "state" | "open" | "remove">) {
    const { target, input } = request;
    return JSON.stringify([
      target.instanceId,
      target.deviceId,
      input.source.deviceId,
      input.source.engine,
      input.source.environmentId,
      input.associationId,
    ]);
  }

  private rememberHistory(
    request: NativeSessionRequest<"history" | "refreshHistory" | "state" | "open">,
    response: NativeSessionResponse,
    value: ReadableHistory,
  ) {
    const key = this.cacheKey(request);
    const previous = this.histories.get(key);
    this.histories.set(key, value);
    const title = (view?: ReadableHistory) => {
      const cache = view && ("history" in view ? view.history.cache : view.cache);
      if (!cache) return;
      const { session } = cache;
      const fromPrompt = !!session.firstPrompt && session.title === session.firstPrompt;
      return {
        text: session.title.slice(0, fromPrompt ? 80 : 300).replace(/\0/g, ""),
        fromPrompt,
        updatedAt: session.updatedAt,
      };
    };
    const current = title(value);
    const prior = title(previous);
    if (
      current &&
      (current.text || current.updatedAt !== undefined) &&
      (request.operation === "refreshHistory" ||
        current.text !== prior?.text ||
        current.fromPrompt !== prior?.fromPrompt ||
        current.updatedAt !== prior?.updatedAt) &&
      isNativeSessionResponse(response, request)
    )
      notifyNativeDirectory(this.bridge, {
        ...request.input,
        hostId: this.hostId,
        instanceId: request.target.instanceId,
        title: current.text,
        fromPrompt: current.fromPrompt,
        updatedAt: current.updatedAt,
      });
  }

  private remember(request: NativeSessionRequest, response: NativeSessionResponse, fresh: boolean) {
    if (request.operation === "open" && response.operation === "open") {
      const watchId = response.value.watchId;
      this.leases.set(watchId, { operation: "close", target: request.target, input: { ...request.input, watchId } });
      if (fresh && response.value.state.history.state === "ready")
        this.rememberHistory(request, response, response.value.state);
    } else if (request.operation === "close" && response.operation === "close") {
      this.leases.delete(request.input.watchId);
    } else if (request.operation === "remove" && response.operation === "remove") {
      const key = this.cacheKey(request);
      this.histories.delete(key);
      this.historyReads.set(key, ++this.nextRead);
    } else if (
      fresh &&
      request.operation === "state" &&
      response.operation === "state" &&
      response.value.history.state === "ready"
    ) {
      this.rememberHistory(request, response, response.value);
    } else if (
      fresh &&
      (request.operation === "history" || request.operation === "refreshHistory") &&
      (response.operation === "history" || response.operation === "refreshHistory") &&
      response.value.state === "ready"
    ) {
      this.rememberHistory(request, response, response.value);
    }
  }
}
