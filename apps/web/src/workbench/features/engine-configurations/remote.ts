import { randomId } from "../../random-id";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import type { RemoteEngineSourceSelection, RemoteEngineSourceKind, RemoteMutationResult } from "@cwb/runtime-core";
import { DevicesClient } from "../devices/client";
import { EngineConfigurationsClient, type EngineConfigurationsBridge } from "./client";
export const sourceKindForFile = (kind: "config" | "auth" | "claude-config"): RemoteEngineSourceKind =>
  kind === "config" ? "codex-config" : kind === "auth" ? "codex-auth" : "claude-config";
export class RemoteEngineConfigurationsAdapter {
  readonly configurations: EngineConfigurationsClient;
  readonly target: RemoteTarget;
  private connected = false;
  private generation = 0;
  private grants = new Map<string, RemoteEngineSourceSelection>();
  chooseFile: (kind: "config" | "auth" | "claude-config") => Promise<string | undefined> = async () => undefined;
  constructor(
    readonly devices: DevicesClient,
    target: RemoteTarget,
  ) {
    this.target = { ...target };
    const bridge: EngineConfigurationsBridge = {
      engineConfigurations: () => this.read(() => devices.bridge.remoteEngineConfigurations(this.target)),
      engineDiagnostics: ({ command }) =>
        this.read(() => devices.bridge.engineDiagnostics({ target: this.target, command })),
      chooseNativeEngineFile: (kind) => this.chooseFile(kind),
      createEngineConfiguration: (configuration) => {
        if (!configuration.engine) throw Object.assign(Error("请选择明确的引擎。"), { statusCode: 400 });
        return this.mutate((requestId) =>
          devices.bridge.createRemoteEngineConfiguration({
            ...this.target,
            requestId,
            configuration: { ...configuration, engine: configuration.engine! },
          }),
        );
      },
      updateEngineConfiguration: (input) => {
        const { id, engine, ...patch } = input;
        if (!engine) throw Object.assign(Error("请选择明确的引擎。"), { statusCode: 400 });
        return this.mutate((requestId) =>
          devices.bridge.updateRemoteEngineConfiguration({
            ...this.target,
            requestId,
            configurationId: id,
            engine,
            patch,
          }),
        );
      },
      deleteEngineConfiguration: async (input) => {
        if (typeof input === "string") throw Object.assign(Error("删除需明确配置与引擎。"), { statusCode: 400 });
        await this.mutate((requestId) =>
          devices.bridge.removeRemoteEngineConfiguration({
            ...this.target,
            requestId,
            configurationId: input.id,
            engine: input.engine,
          }),
        );
      },
      previewCodexImport: (input) =>
        this.read(() =>
          devices.bridge.previewRemoteEngineImport({
            ...this.target,
            engine: "codex",
            configSelectionId: this.grant("codex-config", input.configPath),
            ...(input.authPath === undefined ? {} : { authSelectionId: this.grant("codex-auth", input.authPath) }),
          }),
        ),
      previewClaudeImport: (input) =>
        this.read(() =>
          devices.bridge.previewRemoteEngineImport({
            ...this.target,
            engine: "claude",
            configSelectionId: this.grant("claude-config", input.configPath),
          }),
        ),
      previewChatgptAuthImport: (input) =>
        this.read(() =>
          devices.bridge.previewRemoteEngineAuthImport({
            ...this.target,
            configurationId: input.id,
            expectedRevision: input.expectedRevision,
            authSelectionId: this.grant("codex-auth", input.authPath),
          }),
        ),
      confirmCodexImport: (previewId) =>
        this.mutate((requestId) =>
          devices.bridge.confirmRemoteEngineImport({ ...this.target, requestId, engine: "codex", previewId }),
        ),
      confirmClaudeImport: (previewId) =>
        this.mutate((requestId) =>
          devices.bridge.confirmRemoteEngineImport({ ...this.target, requestId, engine: "claude", previewId }),
        ),
      confirmChatgptAuthImport: (input) =>
        this.mutate((requestId) =>
          devices.bridge.confirmRemoteEngineAuthImport({
            ...this.target,
            requestId,
            configurationId: input.id,
            previewId: input.previewId,
          }),
        ),
      engineImportReceipt: (input) =>
        this.read(() => devices.bridge.remoteEngineImportReceipt({ ...this.target, ...input })),
    };
    this.configurations = new EngineConfigurationsClient(bridge);
    this.configurations.connectSource({ status: "ready", instanceId: target.instanceId });
  }
  defaults() {
    return this.read(() => this.devices.bridge.remoteWorkbenchPreferences(this.target));
  }
  clearSourceGrants() {
    this.grants.clear();
  }
  async authorizeSource(input: { purpose: RemoteEngineSourceKind; path: string }) {
    const generation = this.generation;
    const selection = await this.read(() =>
      this.devices.bridge.selectRemoteEngineSource({ ...this.target, kind: input.purpose, path: input.path }),
    );
    return { path: this.select(selection, input.purpose, generation) };
  }
  connection(connected: boolean, generation: number) {
    if (!connected || generation !== this.generation) this.grants.clear();
    this.connected = connected;
    this.generation = generation;
  }
  invalidateSources() {
    const state = this.configurations.getState();
    this.configurations.patch("importPaths", {});
    this.configurations.patch("authPath", undefined);
    if (!state.importUnknown) this.configurations.patch("preview", undefined);
    if (state.authImport && !state.authImport.unknown)
      this.configurations.patch("authImport", { id: state.authImport.id, revision: state.authImport.revision });
  }
  private check(generation: number) {
    if (!this.connected || generation !== this.generation)
      throw Object.assign(Error("设备连接已变化，请重新连接核对。"), { statusCode: 409 });
  }
  select(selection: RemoteEngineSourceSelection, kind: RemoteEngineSourceKind, generation: number) {
    this.check(generation);
    if (
      selection.hostId !== this.target.hostId ||
      selection.instanceId !== this.target.instanceId ||
      selection.kind !== kind ||
      !(Date.parse(selection.expiresAt) > Date.now())
    )
      throw Object.assign(Error("来源选择不属于当前设备、用途或已失效。"), { statusCode: 400 });
    this.grants.set(`${kind}:${selection.path}`, selection);
    return selection.path;
  }
  private grant(kind: RemoteEngineSourceKind, path: string) {
    const selected = this.grants.get(`${kind}:${path}`);
    if (!selected || !(Date.parse(selected.expiresAt) > Date.now()))
      throw Object.assign(Error("请重新选择当前设备的原生来源文件。"), { statusCode: 409 });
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
  private async mutate<T>(call: (requestId: string) => Promise<RemoteMutationResult<T>>): Promise<T> {
    const generation = this.generation;
    this.check(generation);
    const requestId = randomId();
    const result = await this.devices.mutation(this.target, () => {
      this.check(generation);
      return call(requestId);
    });
    if (!this.connected || generation !== this.generation || result === undefined)
      throw Error("原操作结果未确认，请只读核对，不要重复提交。");
    return result;
  }
}
