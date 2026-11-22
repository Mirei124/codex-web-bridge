import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { StoredExecution } from "@cwb/runtime-core";
import { IntentStore } from "../../store/intent-store";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
import type { DevicesClient } from "../devices/client";
import { beforeRemoteDispatch, remoteSourceKey, type RemoteSourceScope } from "../devices/source-scope";
import type { RemotePaneOrigin } from "./remote-panes";
export interface RemoteExecutionAction {
  readonly id: string;
  readonly origin: RemotePaneOrigin;
  readonly label: string;
  readonly executionId: string;
  readonly conversationId: string;
  readonly agentId: string;
  readonly action: "cancelExecution" | "reconcileExecution" | "respond";
  readonly busy: boolean;
  readonly error?: string;
}
/** Closing a presentation never releases an uncertain lifecycle/approval operation. */
export class RemoteExecutionActions extends IntentStore<{ records: readonly RemoteExecutionAction[] }> {
  protected state = { records: [] as readonly RemoteExecutionAction[] };
  private scopes = new Map<string, RemoteSourceScope>();
  private tokens = new Map<string, number>();
  private serial = 0;
  constructor(
    private readonly devices: DevicesClient,
    private readonly read: <T>(origin: RemotePaneOrigin, work: () => Promise<T>) => Promise<T>,
  ) {
    super();
    devices.subscribe(() => {
      for (const record of this.state.records) {
        const scope = this.scopes.get(record.id);
        if (record.busy && scope && !devices.sources.current(scope)) {
          this.tokens.set(record.id, ++this.serial);
          this.put({ ...record, busy: false, error: "执行来源已变化，保留原操作待核对，不会重新提交。" });
        }
      }
    });
  }
  private put(record: RemoteExecutionAction) {
    this.update({ records: [...this.state.records.filter((item) => item.id !== record.id), record] });
  }
  private remove(id: string) {
    this.scopes.delete(id);
    this.tokens.delete(id);
    this.update({ records: this.state.records.filter((item) => item.id !== id) });
  }
  forSource(origin: RemotePaneOrigin) {
    return this.state.records.filter((item) => remoteSourceKey(item.origin) === remoteSourceKey(origin));
  }
  private async perform<T>(
    origin: RemotePaneOrigin,
    label: string,
    execution: StoredExecution,
    action: RemoteExecutionAction["action"],
    writable: boolean,
    call: (scope: RemoteSourceScope, id: string) => Promise<T>,
  ) {
    if (this.forSource(origin).some((item) => item.executionId === execution.id))
      throw Error("原执行操作待核对，不会重复提交。");
    if (origin.primaryInstanceId !== this.devices.sources.owner)
      throw beforeRemoteDispatch("原执行操作属于其他主 Server。");
    const scope = this.devices.sources.capture({ hostId: origin.hostId, instanceId: origin.instanceId }, writable);
    const proof: RemoteExecutionAction = {
      id: randomId(),
      origin: Object.freeze({ ...origin }),
      label,
      executionId: execution.id,
      conversationId: execution.conversationId,
      agentId: execution.agentId,
      action,
      busy: true,
    };
    const token = ++this.serial;
    this.tokens.set(proof.id, token);
    this.scopes.set(proof.id, scope);
    this.put(proof);
    try {
      const value = await call(scope, proof.id);
      this.devices.sources.assert(scope);
      if (this.tokens.get(proof.id) !== token) throw Error("原操作期间来源已变化，请只读核对原请求。");
      this.remove(proof.id);
      return value;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "beforeDispatch" in error &&
        error.beforeDispatch === true &&
        this.tokens.get(proof.id) === token
      )
        this.remove(proof.id);
      else if (this.tokens.get(proof.id) === token)
        this.put({ ...proof, busy: false, error: errorMessage(error, "原执行操作结果待核对，不会重新提交。") });
      throw error;
    }
  }
  run(
    origin: RemotePaneOrigin,
    label: string,
    execution: StoredExecution,
    action: "cancelExecution" | "reconcileExecution",
  ) {
    const target = { hostId: origin.hostId, instanceId: origin.instanceId };
    return this.perform(origin, label, execution, action, false, async (scope, id) => {
      const result = await this.devices.mutation(
        target,
        () =>
          action === "cancelExecution"
            ? this.devices.bridge.cancelRemoteExecution({ ...target, requestId: id, executionId: execution.id })
            : this.devices.bridge.reconcileRemoteExecution({ ...target, requestId: id, executionId: execution.id }),
        { requestId: id, action },
        scope,
      );
      // mutation already verified the original accepted broker operation; this read only resolves its execution projection.
      const value =
        result ??
        (await this.read(origin, () => this.devices.bridge.remoteExecution({ ...target, executionId: execution.id })));
      this.devices.sources.assert(scope);
      if (
        value.id !== execution.id ||
        value.conversationId !== execution.conversationId ||
        value.agentId !== execution.agentId
      )
        throw Error("执行回执不属于原目标，请保留操作核对。");
      return value;
    });
  }
  // Broker runtime-actions maps respond to executionId; the UUID still binds its full response hash.
  respond(
    origin: RemotePaneOrigin,
    label: string,
    execution: StoredExecution,
    response: Parameters<DesktopBridge["respond"]>[0],
  ) {
    const target = { hostId: origin.hostId, instanceId: origin.instanceId };
    return this.perform(origin, label, execution, "respond", true, async (scope, id) => {
      const value = await this.devices.mutation(
        target,
        () => this.devices.bridge.respondRemote({ ...target, requestId: id, response }),
        { requestId: id, action: "respond" },
        scope,
      );
      if (value?.responded !== true) throw Error("审批答复回执缺失，请保留原请求核对。");
    });
  }
  async check(id: string) {
    const proof = this.state.records.find((item) => item.id === id);
    if (!proof || proof.busy) return;
    const token = ++this.serial;
    this.tokens.set(proof.id, token);
    try {
      if (proof.origin.primaryInstanceId !== this.devices.sources.owner) throw Error("请回原主 Server 来源只读核对。");
      const target = { hostId: proof.origin.hostId, instanceId: proof.origin.instanceId };
      this.scopes.set(proof.id, this.devices.sources.capture(target, false));
      this.put({ ...proof, busy: true });
      const operations = await this.read(proof.origin, () => this.devices.bridge.remoteRuntimeOperations(target));
      const operation = operations.find((item) => item.requestId === proof.id);
      if (
        !operation ||
        operation.hostId !== target.hostId ||
        operation.instanceId !== target.instanceId ||
        operation.action !== proof.action ||
        operation.target !== proof.executionId ||
        !["accepted", "rejected"].includes(operation.state)
      )
        throw Error("尚不能确认原执行操作；保留原记录，不会重复提交。");
      if (this.tokens.get(proof.id) === token) this.remove(proof.id);
    } catch (error) {
      if (this.tokens.get(proof.id) === token)
        this.put({ ...proof, busy: false, error: errorMessage(error, "原执行操作仍待核对。") });
    }
  }
}
