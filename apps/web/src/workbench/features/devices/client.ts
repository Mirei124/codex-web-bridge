import {
  DeviceSourceScopes,
  assertRemoteSnapshot,
  beforeRemoteDispatch,
  remoteSourceKey,
  type RemoteSourceScope,
} from "./source-scope";
import { AgentProfileDrafts } from "../agent-profile-drafts";
import { GroupsClient } from "../groups-client";
import { RemoteQuickAdapter } from "../quick-conversation/remote";
import { ServerInstallClient } from "./install-client";
import type { DesktopBridge, DesktopState, RuntimeSnapshot, RemoteTarget } from "@cwb/desktop-contracts";
import type {
  EngineConfigurationSummary,
  RemoteHost,
  DirectRemoteConnection,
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
  overviewOnly?: boolean;
  profiles: EngineConfigurationSummary[];
  bindings: Record<string, string | null>;
  observedAt?: number;
}

function bindingsFromProfiles(agents: RuntimeSnapshot["agents"], profiles: EngineConfigurationSummary[]) {
  // An empty list cannot establish whether the Worker includes binding metadata.
  if (!profiles.length) return;
  const engines = new Map(agents.map((agent) => [agent.id, agent.engine]));
  if (engines.size !== agents.length) return;
  const bindings = new Map<string, string | null>(agents.map((agent) => [agent.id, null]));
  const configurations = new Set<string>();
  for (const profile of profiles) {
    if (!Array.isArray(profile.boundAgents) || configurations.has(profile.id)) return;
    configurations.add(profile.id);
    for (const { id } of profile.boundAgents) {
      if (engines.get(id) !== profile.engine || bindings.get(id) !== null) return;
      bindings.set(id, profile.id);
    }
  }
  return Object.fromEntries(bindings);
}

