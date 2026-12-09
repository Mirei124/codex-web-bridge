import type { DesktopState, RemoteTarget, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { RemoteState } from "@cwb/runtime-core";
export interface PrimaryOwnerScope {
  readonly primaryInstanceId: string;
  readonly primaryEpoch: number;
}
export interface RemoteSourceScope extends RemoteTarget, PrimaryOwnerScope {
  readonly connectionGeneration: number;
  readonly writable: boolean;
  readonly remoteEpoch: number;
}
export const remoteSourceKey = (scope: Pick<RemoteSourceScope, "primaryInstanceId" | "hostId" | "instanceId">) =>
  JSON.stringify([scope.primaryInstanceId, scope.hostId, scope.instanceId]);
export const beforeRemoteDispatch = (message: string) =>
  Object.assign(new Error(message), { statusCode: 409, beforeDispatch: true });
/** Local ownership only. No credentials or new wire identity are introduced. */
export class DeviceSourceScopes {
  private primary?: DesktopState;
  private epoch = 0;
  private observedEpochs = new Map<string, number>();
  remoteEpoch(hostId: string) {
    return this.observedEpochs.get(hostId) ?? 0;
  }
  observeRemote(state: RemoteState) {
    const previous = this.read().states[state.hostId];
    if (
      previous?.phase !== state.phase ||
      previous?.runtime?.instanceId !== state.runtime?.instanceId ||
      previous?.runtime?.phase !== state.runtime?.phase
    )
      this.observedEpochs.set(state.hostId, this.remoteEpoch(state.hostId) + 1);
  }
  constructor(
    private readonly read: () => { states: Record<string, RemoteState>; connections: Record<string, number> },
  ) {}
  connectPrimary(state: DesktopState) {
    const ownerChanged = this.primary?.instanceId !== state.instanceId;
    const changed =
      ownerChanged ||
      this.primary?.status !== state.status ||
      this.primary?.serviceOnline !== state.serviceOnline ||
      this.primary?.remoteRecoveryOnly !== state.remoteRecoveryOnly;
    if (changed) this.epoch++;
    this.primary = state;
    return { ownerChanged, changed };
  }
  get owner() {
    return this.primary?.instanceId;
  }
  get layoutOwner() {
    return this.primary?.layoutOwner;
  }
  get primaryEpoch() {
    return this.epoch;
  }
  get ownerAvailable() {
    return (
      !!this.owner &&
      ((this.primary?.status === "ready" && this.primary.serviceOnline !== false) ||
        this.primary?.serviceOnline === true)
    );
  }
  get primaryReady() {
    return (
      !!this.owner &&
      this.primary?.status === "ready" &&
      this.primary.serviceOnline !== false &&
      !this.primary.remoteRecoveryOnly
    );
  }
  captureOwner(): PrimaryOwnerScope {
    if (!this.ownerAvailable || !this.owner) throw beforeRemoteDispatch("主 Server 尚未确认连接，不能操作远端来源。");
    return Object.freeze({ primaryInstanceId: this.owner, primaryEpoch: this.epoch });
  }
  ownerCurrent(scope: PrimaryOwnerScope) {
    return this.ownerAvailable && this.owner === scope.primaryInstanceId && this.epoch === scope.primaryEpoch;
  }
  assertOwner(scope: PrimaryOwnerScope, beforeDispatch = false) {
    if (this.ownerCurrent(scope)) return;
    throw beforeDispatch
      ? beforeRemoteDispatch("原主 Server 来源已经变化。")
      : new Error("原主 Server 来源已经变化，结果待核对。");
  }
  capture(target: RemoteTarget, writable = false): RemoteSourceScope {
    if (!(writable ? this.primaryReady : this.ownerAvailable) || !this.owner)
      throw beforeRemoteDispatch("主 Server 尚未确认连接，不能操作远端来源。");
    const scope = Object.freeze({
      ...target,
      primaryInstanceId: this.owner,
      primaryEpoch: this.epoch,
      connectionGeneration: this.read().connections[target.hostId] ?? 0,
      writable,
      remoteEpoch: this.remoteEpoch(target.hostId),
    });
    this.assert(scope, true);
    return scope;
  }
  current(scope: RemoteSourceScope) {
    const value = this.read(),
      state = value.states[scope.hostId];
    return (
      (scope.writable ? this.primaryReady : this.ownerAvailable) &&
      this.owner === scope.primaryInstanceId &&
      this.epoch === scope.primaryEpoch &&
      (value.connections[scope.hostId] ?? 0) === scope.connectionGeneration &&
      this.remoteEpoch(scope.hostId) === scope.remoteEpoch &&
      state?.phase === "connected" &&
      state.runtime?.instanceId === scope.instanceId
    );
  }
  assert(scope: RemoteSourceScope, beforeDispatch = false) {
    if (this.current(scope)) return;
    const message = "原主 Server、设备实例或连接已变化，请回原来源核对；不会重新提交。";
    throw beforeDispatch ? beforeRemoteDispatch(message) : new Error(message);
  }
}

/** Outer routing identity and any wire-level instance identity must agree. */
export function assertRemoteSnapshot(
  result: { hostId: string; instanceId: string; snapshot: RuntimeSnapshot },
  target: RemoteTarget,
) {
  if (
    result.hostId !== target.hostId ||
    result.instanceId !== target.instanceId ||
    ("instanceId" in result.snapshot && result.snapshot.instanceId !== target.instanceId)
  )
    throw new Error("快照来自其他设备实例，不能用于原工作区或消息核对。");
}
