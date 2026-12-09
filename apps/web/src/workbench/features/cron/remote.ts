import { randomId } from "../../random-id";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import type { RemoteMutation, RemoteMutationResult } from "@cwb/runtime-core";
import { DevicesClient } from "../devices/client";
import { CronClient, type CronBridge } from "./client";
const actions = new Set([
  "createCronPlan",
  "updateCronPlan",
  "setCronPlanEnabled",
  "runCronPlan",
  "stopCronBash",
  "cancelCronPending",
  "removeCronPlan",
]);
export const isCronOperation = (op: RemoteMutation) =>
  actions.has(op.action) && ["sending", "unknown"].includes(op.state);
export class RemoteCronAdapter {
  readonly cron: CronClient;
  readonly target: RemoteTarget;
  private connected = false;
  private generation = 0;
  constructor(
    readonly devices: DevicesClient,
    target: RemoteTarget,
  ) {
    this.target = { ...target };
    const bridge: CronBridge = {
      cronRunDetails: ({ runId }) => this.read(() => devices.bridge.remoteCronRunDetails({ ...this.target, runId })),
      cronSnapshot: () => this.read(() => devices.bridge.remoteCronSnapshot(this.target)),
      cronManualReceipt: (input) =>
        this.read(() =>
          devices.bridge.remoteCronManualReceipt({
            ...this.target,
            planId: input.id,
            manualRequestId: input.requestId,
          }),
        ),
      createCronPlan: (plan) =>
        this.mutate((requestId) => devices.bridge.createRemoteCronPlan({ ...this.target, requestId, plan })),
      editCronPlan: ({ id, ...patch }) =>
        this.mutate((requestId) =>
          devices.bridge.updateRemoteCronPlan({ ...this.target, requestId, planId: id, patch }),
        ),
      enableCronPlan: ({ id, enabled }) =>
        this.mutate((requestId) =>
          devices.bridge.enableRemoteCronPlan({ ...this.target, requestId, planId: id, enabled }),
        ),
      runCronPlan: ({ id, requestId: manualRequestId, ...confirmed }) =>
        this.mutate((requestId) =>
          devices.bridge.runRemoteCronPlan({ ...this.target, requestId, planId: id, manualRequestId, ...confirmed }),
        ),
      stopCronBash: ({ id, runId }) =>
        this.mutate((requestId) => devices.bridge.stopRemoteCronBash({ ...this.target, requestId, planId: id, runId })),
      cancelCronPending: async ({ id, runId }) => {
        await this.mutate((requestId) =>
          devices.bridge.cancelRemoteCronPending({ ...this.target, requestId, planId: id, runId }),
        );
      },
      deleteCronPlan: async (id) => {
        await this.mutate((requestId) =>
          devices.bridge.removeRemoteCronPlan({ ...this.target, requestId, planId: id }),
        );
      },
    };
    this.cron = new CronClient(bridge);
  }
  connection(connected: boolean, generation: number) {
    this.connected = connected;
    this.generation = generation;
  }
  invalidate() {
    this.cron.invalidate();
  }
  restore(op: RemoteMutation) {
    if (op.hostId !== this.target.hostId || !isCronOperation(op)) return;
    // Old service instances may be inspected on the newly connected instance, never replayed.
    this.cron.restoreUnknown({
      intent:
        op.action === "runCronPlan" && op.cronManual
          ? { kind: "run", input: { id: op.cronManual.planId, requestId: op.cronManual.manualRequestId } }
          : { kind: "restored", input: { id: op.target }, action: op.action },
      observed: false,
      requestId: op.requestId,
      instanceId: op.instanceId,
    });
  }
  private check(generation: number) {
    if (!this.connected || generation !== this.generation)
      throw Object.assign(Error("设备连接已变化，请重新连接核对。"), { statusCode: 409 });
  }
  private async read<T>(call: () => Promise<T>) {
    const generation = this.generation;
    this.check(generation);
    const result = await this.devices.workspaceRead(this.target.hostId, () => {
      this.check(generation);
      return call();
    });
    this.check(generation);
    return result;
  }
  private async mutate<T>(call: (requestId: string) => Promise<RemoteMutationResult<T>>): Promise<T> {
    const generation = this.generation;
    this.check(generation);
    const requestId = randomId();
    const result = await this.devices.mutation(this.target, () => {
      this.check(generation);
      return call(requestId);
    });
    if (!this.connected || generation !== this.generation || result === undefined)
      throw Error("原提交结果未确认，请只读核对，不要重复发送。");
    return result;
  }
}