export interface DevicesState {
  hosts: RemoteHost[];
  inventoryReadState?: "loading" | "ready" | "failed";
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
  readonly agentProfiles = new AgentProfileDrafts();
  private value: DevicesState = {
    hosts: [],
    states: {},
    workspaces: {},
    operations: {},
    mutations: {},
    busy: {},
    connections: {},
  };
  readonly sources = new DeviceSourceScopes(() => this.value);
  connectPrimary(state: DesktopState) {
    const change = this.sources.connectPrimary(state);
    if (change.ownerChanged) {
      this.inventoryRead++;
      for (const hostId of this.reads.keys()) this.reads.set(hostId, (this.reads.get(hostId) ?? 0) + 1);
      this.update({
        hosts: [],
        inventoryReadState: undefined,
        states: {},
        workspaces: {},
        operations: {},
        mutations: {},
        connections: {},
        busy: {},
        error: undefined,
      });
    }
    if (change.changed) {
      this.update({ busy: {} });
      this.update({});
    }
  }
  private quickAdapters = new Map<string, RemoteQuickAdapter>();
  quickAdapter(
    target: RemoteTarget,
    choose?: () => Promise<import("@cwb/runtime-core").RemoteDirectorySelection | undefined>,
    owner = this.sources.owner,
  ) {
    if (!owner) throw beforeRemoteDispatch("主 Server 来源身份尚未读取。");
    const key = remoteSourceKey({ primaryInstanceId: owner, ...target });
    let adapter = this.quickAdapters.get(key);
    if (!adapter) {
      adapter = new RemoteQuickAdapter(this, target, choose, owner);
      this.quickAdapters.set(key, adapter);
      // Retained proof readers must discover a newly used adapter without waiting for polling.
      adapter.quick.subscribe(() => this.update({}));
    } else if (choose) adapter.setChoose(choose);
    return adapter;
  }
  private quickEpochs = new Map<string, { marker: string; epoch: number }>();
  private syncingQuick = false;
  syncQuickConnections = () => {
    if (this.syncingQuick) return;
    this.syncingQuick = true;
    try {
      for (const adapter of this.quickAdapters.values()) {
        const { hostId, instanceId } = adapter.target;
        const state = this.value.states[hostId];
        const key = JSON.stringify([adapter.primaryInstanceId, hostId, instanceId]);
        const marker = JSON.stringify([
          this.sources.primaryEpoch,
          this.value.connections[hostId] ?? 0,
          this.sources.remoteEpoch(hostId),
          state?.phase,
          state?.runtime?.instanceId,
        ]);
        const previous = this.quickEpochs.get(key);
        const epoch = previous?.marker === marker ? previous.epoch : (previous?.epoch ?? 0) + 1;
        this.quickEpochs.set(key, { marker, epoch });
        adapter.connection(
          this.sources.primaryReady &&
            adapter.primaryInstanceId === this.sources.owner &&
            state?.phase === "connected" &&
            state.runtime?.instanceId === instanceId,
          epoch,
        );
      }
    } finally {
      this.syncingQuick = false;
    }
  };
  retainedQuickAdapters() {
    return [...this.quickAdapters.values()];
  }
  private listeners = new Set<() => void>();
  private reads = new Map<string, number>();
  private stateReads = new Map<string, number>();
  private inventoryRead = 0;
  private active = new Set<string>();
  private activeTickets = new Map<string, symbol>();
  private refreshing = new Map<string, Promise<unknown>>();
  private idle = new Map<string, Set<() => void>>();
  private workspaceReads = new Map<string, Promise<unknown>>();
  private foregroundReaders = new Map<string, number>();
  private waitForHostOperation(hostId: string) {
    return new Promise<void>((resolve) => {
      const waiters = this.idle.get(hostId) ?? new Set<() => void>();
      waiters.add(resolve);
      this.idle.set(hostId, waiters);
    });
  }
  /** Route reads wait for the original host rather than replay an operation. */
  async inspectWhenIdle(hostId: string, current: () => boolean) {
    const owner = this.sources.captureOwner();
    while (current() && (this.active.has(hostId) || (this.foregroundReaders.get(hostId) ?? 0) > 0))
      await this.waitForHostOperation(hostId);
    if (!current() || !this.sources.ownerCurrent(owner)) return undefined;
    const pending = this.run(hostId, () => this.inspect(hostId), true);
    this.workspaceReads.set(hostId, pending);
    try {
      return await pending;
    } finally {
      if (this.workspaceReads.get(hostId) === pending) this.workspaceReads.delete(hostId);
    }
  }
  async refreshWhenIdle(target: RemoteTarget, current: () => boolean) {
    const scope = this.sources.capture(target);
    while (current() && (this.active.has(target.hostId) || (this.foregroundReaders.get(target.hostId) ?? 0) > 0))
      await this.waitForHostOperation(target.hostId);
    if (!current() || !this.sources.current(scope)) return false;
    return this.refresh(target, scope);
  }
  /** Read-only sidebar work shares the existing host mutex without retrying mutations. */
  async workspaceRead<T>(hostId: string, read: () => Promise<T>): Promise<T> {
    const owner = this.sources.captureOwner(),
      generation = this.value.connections[hostId] ?? 0,
      observed = this.sources.remoteEpoch(hostId);
    const check = () => {
      this.sources.assertOwner(owner, true);
      if (
        (this.value.connections[hostId] ?? 0) !== generation ||
        this.sources.remoteEpoch(hostId) !== observed ||
        this.value.states[hostId]?.phase !== "connected"
      )
        throw beforeRemoteDispatch("设备读取来源尚未连接或已变化。");
    };
    check();
    while (this.active.has(hostId) || (this.foregroundReaders.get(hostId) ?? 0) > 0)
      await this.waitForHostOperation(hostId);
    check();
    const pending = this.run(
      hostId,
      async () => {
        check();
        const value = await read();
        check();
        return value;
      },
      true,
    );
    this.workspaceReads.set(hostId, pending);
    try {
      return await pending;
    } finally {
      if (this.workspaceReads.get(hostId) === pending) this.workspaceReads.delete(hostId);
    }
  }

