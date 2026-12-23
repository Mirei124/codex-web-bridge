import { randomId } from "../../random-id";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import type { RemoteDirectorySelection, NativeMcpSource, RemoteEngineSourceSelection } from "@cwb/runtime-core";
import { DevicesClient } from "../devices/client";
import { ResourceClient, type ResourceBridge } from "./client";
/** No local event or catalog can enter a device-scoped resource library. */
export class RemoteResourcesAdapter {
  readonly resources: ResourceClient;
  readonly target: RemoteTarget;
  private connected = false;
  private generation = 0;
  private grants = new Map<string, RemoteDirectorySelection>();
  private mcpGrants = new Map<string, RemoteEngineSourceSelection>();
  chooseDirectory: () => Promise<string | undefined> = async () => undefined;
  chooseMcpFile: (source: NativeMcpSource) => Promise<string | undefined> = async () => undefined;
  constructor(
    readonly devices: DevicesClient,
    target: RemoteTarget,
  ) {
    this.target = { ...target };
    const bridge: ResourceBridge = {
      chooseNativeMcpFile: (source) => this.chooseMcpFile(source),
      previewNativeMcpImport: (input) =>
        input.source === "json"
          ? this.read(() => devices.bridge.previewRemoteMcpImport({ ...this.target, ...input }))
          : this.read(() => {
              const { source, path } = input;
              const selected = this.mcpGrants.get(`${source}:${path}`);
              if (!selected || !(Date.parse(selected.expiresAt) > Date.now()))
                throw Object.assign(Error("请重新选择此设备的专用 MCP 来源文件。"), { statusCode: 400 });
              return devices.bridge.previewRemoteMcpImport({
                ...this.target,
                source,
                selectionId: selected.selectionId,
              });
            }),
      confirmNativeMcpImport: (previewId) => {
        const source = this.resources.imports.getState().preview?.source;
        if (!source || this.resources.imports.getState().preview?.id !== previewId)
          return Promise.reject(Object.assign(Error("请先在此设备预览 MCP 来源。"), { statusCode: 400 }));
        return this.mutate((requestId) =>
          devices.bridge.confirmRemoteMcpImport({ ...this.target, requestId, previewId, source }),
        );
      },
      nativeMcpImportReceipt: (previewId) =>
        this.read(() => devices.bridge.remoteMcpImportReceipt({ ...this.target, previewId })),
      nativeMcpImportRecords: () => this.read(() => devices.bridge.remoteMcpImportRecords(this.target)),
      skillResources: () => this.read(() => devices.bridge.remoteSkills(this.target)),
      nativeResourceDiscovery: () => this.read(() => devices.bridge.remoteNativeResourceDiscovery(this.target)),
      mcpDetails: (resourceId) => this.read(() => devices.bridge.remoteMcpDetails({ ...this.target, resourceId })),
      testMcp: ({ id: resourceId, expectedRevision }) =>
        this.mutate((requestId) =>
          devices.bridge.testRemoteMcp({ ...this.target, requestId, resourceId, expectedRevision }),
        ),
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
      restoreDiscoveredSkill: async (resourceId) => {
        await this.mutate((requestId) =>
          devices.bridge.restoreRemoteDiscoveredSkill({ ...this.target, requestId, resourceId }),
        );
      },
      deleteSkillResource: async (input) => {
        const { id: resourceId, agentIds } = typeof input === "string" ? { id: input } : input;
        await this.mutate((requestId) =>
          devices.bridge.removeRemoteSkill({
            ...this.target,
            requestId,
            resourceId,
            ...(agentIds === undefined ? {} : { agentIds }),
          }),
        );
      },
      createMcpResource: async (resource) => {
        const generation = this.generation;
        try {
          return await this.mutate((requestId) =>
            devices.bridge.createRemoteMcp({ ...this.target, requestId, resource }),
          );
        } catch (error) {
          // A rejected create is not proof of a duplicate name. Re-read only
          // this device's public catalog before explaining the conflict.
          if (
            error instanceof Error &&
            (error as Error & { statusCode?: number }).statusCode === 409 &&
            !("beforeDispatch" in error && error.beforeDispatch) &&
            this.connected &&
            this.generation === generation
          ) {
            const catalog = await this.read(() => devices.bridge.remoteMcp(this.target)).catch(() => undefined);
            const identity = (name: string) => name.trim().normalize("NFC").toLowerCase();
            if (
              this.connected &&
              this.generation === generation &&
              catalog?.some((item) => item.id !== resource.id && identity(item.name) === identity(resource.name))
            )
              throw Object.assign(Error("此设备已有同名 MCP，请编辑已有登记或更换名称。"), { statusCode: 409 });
          }
          throw error;
        }
      },
      updateMcpResource: (input) => {
        const { id, ...patch } = input;
        return this.mutate((requestId) =>
          devices.bridge.updateRemoteMcp({ ...this.target, requestId, resourceId: id, patch }),
        );
      },
      deleteMcpResource: async (input) => {
        const { id: resourceId, agentIds } = typeof input === "string" ? { id: input } : input;
        await this.mutate((requestId) =>
          devices.bridge.removeRemoteMcp({
            ...this.target,
            requestId,
            resourceId,
            ...(agentIds === undefined ? {} : { agentIds }),
          }),
        );
      },
      selectAgentResources: (input) =>
        this.mutate(
          (requestId) => devices.bridge.selectRemoteAgentResources({ ...this.target, requestId, ...input }),
          "selectAgentResources",
        ),
    };
    this.resources = new ResourceClient(bridge);
  }
  connection(connected: boolean, generation: number) {
    if (!connected || generation !== this.generation) {
      this.grants.clear();
      this.mcpGrants.clear();
    }
    this.connected = connected;
    this.generation = generation;
  }
  selectMcp(selection: RemoteEngineSourceSelection, source: NativeMcpSource, generation: number) {
    this.check(generation);
    if (
      selection.hostId !== this.target.hostId ||
      selection.instanceId !== this.target.instanceId ||
      selection.kind !== (source === "codex" ? "codex-mcp" : "claude-mcp") ||
      !(Date.parse(selection.expiresAt) > Date.now())
    )
      throw Object.assign(Error("MCP 来源不属于当前设备、用途或已过期。"), { statusCode: 400 });
    this.mcpGrants.set(`${source}:${selection.path}`, selection);
    return selection.path;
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
    action?: import("@cwb/runtime-core").RemoteMutation["action"],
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
      action ? { requestId, action } : undefined,
    );
    if (!this.connected || generation !== this.generation || result === undefined)
      throw Error("结果未确认，请只读核对原操作，不要重复提交。");
    return result;
  }
}
