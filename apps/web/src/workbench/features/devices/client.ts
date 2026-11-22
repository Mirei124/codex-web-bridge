import { RemoteQuickAdapter } from "../quick-conversation/remote";
import { ServerInstallClient } from "./install-client";
import type { DesktopBridge, RuntimeSnapshot, RemoteTarget } from "@cwb/desktop-contracts";
import type {
  EngineConfigurationSummary,
  RemoteHost,
  RemoteState,
  RemoteMutationResult,
  RemoteOperation,
  RemoteMutation,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export const knownRejection = (error: unknown) =>
  !!error &&
  typeof error === "object" &&
  "statusCode" in error &&
  typeof error.statusCode === "number" &&
  error.statusCode >= 400 &&
  error.statusCode < 500;
export interface DeviceWorkspace {
  target: RemoteTarget;
  snapshot: RuntimeSnapshot;
  profiles: EngineConfigurationSummary[];
  bindings: Record<string, string | null>;
}
export interface DevicesState {
  hosts: RemoteHost[];
  states: Record<string, RemoteState>;
  workspaces: Record<string, DeviceWorkspace>;
  operations: Record<string, RemoteOperation[]>;
  mutations: Record<string, RemoteMutation[]>;
  busy: Record<string, boolean>;
  connections: Record<string, number>;
  error?: string;
}
/** Every remote IO is scoped to a captured host/instance. Polling never reconnects or replays mutations. */
export class DevicesClient {
  private value: DevicesState = {
    hosts: [],
    states: {},
    workspaces: {},
    operations: {},
    mutations: {},
    busy: {},
    connections: {},
  };
  private quickAdapters = new Map<string, RemoteQuickAdapter>();
  quickAdapter(
    target: RemoteTarget,
    choose?: () => Promise<import("@cwb/runtime-core").RemoteDirectorySelection | undefined>,
  ) {
    const key = JSON.stringify([target.hostId, target.instanceId]);
    let adapter = this.quickAdapters.get(key);
    if (!adapter) {
      adapter = new RemoteQuickAdapter(this, target, choose);
      this.quickAdapters.set(key, adapter);
      // Retained proof readers must discover a newly used adapter without waiting for polling.
      adapter.quick.subscribe(() => this.update({}));
    } else if (choose) adapter.setChoose(choose);
    return adapter;
  }
  retainedQuickAdapters() {
    return [...this.quickAdapters.values()];
  }
  private listeners = new Set<() => void>();
  private reads = new Map<string, number>();
  private inventoryRead = 0;
  private active = new Set<string>();
  private refreshing = new Map<string, Promise<unknown>>();
  private idle = new Map<string, Set<() => void>>();
  private workspaceReads = new Map<string, Promise<unknown>>();
  private foregroundReaders = new Map<string, number>();
  /** Read-only sidebar work shares the existing host mutex without retrying mutations. */
  async workspaceRead<T>(hostId: string, read: () => Promise<T>): Promise<T> {
    while (this.active.has(hostId) || (this.foregroundReaders.get(hostId) ?? 0) > 0)
      await new Promise<void>((resolve) => {
        const waiters = this.idle.get(hostId) ?? new Set<() => void>();
        waiters.add(resolve);
        this.idle.set(hostId, waiters);
      });
    const pending = this.run(hostId, read, true);
    this.workspaceReads.set(hostId, pending);
    try {
      return await pending;
    } finally {
      if (this.workspaceReads.get(hostId) === pending) this.workspaceReads.delete(hostId);
    }
  }
  readonly installations: ServerInstallClient;
  constructor(readonly bridge: DesktopBridge) {
    this.installations = new ServerInstallClient(bridge);
  }
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<DevicesState>) {
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }
  async inventory() {
    const ticket = ++this.inventoryRead;
    try {
      const hosts = await this.bridge.remoteHosts();
      if (ticket !== this.inventoryRead) return false;
      this.update({ hosts, error: undefined });
      return true;
    } catch (error) {
      if (ticket === this.inventoryRead)
        this.update({ error: errorMessage(error, "设备操作未完成，请核对连接与记录。") });
      return false;
    }
  }
  async run<T>(hostId: string, action: () => Promise<T>, background = false): Promise<T> {
    const reading = this.refreshing.get(hostId);
    if (!background && reading) await reading.catch(() => {});
    const workspaceReading = this.workspaceReads.get(hostId);
    if (!background && workspaceReading) {
      this.foregroundReaders.set(hostId, (this.foregroundReaders.get(hostId) ?? 0) + 1);
      try {
        await workspaceReading.catch(() => {});
      } finally {
        this.foregroundReaders.set(hostId, (this.foregroundReaders.get(hostId) ?? 1) - 1);
      }
    }
    if (this.active.has(hostId))
      throw Object.assign(new Error("设备正在处理另一项操作，请稍后再试。"), { statusCode: 409 });
    this.active.add(hostId);
    this.reads.set(hostId, (this.reads.get(hostId) ?? 0) + 1);
    if (!background) this.update({ busy: { ...this.value.busy, [hostId]: true } });
    try {
      return await action();
    } finally {
      this.active.delete(hostId);
      const waiters = this.idle.get(hostId);
      this.idle.delete(hostId);
      for (const wake of waiters ?? []) wake();
      if (!background) this.update({ busy: { ...this.value.busy, [hostId]: false } });
    }
  }
  setState(state: RemoteState) {
    this.update({ states: { ...this.value.states, [state.hostId]: state } });
  }
  async inspect(hostId: string) {
    const ticket = (this.reads.get(hostId) ?? 0) + 1;
    this.reads.set(hostId, ticket);
    const [state, operations, mutations] = await Promise.all([
      this.bridge.remoteHostState(hostId),
      this.bridge.remoteHostOperations(hostId),
      this.bridge.remoteRuntimeOperations({ hostId }),
    ]);
    if (ticket !== this.reads.get(hostId)) return this.value.states[hostId];
    this.setState(state);
    this.update({
      operations: { ...this.value.operations, [hostId]: operations },
      mutations: { ...this.value.mutations, [hostId]: mutations },
    });
    return state;
  }
  async connect(hostId: string, password?: string) {
    this.update({ connections: { ...this.value.connections, [hostId]: (this.value.connections[hostId] ?? 0) + 1 } });
    const state = await this.run(hostId, () =>
      this.bridge.connectRemoteHost({ hostId, ...(password ? { password } : {}) }),
    );
    this.setState(state);
    if (state.phase === "connected" && state.runtime)
      await this.refresh({ hostId, instanceId: state.runtime.instanceId });
    return state;
  }
  async refresh(target: RemoteTarget) {
    if (this.active.has(target.hostId)) return false;
    const pending = this.run(
      target.hostId,
      async () => {
        const ticket = this.reads.get(target.hostId);
        try {
          const result = await this.bridge.remoteSnapshot(target);
          const profiles = await this.bridge.remoteEngineConfigurations(target);
          const bindings: Record<string, string | null> = {};
          for (const agent of result.snapshot.agents)
            bindings[agent.id] = (
              await this.bridge.remoteAgentEngineConfiguration({ ...target, agentId: agent.id })
            ).configurationId;
          if (ticket !== this.reads.get(target.hostId)) return false;
          const previous = this.value.workspaces[target.hostId];
          if (
            previous?.target.instanceId === target.instanceId &&
            previous.snapshot.sequence > result.snapshot.sequence
          )
            return false;
          this.update({
            workspaces: {
              ...this.value.workspaces,
              [target.hostId]: { target, snapshot: result.snapshot, profiles, bindings },
            },
          });
          return true;
        } catch (error) {
          if (ticket === this.reads.get(target.hostId)) {
            this.update({ error: errorMessage(error, "设备操作未完成，请核对连接与记录。") });
            try {
              this.setState(await this.bridge.remoteHostState(target.hostId));
            } catch {
              /* No inferred connectivity. */
            }
          }
          throw error;
        }
      },
      true,
    );
    this.refreshing.set(target.hostId, pending);
    try {
      return await pending;
    } finally {
      if (this.refreshing.get(target.hostId) === pending) this.refreshing.delete(target.hostId);
    }
  }
  async mutation<T>(target: RemoteTarget, call: () => Promise<RemoteMutationResult<T>>) {
    const result = await this.run(target.hostId, call);
    this.setState(result.state);
    this.update({
      mutations: {
        ...this.value.mutations,
        [target.hostId]: [
          ...(this.value.mutations[target.hostId] ?? []).filter(
            (item) => item.requestId !== result.operation.requestId,
          ),
          result.operation,
        ],
      },
    });
    if (result.operation.state !== "accepted") {
      const error = new Error(
        result.operation.error ??
          (result.operation.state === "rejected"
            ? "远端未接受此操作。"
            : "操作结果未确认。请重新连接并只读核对，不要重复提交。"),
      );
      if (result.operation.state === "rejected")
        Object.assign(error, { statusCode: result.operation.statusCode ?? 409 });
      throw error;
    }
    await this.refresh(target).catch(() => false);
    return result.result;
  }
}