  async refreshPendingSnapshot(target: RemoteTarget, force = false) {
    const scope = this.sources.capture(target);
    return this.workspaceRead(target.hostId, async () => {
      this.sources.assert(scope, true);
      const cached = this.value.workspaces[target.hostId];
      const previous = cached?.target.instanceId === target.instanceId ? cached : undefined;
      if (!force && previous && !previous.overviewOnly && Date.now() - (previous.observedAt ?? 0) < 2800) return;
      const result = await this.bridge.remoteSnapshot(target);
      this.sources.assert(scope);
      assertRemoteSnapshot(result, target);
      if (previous && previous.snapshot.sequence >= result.snapshot.sequence) return previous.snapshot;
      const workspace: DeviceWorkspace = previous
        ? { ...previous, snapshot: result.snapshot }
        : { target, snapshot: result.snapshot, profiles: [], bindings: {}, overviewOnly: true };
      this.update({ workspaces: { ...this.value.workspaces, [target.hostId]: workspace } });
      return workspace.snapshot;
    });
  }
  readonly installations: ServerInstallClient;
  constructor(
    readonly bridge: DesktopBridge,
    readonly groups = new GroupsClient(bridge),
  ) {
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
    this.syncQuickConnections();
    for (const listener of this.listeners) listener();
  }
  async inventory() {
    const owner = this.sources.captureOwner();
    const ticket = ++this.inventoryRead;
    this.update({ inventoryReadState: "loading" });
    try {
      const hosts = await this.bridge.remoteHosts();
      if (!this.sources.ownerCurrent(owner) || ticket !== this.inventoryRead) return false;
      this.update({ hosts, inventoryReadState: "ready", error: undefined });
      return true;
    } catch (error) {
      if (this.sources.ownerCurrent(owner) && ticket === this.inventoryRead)
        this.update({ inventoryReadState: "failed", error: errorMessage(error, "无法读取设备列表，请检查连接。") });
      return false;
    }
  }
  async run<T>(hostId: string, action: () => Promise<T>, background = false): Promise<T> {
    const owner = this.sources.captureOwner();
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
    this.sources.assertOwner(owner, true);
    if (this.active.has(hostId))
      throw Object.assign(new Error("设备正在处理另一项操作，请稍后再试。"), { statusCode: 409 });
    const token = Symbol(hostId);
    this.activeTickets.set(hostId, token);
    this.active.add(hostId);
    this.reads.set(hostId, (this.reads.get(hostId) ?? 0) + 1);
    if (!background) this.update({ busy: { ...this.value.busy, [hostId]: true } });
    try {
      this.sources.assertOwner(owner, true);
      const result = await action();
      this.sources.assertOwner(owner);
      return result;
    } finally {
      if (this.activeTickets.get(hostId) === token) {
        this.activeTickets.delete(hostId);
        this.active.delete(hostId);
        const waiters = this.idle.get(hostId);
        this.idle.delete(hostId);
        for (const wake of waiters ?? []) wake();
        if (!background && this.sources.ownerCurrent(owner))
          this.update({ busy: { ...this.value.busy, [hostId]: false } });
      }
    }
  }
  setState(state: RemoteState) {
    this.sources.observeRemote(state);
    this.update({ states: { ...this.value.states, [state.hostId]: state } });
  }
  async inspect(hostId: string, { stateOnly = false } = {}) {
    const owner = this.sources.captureOwner(),
      generation = this.value.connections[hostId] ?? 0,
      observed = this.sources.remoteEpoch(hostId);
    const reads = stateOnly ? this.stateReads : this.reads;
    const foreground = this.reads.get(hostId);
    const ticket = (reads.get(hostId) ?? 0) + 1;
    reads.set(hostId, ticket);
    const [state, operations, mutations] = await Promise.all([
      this.bridge.remoteHostState(hostId),
      stateOnly ? undefined : this.bridge.remoteHostOperations(hostId),
      stateOnly ? undefined : this.bridge.remoteRuntimeOperations({ hostId }),
    ]);
    if (
      !this.sources.ownerCurrent(owner) ||
      generation !== (this.value.connections[hostId] ?? 0) ||
      this.sources.remoteEpoch(hostId) !== observed ||
      ticket !== reads.get(hostId) ||
      (stateOnly && foreground !== this.reads.get(hostId))
    )
      return this.value.states[hostId];
    if (
      state.hostId !== hostId ||
      operations?.some((item) => item.hostId !== hostId) ||
      mutations?.some((item) => item.hostId !== hostId)
    )
      throw new Error("设备记录返回了其他主机身份。");
    this.setState(state);
    if (operations && mutations)
      this.update({
        operations: { ...this.value.operations, [hostId]: operations },
        mutations: { ...this.value.mutations, [hostId]: mutations },
      });
    return state;
  }
  async connectDirect(input: DirectRemoteConnection) {
    const { hostId } = input;
    const state = await this.run(hostId, () => {
      this.setState({ hostId, phase: "connecting" });
      return this.bridge.connectDirectRemoteHost(input);
    });
    if (state.hostId !== hostId) throw Error("连接回执来自其他设备。");
    this.setState(state);
    await this.inventory();
    return state;
  }
  async connect(hostId: string, password?: string, apiOrigin?: string, confirmInstanceId?: string) {
    const owner = this.sources.captureOwner(),
      generation = (this.value.connections[hostId] ?? 0) + 1;
    let observed = this.sources.remoteEpoch(hostId);
    this.update({ connections: { ...this.value.connections, [hostId]: generation } });
    const check = (beforeDispatch = false) => {
      this.sources.assertOwner(owner, beforeDispatch);
      if (generation !== this.value.connections[hostId] || observed !== this.sources.remoteEpoch(hostId))
        throw beforeDispatch
          ? beforeRemoteDispatch("设备连接意图已经变化。")
          : new Error("设备连接意图已经变化，原连接结果待核对。");
    };
    const state = await this.run(hostId, () => {
      check(true);
      return this.bridge.connectRemoteHost({
        hostId,
        ...(password ? { password } : {}),
        ...(apiOrigin ? { apiOrigin } : {}),
        ...(confirmInstanceId ? { confirmInstanceId } : {}),
      });
    });
    check();
    if (state.hostId !== hostId) throw new Error("连接回执来自其他设备。");
    this.setState(state);
    observed = this.sources.remoteEpoch(hostId);
    if (state.phase === "connected" && state.runtime)
      await this.refresh({ hostId, instanceId: state.runtime.instanceId });
    check();
    return state;
  }

