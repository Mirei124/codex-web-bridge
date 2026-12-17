import type { DesktopBridge, RemoteTarget } from "@cwb/desktop-contracts";
import type { Conversation, ProjectMutation, RemoteDirectorySelection } from "@cwb/runtime-core";
import { DevicesClient } from "../devices/client";
import { ProjectClient, type ProjectBridge } from "./client";
/** Reuses project drafts/CAS while binding every capability to one execution device and instance. */
export class RemoteProjectsAdapter {
  readonly projects: ProjectClient;
  readonly target: RemoteTarget;
  private generation = 0;
  private connected = false;
  private grants = new Map<string, RemoteDirectorySelection>();
  constructor(
    readonly devices: DevicesClient,
    target: RemoteTarget,
  ) {
    this.target = { ...target };
    const bridge: ProjectBridge = {
      projects: () => this.read(() => devices.bridge.remoteProjects(this.target)),
      project: (projectId) => this.read(() => devices.bridge.remoteProject({ ...this.target, projectId })),
      projectOperation: (requestId) =>
        this.read(() => devices.bridge.remoteProjectOperation({ ...this.target, requestId })),
      createProject: (input) =>
        this.projectMutation(input.requestId, () =>
          devices.bridge.createRemoteProject({
            ...this.target,
            requestId: input.requestId,
            project: {
              id: input.id,
              name: input.name,
              selectionId: this.grant(input.cwd).selectionId,
              ...(input.group === undefined ? {} : { group: input.group }),
              ...(input.defaultAgentId === undefined ? {} : { defaultAgentId: input.defaultAgentId }),
            },
          }),
        ),
      updateProject: (input) =>
        this.projectMutation(input.requestId, () =>
          devices.bridge.updateRemoteProject({
            ...this.target,
            requestId: input.requestId,
            projectId: input.id,
            patch: {
              expectedRevision: input.expectedRevision,
              ...(input.name === undefined ? {} : { name: input.name }),
              ...(input.group === undefined ? {} : { group: input.group }),
              ...(input.defaultAgentId === undefined ? {} : { defaultAgentId: input.defaultAgentId }),
              ...(input.archived === undefined ? {} : { archived: input.archived }),
              ...(input.cwd === undefined ? {} : { selectionId: this.grant(input.cwd).selectionId }),
            },
          }),
        ),
      createConversation: (input) => this.conversation(input),
      snapshot: () => this.read(async () => (await devices.bridge.remoteSnapshot(this.target)).snapshot),
      onRuntimeEvent: () => () => {}, // Local project events must never enter this remote catalog.
    };
    this.projects = new ProjectClient(bridge);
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
  select(selection: RemoteDirectorySelection, generation: number): string {
    this.check(generation);
    if (
      selection.hostId !== this.target.hostId ||
      selection.instanceId !== this.target.instanceId ||
      !Number.isFinite(Date.parse(selection.expiresAt)) ||
      Date.parse(selection.expiresAt) <= Date.now()
    )
      throw Object.assign(Error("目录选择不属于当前设备或已失效。"), { statusCode: 400 });
    this.grants.set(selection.path, selection);
    return selection.path;
  }
  private grant(path: string) {
    const grant = this.grants.get(path);
    if (!grant || Date.parse(grant.expiresAt) <= Date.now())
      throw Object.assign(Error("此目录选择已失效，请重新选择远端目录。"), { statusCode: 400 });
    return grant;
  }
  private async read<T>(read: () => Promise<T>) {
    const generation = this.generation;
    this.check(generation);
    const result = await this.devices.workspaceRead(this.target.hostId, () => {
      this.check(generation);
      return read();
    });
    this.check(generation);
    return result;
  }
  private async projectMutation(
    requestId: string,
    call: () => ReturnType<DesktopBridge["createRemoteProject"]>,
  ): Promise<ProjectMutation> {
    const generation = this.generation;
    this.check(generation);
    const receipt = await this.devices.mutation(this.target, () => {
      this.check(generation);
      return call();
    });
    if (!this.connected || generation !== this.generation)
      throw Error("连接已变化，请只读核对原项目操作，不要重复提交。");
    return receipt ?? this.read(() => this.devices.bridge.remoteProjectOperation({ ...this.target, requestId }));
  }
  private async conversation(input: Parameters<DesktopBridge["createConversation"]>[0]): Promise<Conversation> {
    const generation = this.generation;
    this.check(generation);
    const result = await this.devices.mutation(this.target, () => {
      this.check(generation);
      return this.devices.bridge.createRemoteConversation({
        ...this.target,
        requestId: input.id,
        conversation: {
          id: input.id,
          agentId: input.agentId,
          projectId: input.projectId,
          title: input.title,
          ...(input.cwd ? { selectionId: this.grant(input.cwd).selectionId } : {}),
        },
      });
    });
    if (!this.connected || generation !== this.generation) throw Error("连接已变化，请只读核对原会话，不要重复创建。");
    if (result) return result;
    const snapshot = await this.read(async () => (await this.devices.bridge.remoteSnapshot(this.target)).snapshot);
    const conversation = snapshot.conversations.find((conversation) => conversation.id === input.id);
    if (!conversation) throw Error("原会话尚未确认，请只读核对。");
    return conversation;
  }
}
