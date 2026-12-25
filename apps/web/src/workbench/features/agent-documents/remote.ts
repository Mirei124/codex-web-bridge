import { randomId } from "../../random-id";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import { AgentDocumentsClient, type AgentDocumentsBridge } from "./client";
import { DevicesClient } from "../devices/client";
export class RemoteAgentDocumentsAdapter {
  readonly documents: AgentDocumentsClient;
  readonly target: RemoteTarget;
  private connected = false;
  private generation = 0;
  constructor(
    readonly devices: DevicesClient,
    target: RemoteTarget,
  ) {
    this.target = { ...target };
    const bridge: AgentDocumentsBridge = {
      agentDocuments: (agentId) => this.read(() => devices.bridge.remoteAgentDocuments({ ...this.target, agentId })),
      undoAgentMemory: async (input) => {
        const generation = this.generation;
        this.check(generation);
        const requestId = randomId();
        const result = await devices.mutation(this.target, () => {
          this.check(generation);
          return devices.bridge.undoRemoteAgentMemory({ ...this.target, requestId, ...input });
        });
        if (!this.connected || generation !== this.generation || result === undefined)
          throw Error("原撤销结果未确认，请只读核对，不要重复发送。");
        return result;
      },
      saveAgentDocument: async (input) => {
        const generation = this.generation;
        this.check(generation);
        const requestId = randomId();
        const result = await devices.mutation(this.target, () => {
          this.check(generation);
          return devices.bridge.saveRemoteAgentDocument({ ...this.target, requestId, ...input });
        });
        if (!this.connected || generation !== this.generation || result === undefined)
          throw Error("原提交结果未确认，请只读核对，不要重复发送。");
        return result;
      },
    };
    this.documents = new AgentDocumentsClient(bridge);
  }
  connection(connected: boolean, generation: number) {
    this.connected = connected;
    this.generation = generation;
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
}
