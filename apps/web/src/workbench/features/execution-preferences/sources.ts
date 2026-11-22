import type { DesktopBridge, DesktopState, RemoteTarget } from "@cwb/desktop-contracts";
import type { DevicesClient } from "../devices/client";
import { ExecutionPreferencesRegistry, type ExecutionPreferencesOrigin } from "./client";

/** Fixed-origin transports: a late write reply is never classified as a known rejection. */
export class ExecutionPreferencesSources {
  readonly registry = new ExecutionPreferencesRegistry();
  private primary?: DesktopState;
  private generation = 0;
  private remoteEpochs = new Map<string, { primary: number; remote: number; epoch: number }>();
  constructor(
    private readonly bridge: DesktopBridge,
    private readonly devices: DevicesClient,
  ) {}
  connectPrimary(state: DesktopState) {
    if (this.primary?.instanceId !== state.instanceId || this.primary?.status !== state.status) this.generation++;
    this.primary = state;
    this.sync();
  }
  private ready(origin: ExecutionPreferencesOrigin) {
    if (origin.kind === "primary")
      return this.primary?.status === "ready" && this.primary.instanceId === origin.instanceId;
    if (this.primary?.status !== "ready") return false;
    const state = this.devices.getSnapshot().states[origin.hostId];
    return state?.phase === "connected" && state.runtime?.instanceId === origin.instanceId;
  }
  private epoch(origin: ExecutionPreferencesOrigin) {
    if (origin.kind === "primary") return this.generation;
    const remote = this.devices.getSnapshot().connections[origin.hostId] ?? 0;
    const previous = this.remoteEpochs.get(origin.hostId);
    if (previous?.primary === this.generation && previous.remote === remote) return previous.epoch;
    const epoch = (previous?.epoch ?? 0) + 1;
    this.remoteEpochs.set(origin.hostId, { primary: this.generation, remote, epoch });
    return epoch;
  }
  sync = () => {
    for (const client of this.registry.all()) client.connect(this.ready(client.origin), this.epoch(client.origin));
  };
  private check(origin: ExecutionPreferencesOrigin, generation: number) {
    if (!this.ready(origin) || this.epoch(origin) !== generation)
      throw Object.assign(Error("执行设备连接已变化，请核对原来源。"), { statusCode: 409 });
  }
  get(origin: ExecutionPreferencesOrigin) {
    return this.registry.get(
      origin,
      () => {
        const target: RemoteTarget | undefined =
          origin.kind === "remote" ? { hostId: origin.hostId, instanceId: origin.instanceId } : undefined;
        const read = async <T>(call: () => Promise<T>) => {
          const epoch = this.epoch(origin);
          this.check(origin, epoch);
          const value = target
            ? await this.devices.workspaceRead(target.hostId, () => {
                this.check(origin, epoch);
                return call();
              })
            : await call();
          this.check(origin, epoch);
          return value;
        };
        return {
          read: (conversationId) =>
            read(() =>
              target
                ? this.bridge.remoteConversationExecutionPreferences({ ...target, conversationId })
                : this.bridge.conversationExecutionPreferences(conversationId),
            ),
          receipt: (id) =>
            read(() =>
              target
                ? this.bridge.remoteExecutionPreferencesReceipt({ ...target, requestId: id })
                : this.bridge.executionPreferencesReceipt(id),
            ),
          save: async (input) => {
            const epoch = this.epoch(origin);
            this.check(origin, epoch);
            try {
              const receipt = target
                ? await this.devices.mutation(target, () => {
                    this.check(origin, epoch);
                    return this.bridge.saveRemoteConversationExecutionPreferences({
                      ...target,
                      requestId: input.id,
                      ...input,
                    });
                  })
                : await this.bridge.saveConversationExecutionPreferences(input);
              if (!this.ready(origin) || epoch !== this.epoch(origin))
                throw Error("设置已发出，连接随后改变；请只读核对原回执。");
              if (!receipt) throw Error("设置回执缺失，请只读核对。");
              return receipt;
            } catch (error) {
              if (!this.ready(origin) || epoch !== this.epoch(origin))
                throw Error("设置已发出，连接随后改变；请只读核对原回执。");
              throw error;
            }
          },
        };
      },
      (client) => client.connect(this.ready(origin), this.epoch(origin)),
    );
  }
}
