import { randomId } from "../../random-id";
import type { DesktopBridge, RemoteTarget } from "@cwb/desktop-contracts";
import type { RemoteDirectorySelection } from "@cwb/runtime-core";
import { DevicesClient } from "../devices/client";
import { ResourceClient, type ResourceBridge } from "./client";
/** No local event or catalog can enter a device-scoped resource library. */
export class RemoteResourcesAdapter {
  readonly resources: ResourceClient;
  readonly target: RemoteTarget;
  private connected = false;
  private generation = 0;
  private grants = new Map<string, RemoteDirectorySelection>();
  chooseDirectory: () => Promise<string | undefined> = async () => undefined;
  constructor(
    readonly devices: DevicesClient,
    target: RemoteTarget,
  ) {
    this.target = { ...target };
    const bridge: ResourceBridge = {
      skillResources: () => this.read(() => devices.bridge.remoteSkills(this.target)),
      nativeResourceDiscovery: () => this.read(() => devices.bridge.remoteNativeResourceDiscovery(this.target)),
      mcpResources: () => this.read(() => devices.bridge.remoteMcp(this.target)),
      skillSource: (resourceId) => this.read(() => devices.bridge.remoteSkillSource({ ...this.target, resourceId })),
      agentResources: (agentId) => this.read(() => devices.bridge.remoteAgentResources({ ...this.target, agentId })),
      chooseSkillDirectory: () => this.chooseDirectory(),
      createSkillResource: (input) =>
        this.mutate((requestId) =>
          devices.bridge.createRemoteSkill({
            ...this.target,
            requestId,
            skill: { id: input.id, name: input.name, selectionId: this.grant(input.sourceRoot) },
          }),
        ),
      updateSkillResource: (input) =>
        this.mutate((requestId) =>
          devices.bridge.updateRemoteSkill({
            ...this.target,
            requestId,
            resourceId: input.id,
            patch: {
              name: input.name,
              expectedRevision: input.expectedRevision,
              ...(input.sourceRoot === undefined ? {} : { selectionId: this.grant(input.sourceRoot) }),
            },
          }),
        ),
      deleteSkillResource: async (resourceId) => {
        await this.mutate((requestId) => devices.bridge.removeRemoteSkill({ ...this.target, requestId, resourceId }));
      },
      createMcpResource: (resource) =>
        this.mutate((requestId) => devices.bridge.createRemoteMcp({ ...this.target, requestId, resource })),
      updateMcpResource: (input) => {
        const { id, ...patch } = input;
        return this.mutate((requestId) =>
          devices.bridge.updateRemoteMcp({ ...this.target, requestId, resourceId: id, patch }),
        );
      },
      deleteMcpResource: async (resourceId) => {
        await this.mutate((requestId) => devices.bridge.removeRemoteMcp({ ...this.target, requestId, resourceId }));
      },
      selectAgentResources: (input) =>
        this.mutate((requestId) => devices.bridge.selectRemoteAgentResources({ ...this.target, requestId, ...input })),
    };
    this.resources = new ResourceClient(bridge);
  }
  connection(connected: boolean, generation: number) {
    if (!connected || generation !== this.generation) this.grants.clear();
    this.connected = connected;
    this.generation = generation;
  }
  private check(generation: number) {
    if (!this.connected || generation !== this.generation)
      throw Object.assign(Error("设备连接已变化，请重新连接并核对。"), { statusCode: 409 });
  }
  select(selection: RemoteDirectorySelection, generation: number) {
    this.check(generation);
    if (
      selection.hostId !== this.target.hostId ||
      selection.instanceId !== this.target.instanceId ||
      !(Date.parse(selection.expiresAt) > Date.now())
    )
      throw Object.assign(Error("Skill来源选择不属于当前设备或已失效。"), { statusCode: 400 });
    this.grants.set(selection.path, selection);
    return selection.path;
  }
  private grant(path: string) {
    const selected = this.grants.get(path);
    if (!selected || !(Date.parse(selected.expiresAt) > Date.now()))
      throw Object.assign(Error("请重新选择远端Skill来源目录。"), { statusCode: 400 });
    return selected.selectionId;
  }
  private async read<T>(call: () => Promise<T>) {
    const generation = this.generation;
    this.check(generation);
    const value = await this.devices.workspaceRead(this.target.hostId, () => {
      this.check(generation);
      return call();
    });
    this.check(generation);
    return value;
  }
  private async mutate<T>(
    call: (id: string) => Promise<import("@cwb/runtime-core").RemoteMutationResult<T>>,
  ): Promise<T> {
    const generation = this.generation;
    this.check(generation);
    const requestId = randomId();
    const result = await this.devices.mutation(this.target, () => {
      this.check(generation);
      return call(requestId);
    });
    if (!this.connected || generation !== this.generation || result === undefined)
      throw Error("结果未确认，请只读核对原操作，不要重复提交。");
    return result;
  }
}
