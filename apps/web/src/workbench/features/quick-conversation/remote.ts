import { assertRemoteSnapshot } from "../devices/source-scope";
import { sameInitialExecutionPreferences, sameConversationImages } from "@cwb/runtime-core";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import type {
  ConversationStartInput,
  ConversationStartReceipt,
  RemoteDirectorySelection,
  RemoteMutationResult,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
import { randomId } from "../../random-id";
import type { DevicesClient } from "../devices/client";
import { PreferencesClient } from "../preferences/client";
import { QuickConversationClient } from "./client";
import { ConversationTitlesClient } from "./titles";
/** Fixed worker identity; paths are display values, mutations consume server-issued selections. */
export class RemoteQuickAdapter {
  readonly quick: QuickConversationClient;
  readonly preferences: PreferencesClient;
  readonly titles: ConversationTitlesClient;
  readonly deviceLabel: string;
  get draftInstanceId() {
    return `${this.target.hostId}:${this.target.instanceId}`;
  }
  private connected = false;
  private generation = 0;
  private grants = new Map<string, RemoteDirectorySelection>();
  private choose?: () => Promise<RemoteDirectorySelection | undefined>;
  setChoose(choose?: () => Promise<RemoteDirectorySelection | undefined>) {
    this.choose = choose;
  }
  private intents = new Map<string, ConversationStartInput>();
  constructor(
    readonly devices: DevicesClient,
    readonly target: RemoteTarget,
    choose?: () => Promise<RemoteDirectorySelection | undefined>,
    readonly primaryInstanceId = devices.sources.owner,
  ) {
    this.choose = choose;
    this.deviceLabel = devices.getSnapshot().hosts.find((host) => host.id === target.hostId)?.name ?? target.hostId;
    const chooseDirectory = async () => {
      const generation = this.generation;
      this.check(generation);
      const choose = this.choose;
      if (!choose) throw Object.assign(Error("目录选择界面未显示，请回到当前设备后选择。"), { statusCode: 400 });
      const selection = await choose();
      this.check(generation);
      if (!selection) return;
      this.rememberDirectory(selection);
      return selection.path;
    };
    this.quick = new QuickConversationClient({
      chooseDirectory,
      uploadConversationImage: (input) =>
        this.read(() => devices.bridge.uploadConversationImage({ ...input, remote: target })),
      agentEngineConfiguration: (agentId) =>
        this.read(() => devices.bridge.remoteAgentEngineConfiguration({ ...target, agentId })),
      startConversation: async (input) => {
        const { cwd, ...intent } = input;
        const generation = this.generation;
        let selectionId: string | undefined;
        if (cwd !== undefined) {
          try {
            let selection = this.grants.get(cwd);
            if (!selection || Date.parse(selection.expiresAt) <= Date.now()) {
              selection = await this.read(() => devices.bridge.selectRemoteDirectory({ ...target, path: cwd }));
              this.rememberDirectory(selection);
            }
            this.check(generation);
            selectionId = selection.selectionId;
          } catch (error) {
            // A failed directory read has not dispatched the first-message mutation.
            throw Object.assign(Error(errorMessage(error, "无法核对远端工作目录，请检查路径后重试。")), {
              statusCode: 400,
            });
          }
        }
        this.intents.set(input.id, input);
        const receipt = await this.mutate(() =>
          devices.bridge.startRemoteConversation({
            ...target,
            requestId: input.id,
            ...intent,
            ...(selectionId ? { selectionId } : {}),
          }),
        );
        return this.receipt(receipt, input.id);
      },
      conversationStartReceipt: async (requestId) =>
        this.receipt(
          await this.read(() => devices.bridge.remoteConversationStartReceipt({ ...target, requestId })),
          requestId,
        ),
    });
    this.preferences = new PreferencesClient({
      chooseDirectory,
      workbenchPreferences: () => this.read(() => devices.bridge.remoteWorkbenchPreferences(target)),
      saveWorkbenchPreferences: async ({ defaultCwd, ...input }) => {
        // Even an unchanged default directory needs a fresh current-connection grant.
        let grant = this.grants.get(defaultCwd);
        if (!grant || Date.parse(grant.expiresAt) <= Date.now())
          grant = await this.read(() => devices.bridge.selectRemoteDirectory({ ...target, path: defaultCwd }));
        this.grants.set(defaultCwd, grant);
        return this.mutate(() =>
          devices.bridge.saveRemoteWorkbenchPreferences({
            ...target,
            ...input,
            requestId: randomId(),
            selectionId: this.grant(defaultCwd).selectionId,
          }),
        );
      },
    });
    this.titles = new ConversationTitlesClient({
      snapshot: () =>
        this.read(async () => {
          const result = await devices.bridge.remoteSnapshot(target);
          assertRemoteSnapshot(result, target);
          return result.snapshot;
        }),
      renameConversation: (input) =>
        this.mutate(() => devices.bridge.renameRemoteConversation({ ...target, requestId: randomId(), ...input })),
    });
  }
  connection(connected: boolean, generation: number) {
    connected =
      connected &&
      !!this.primaryInstanceId &&
      this.primaryInstanceId === this.devices.sources.owner &&
      this.devices.sources.primaryReady;
    if (connected === this.connected && generation === this.generation) return;
    if (!connected || generation !== this.generation) this.grants.clear();
    this.connected = connected;
    this.generation = generation;
    const state = {
      status: connected ? ("ready" as const) : ("failed" as const),
      instanceId: `${this.target.hostId}:${this.target.instanceId}`,
    };
    this.quick.connect(state, generation);
    this.preferences.connect(state);
  }
  private check(generation: number) {
    if (
      !this.connected ||
      generation !== this.generation ||
      this.primaryInstanceId !== this.devices.sources.owner ||
      !this.devices.sources.primaryReady
    )
      throw Object.assign(Error("设备连接已变化，请重新连接。"), { statusCode: 409 });
  }
  rememberDirectory(selection: RemoteDirectorySelection) {
    this.check(this.generation);
    if (
      selection.hostId !== this.target.hostId ||
      selection.instanceId !== this.target.instanceId ||
      !Number.isFinite(Date.parse(selection.expiresAt)) ||
      Date.parse(selection.expiresAt) <= Date.now()
    )
      throw Object.assign(Error("目录授权不属于当前设备或已经过期。"), { statusCode: 409 });
    this.grants.set(selection.path, selection);
  }
  private grant(path: string) {
    const value = this.grants.get(path);
    if (!value || Date.parse(value.expiresAt) <= Date.now())
      throw Object.assign(Error("目录授权已失效，请重新选择远端目录。"), { statusCode: 400 });
    return value;
  }
  private receipt(receipt: ConversationStartReceipt, id: string): ConversationStartReceipt {
    const intent = this.intents.get(id);
    // Worker service verifies the original full intent hash before returning its redacted receipt.
    if (receipt.state !== "accepted" || !intent) return receipt;
    for (const field of ["id", "conversationId", "executionId", "agentId", "projectId", "preferencesRevision"] as const)
      if (receipt.intent[field] !== intent[field]) throw Error("回执与原首消息身份不符，请核对原记录。");
    if (
      !sameInitialExecutionPreferences(receipt.intent.initialExecutionPreferences, intent.initialExecutionPreferences)
    )
      throw Error("回执与原首消息模型/推理意图不符，请核对原记录。");
    if (
      !sameConversationImages(receipt.intent.images, intent.images) ||
      !sameConversationImages(receipt.execution.images, intent.images)
    )
      throw Error("回执与原首消息图片不符，请核对原记录。");
    return {
      ...receipt,
      intent: { ...receipt.intent, input: intent.input, ...(intent.cwd ? { cwd: intent.cwd } : {}) },
    };
  }
  private async read<T>(call: () => Promise<T>) {
    const generation = this.generation;
    this.check(generation);
    const scope = this.devices.sources.capture(this.target);
    const value = await this.devices.workspaceRead(this.target.hostId, () => {
      this.devices.sources.assert(scope, true);
      this.check(generation);
      return call();
    });
    this.check(generation);
    this.devices.sources.assert(scope);
    return value;
  }
  private async mutate<T>(call: () => Promise<RemoteMutationResult<T>>): Promise<T> {
    const generation = this.generation;
    this.check(generation);
    const scope = this.devices.sources.capture(this.target, true);
    const value = await this.devices.mutation(
      this.target,
      () => {
        this.check(generation);
        return call();
      },
      undefined,
      scope,
    );
    if (!this.connected || generation !== this.generation || value === undefined)
      throw Error("原操作结果待核对，不会重新提交。");
    return value;
  }
}