  async refresh(target: RemoteTarget, original?: RemoteSourceScope) {
    const scope = original ?? this.sources.capture(target);
    this.sources.assert(scope, true);
    if (this.active.has(target.hostId)) return false;
    const pending = this.run(
      target.hostId,
      async () => {
        this.sources.assert(scope, true);
        const ticket = this.reads.get(target.hostId);
        try {
          const result = await this.bridge.remoteSnapshot(target);
          this.sources.assert(scope);
          assertRemoteSnapshot(result, target);
          const profiles = await this.bridge.remoteEngineConfigurations(target);
          this.sources.assert(scope);
          let bindings = bindingsFromProfiles(result.snapshot.agents, profiles);
          if (!bindings) {
            const verified = new Map<string, string | null>();
            for (const agent of result.snapshot.agents) {
              const binding = await this.bridge.remoteAgentEngineConfiguration({ ...target, agentId: agent.id });
              this.sources.assert(scope);
              if (binding.agentId !== agent.id) throw new Error("Agent 配置不属于读取的目标。");
              verified.set(agent.id, binding.configurationId);
            }
            bindings = Object.fromEntries(verified);
          }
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
              [target.hostId]: { target, snapshot: result.snapshot, profiles, bindings, observedAt: Date.now() },
            },
          });
          return true;
        } catch (error) {
          if (this.sources.current(scope) && ticket === this.reads.get(target.hostId)) {
            this.update({ error: errorMessage(error, "设备操作未完成，请核对连接与记录。") });
            try {
              const state = await this.bridge.remoteHostState(target.hostId);
              if (
                this.sources.current(scope) &&
                ticket === this.reads.get(target.hostId) &&
                state.hostId === target.hostId
              )
                this.setState(state);
            } catch {
              /* Read failure is not inferred connectivity. */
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

  async bindAgentEngineConfiguration(
    request: Parameters<DesktopBridge["selectRemoteEngineConfiguration"]>[0],
    scope: RemoteSourceScope,
  ) {
    const { hostId, instanceId, requestId, agentId, configurationId } = request;
    const cached = this.value.workspaces[hostId];
    const receipt = await this.mutation(
      { hostId, instanceId },
      () => this.bridge.selectRemoteEngineConfiguration(request),
      { requestId, action: "bindEngineConfiguration", target: agentId },
      scope,
    );
    if (receipt?.agentId !== agentId || receipt.configurationId !== configurationId)
      throw Error("连接配置回执与原请求不符，请重新核对。");
    this.retainConfirmedWorkspaceChange(scope, cached, (workspace) => ({
      ...workspace,
      bindings: { ...workspace.bindings, [agentId]: configurationId },
    }));
  }

  async saveAgentProfile(request: Parameters<DesktopBridge["updateRemoteAgentProfile"]>[0]) {
    const { hostId, instanceId, requestId, agentId, profile } = request;
    const target = { hostId, instanceId };
    const scope = this.sources.capture(target, true);
    const cached = this.value.workspaces[hostId];
    const receipt = await this.mutation(
      target,
      () => this.bridge.updateRemoteAgentProfile(request),
      { requestId, action: "updateAgentProfile", target: agentId },
      scope,
    );
    if (
      receipt?.id !== agentId ||
      receipt.name !== profile.name ||
      (receipt.avatar ?? null) !== profile.avatar ||
      (receipt.profileRevision ?? 0) < profile.expectedRevision
    )
      throw Error("Agent 资料回执与原请求不符，请刷新核对。");
    this.retainConfirmedWorkspaceChange(scope, cached, (workspace) => ({
      ...workspace,
      snapshot: {
        ...workspace.snapshot,
        agents: workspace.snapshot.agents.map((agent) =>
          agent.id === agentId &&
          agent.engine === receipt.engine &&
          (agent.profileRevision ?? 0) <= (receipt.profileRevision ?? 0)
            ? { ...agent, name: receipt.name, avatar: receipt.avatar, profileRevision: receipt.profileRevision }
            : agent,
        ),
      },
    }));
    return receipt;
  }

  private retainConfirmedWorkspaceChange(
    scope: RemoteSourceScope,
    cached: DeviceWorkspace | undefined,
    update: (workspace: DeviceWorkspace) => DeviceWorkspace,
  ) {
    this.sources.assert(scope);
    // A completed refresh owns the values; a receipt fills in only untouched cache.
    if (cached?.target.instanceId === scope.instanceId && cached === this.value.workspaces[scope.hostId]) {
      this.update({ workspaces: { ...this.value.workspaces, [scope.hostId]: update(cached) } });
    }
  }

  async mutation<T>(
    target: RemoteTarget,
    call: () => Promise<RemoteMutationResult<T>>,
    expected?: { requestId: string; action: RemoteMutation["action"]; target?: string },
    original?: RemoteSourceScope,
  ) {
    const writable = expected?.action !== "cancelExecution" && expected?.action !== "reconcileExecution";
    const scope = original ?? this.sources.capture(target, writable);
    if (writable && !scope.writable) throw beforeRemoteDispatch("普通写入不能使用只读恢复来源。");
    this.sources.assert(scope, true);
    let dispatched = false;
    try {
      const result = await this.run(target.hostId, () => {
        this.sources.assert(scope, true);
        dispatched = true;
        return call();
      });
      this.sources.assert(scope);
      if (
        result.state.hostId !== target.hostId ||
        (result.state.phase === "connected" && result.state.runtime?.instanceId !== target.instanceId) ||
        (result.state.runtime && result.state.runtime.instanceId !== target.instanceId) ||
        result.operation.hostId !== target.hostId ||
        result.operation.instanceId !== target.instanceId ||
        (expected &&
          (result.operation.requestId !== expected.requestId ||
            result.operation.action !== expected.action ||
            (expected.target !== undefined && result.operation.target !== expected.target)))
      )
        throw new Error("回执不属于原设备请求，请保留原记录核对。");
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
      await this.refresh(target, scope).catch(() => false);
      this.sources.assert(scope);
      return result.result;
    } catch (error) {
      if (!dispatched) {
        if (error instanceof Error) Object.assign(error, { beforeDispatch: true });
        throw error;
      }
      if (!this.sources.current(scope)) throw new Error("原操作已经发出，来源随后变化；结果待核对，不会重新提交。");
      throw error;
    }
  }
}
