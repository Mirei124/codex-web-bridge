import { randomId } from "../../random-id";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import { isKnowledgeHistoryRead, type RemoteMutationResult } from "@cwb/runtime-core";
import { DevicesClient } from "../devices/client";
import { KnowledgeClient, type KnowledgeBridge } from "./client";
/** Device-global documents use the existing drafts/CAS without local catalogs or SSE. */
export class RemoteKnowledgeAdapter {
  readonly knowledge: KnowledgeClient;
  readonly target: RemoteTarget;
  private readonly owner: string | undefined;
  private connected = false;
  private generation = 0;
  constructor(
    readonly devices: DevicesClient,
    target: RemoteTarget,
  ) {
    this.target = { ...target };
    this.owner = devices.sources.owner;
    const bridge: KnowledgeBridge = {
      knowledgeHistory: (command) =>
        isKnowledgeHistoryRead(command)
          ? this.read(() => devices.bridge.remoteKnowledgeHistory({ ...this.target, command }))
          : this.mutate(
              (requestId) => devices.bridge.mutateRemoteKnowledgeHistory({ ...this.target, requestId, command }),
              "knowledgeHistory",
            ),
      knowledgeList: (query) => this.read(() => devices.bridge.remoteKnowledgeList({ ...this.target, ...query })),
      knowledgeDocument: (documentId) =>
        this.read(() => devices.bridge.remoteKnowledgeDocument({ ...this.target, documentId })),
      pinKnowledgeDocument: (pins) =>
        this.mutate(
          (requestId) => devices.bridge.pinRemoteKnowledge({ ...this.target, requestId, pins }),
          "pinKnowledge",
        ),
      createKnowledgeDocument: (document) =>
        this.mutate((requestId) => devices.bridge.createRemoteKnowledge({ ...this.target, requestId, document })),
      saveKnowledgeDocument: (input) => {
        const { id, ...document } = input;
        return this.mutate((requestId) =>
          devices.bridge.saveRemoteKnowledge({ ...this.target, requestId, documentId: id, document }),
        );
      },
    };
    this.knowledge = new KnowledgeClient(bridge);
  }
  connection(connected: boolean, generation: number) {
    this.connected = connected;
    this.generation = generation;
  }
  private check(generation: number) {
    if (!this.connected || generation !== this.generation || this.devices.sources.owner !== this.owner)
      throw Object.assign(Error("设备连接已变化，请重新连接并核对。"), { statusCode: 409 });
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
  private async mutate<T>(
    call: (requestId: string) => Promise<RemoteMutationResult<T>>,
    action?: "pinKnowledge" | "knowledgeHistory",
  ): Promise<T> {
    const generation = this.generation;
    this.check(generation);
    const requestId = randomId();
    const result = await this.devices.mutation(
      this.target,
      () => {
        this.check(generation);
        return call(requestId);
      },
      action ? { action, requestId } : undefined,
    );
    if (!this.connected || generation !== this.generation || result === undefined)
      throw Error("原提交结果未确认，请只读核对，不要重复发送。");
    return result;
  }
}
