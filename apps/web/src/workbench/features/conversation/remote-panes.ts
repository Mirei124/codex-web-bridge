import { RemoteExecutionActions } from "./remote-actions";
import type { RemoteTarget } from "@cwb/desktop-contracts";
import { IntentStore } from "../../store/intent-store";
import { ConversationPaneClient } from "./pane-client";
import type { DevicesClient } from "../devices/client";
import { remoteSourceKey, assertRemoteSnapshot } from "../devices/source-scope";
export interface RemotePaneOrigin extends RemoteTarget {
  readonly primaryInstanceId: string;
}
/** Same pane state machine, with immutable primary-owner/device/worker identity. */
export class RemoteConversationPanes extends IntentStore<{ revision: number }> {
  protected state = { revision: 0 };
  private clients = new Map<string, ConversationPaneClient>();
  private epochs = new Map<string, { marker: string; epoch: number }>();
  readonly actions: RemoteExecutionActions;
  constructor(readonly devices: DevicesClient) {
    super();
    this.actions = new RemoteExecutionActions(devices, (origin, work) => this.read(origin, work));
    devices.subscribe(this.sync);
  }
  private connection(client: ConversationPaneClient) {
    const origin = client.origin;
    if (origin.kind !== "remote") throw Error("远端消息来源无效。");
    const state = this.devices.getSnapshot();
    const marker = JSON.stringify([
      this.devices.sources.primaryEpoch,
      state.connections[origin.hostId] ?? 0,
      this.devices.sources.remoteEpoch(origin.hostId),
    ]);
    const key = remoteSourceKey({ primaryInstanceId: origin.primaryInstanceId!, ...origin });
    const previous = this.epochs.get(key);
    const epoch = previous?.marker === marker ? previous.epoch : (previous?.epoch ?? 0) + 1;
    this.epochs.set(key, { marker, epoch });
    return {
      epoch,
      connected:
        this.devices.sources.ownerAvailable &&
        origin.primaryInstanceId === this.devices.sources.owner &&
        state.states[origin.hostId]?.phase === "connected" &&
        state.states[origin.hostId]?.runtime?.instanceId === origin.instanceId,
    };
  }
  sync = () => {
    for (const client of this.clients.values()) {
      const state = this.connection(client);
      client.connect(state.connected, state.epoch);
    }
  };
  async read<T>(origin: RemotePaneOrigin, work: () => Promise<T>) {
    if (origin.primaryInstanceId !== this.devices.sources.owner)
      throw Error("原来源属于其他主 Server，不能借当前来源核对。");
    const scope = this.devices.sources.capture({ hostId: origin.hostId, instanceId: origin.instanceId }, false);
    return this.devices.workspaceRead(origin.hostId, async () => {
      this.devices.sources.assert(scope, true);
      const value = await work();
      this.devices.sources.assert(scope);
      return value;
    });
  }
  get(origin: RemotePaneOrigin, conversationId: string, agentId: string, label: string) {
    const { primaryInstanceId, ...target } = origin;
    if (!primaryInstanceId) throw Error("主 Server 来源尚未读取，不能建立远端消息意图。");
    const sourceKey = remoteSourceKey({ ...target, primaryInstanceId });
    const key = JSON.stringify([sourceKey, conversationId]);
    const existing = this.clients.get(key);
    if (existing) {
      if (existing.agentId !== agentId) throw Error("普通会话的固定 Agent 不匹配。");
      return existing;
    }
    const quick = this.devices.quickAdapter(target, undefined, primaryInstanceId);
    const capture = (writable: boolean) => {
      if (this.devices.sources.owner !== primaryInstanceId)
        throw Object.assign(Error("原消息属于其他主 Server，请返回原来源核对。"), {
          beforeDispatch: true,
          statusCode: 400,
        });
      return this.devices.sources.capture(target, writable);
    };
    const write = async <T>(work: () => Promise<T>) => {
      try {
        return await work();
      } catch (error) {
        // Only our explicit pre-dispatch fence maps to the existing pane policy.
        // Bare HTTP 4xx or a late dispatched write remains unknown.
        if (error instanceof Error && "beforeDispatch" in error && error.beforeDispatch === true)
          throw Object.assign(new Error(error.message), { beforeDispatch: true, statusCode: 400 });
        throw error;
      }
    };
    const client = new ConversationPaneClient(
      { kind: "remote", ...target, primaryInstanceId, label },
      conversationId,
      agentId,
      {
        uploadImage: (input) =>
          this.read(origin, () => this.devices.bridge.uploadConversationImage({ ...input, remote: target })),
        send: (input) =>
          write(async () => {
            const scope = capture(true);
            const result = await this.devices.mutation(
              target,
              () => this.devices.bridge.sendRemoteMessage({ ...target, requestId: input.id, execution: input }),
              { requestId: input.id, action: "sendMessage" },
              scope,
            );
            if (!result) throw Error("原发送回执缺失，请只读核对。");
            return result;
          }),
        steer: (input) =>
          write(async () => {
            const scope = capture(true);
            const result = await this.devices.mutation(
              target,
              () => this.devices.bridge.steerRemoteMessage({ ...target, requestId: input.id, steering: input }),
              { requestId: input.id, action: "steerMessage" },
              scope,
            );
            if (!result) throw Error("原追加回执缺失，请只读核对。");
            return result;
          }),
        snapshot: async () => {
          const scope = capture(false);
          return this.devices.workspaceRead(target.hostId, async () => {
            this.devices.sources.assert(scope, true);
            const result = await this.devices.bridge.remoteSnapshot(target);
            this.devices.sources.assert(scope);
            assertRemoteSnapshot(result, target);
            return result.snapshot;
          });
        },
      },
      {
        read: () => quick.quick.messageDraft(quick.draftInstanceId, conversationId),
        setUpload: (id, uploaded, error) =>
          quick.quick.updateSourceImageUpload(quick.draftInstanceId, conversationId, id, uploaded, error),
        clear: (revision) => quick.quick.clearSourceMessage(quick.draftInstanceId, conversationId, revision),
      },
    );
    const connection = this.connection(client);
    client.connect(connection.connected, connection.epoch);
    this.clients.set(key, client);
    client.subscribe(() => this.update({ revision: this.state.revision + 1 }));
    return client;
  }
  all() {
    return [...this.clients.values()];
  }
}

const registries = new WeakMap<DevicesClient, RemoteConversationPanes>();
export function remotePaneRegistry(devices: DevicesClient) {
  let registry = registries.get(devices);
  if (!registry) registries.set(devices, (registry = new RemoteConversationPanes(devices)));
  return registry;
}
