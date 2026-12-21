import { assertRemoteSnapshot } from "../devices/source-scope";
import { inheritedExecutionPreferences } from "@cwb/runtime-core";
import type { DesktopBridge, DesktopState, RemoteTarget } from "@cwb/desktop-contracts";
import type { DevicesClient } from "../devices/client";
import { ExecutionPreferencesRegistry, type ExecutionPreferencesOrigin } from "./client";

/** Fixed-origin transports: a late write reply is never classified as a known rejection. */
export class ExecutionPreferencesSources {
  readonly registry = new ExecutionPreferencesRegistry();
  private primary?: DesktopState;
  private generation = 0;
  private remoteEpochs = new Map<string, { primary: number; remote: number; observed: number; epoch: number }>();
  constructor(
    private readonly bridge: DesktopBridge,
    private readonly devices: DevicesClient,
  ) {}
  connectPrimary(state: DesktopState) {
    if (
      this.primary?.instanceId !== state.instanceId ||
      this.primary?.status !== state.status ||
      this.primary?.serviceOnline !== state.serviceOnline
    )
      this.generation++;
    this.primary = state;
    this.devices.connectPrimary(state);
    this.sync();
  }
  private ready(origin: ExecutionPreferencesOrigin) {
    if (origin.kind === "primary")
      return this.primary?.status === "ready" && this.primary.instanceId === origin.instanceId;
    if (
      this.primary?.status !== "ready" ||
      this.primary.serviceOnline === false ||
      !origin.primaryInstanceId ||
      origin.primaryInstanceId !== this.primary.instanceId
    )
      return false;
    const state = this.devices.getSnapshot().states[origin.hostId];
    return state?.phase === "connected" && state.runtime?.instanceId === origin.instanceId;
  }
  private epoch(origin: ExecutionPreferencesOrigin) {
    if (origin.kind === "primary") return this.generation;
    const remote = this.devices.getSnapshot().connections[origin.hostId] ?? 0;
    const observed = this.devices.sources.remoteEpoch(origin.hostId);
    const key = JSON.stringify([origin.primaryInstanceId, origin.hostId, origin.instanceId]);
    const previous = this.remoteEpochs.get(key);
    if (previous?.primary === this.generation && previous.remote === remote && previous.observed === observed)
      return previous.epoch;
    const epoch = (previous?.epoch ?? 0) + 1;
    this.remoteEpochs.set(key, { primary: this.generation, remote, observed, epoch });
    return epoch;
  }
  sync = () => {
    for (const client of this.registry.all()) client.connect(this.ready(client.origin), this.epoch(client.origin));
  };
  private check(origin: ExecutionPreferencesOrigin, generation: number) {
    if (!this.ready(origin) || this.epoch(origin) !== generation)
      throw Object.assign(Error("执行设备连接已变化，请核对原来源。"), { statusCode: 409 });
  }
  get(input: ExecutionPreferencesOrigin) {
    const origin: ExecutionPreferencesOrigin =
      input.kind === "remote"
        ? { ...input, primaryInstanceId: input.primaryInstanceId ?? this.primary?.instanceId }
        : input;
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
            read(async () => {
              if (conversationId.startsWith("agent:")) {
                const agentId = conversationId.slice("agent:".length);
                const snapshot = target
                  ? await this.bridge.remoteSnapshot(target).then((result) => {
                      assertRemoteSnapshot(result, target);
                      return result.snapshot;
                    })
                  : await this.bridge.snapshot();
                const agent = snapshot.agents.find((value) => value.id === agentId);
                if (!agent) throw Error("Agent 已不可用。");
                return agent.executionPreferences ?? inheritedExecutionPreferences();
              }
              return target
                ? this.bridge.remoteConversationExecutionPreferences({ ...target, conversationId })
                : this.bridge.conversationExecutionPreferences(conversationId);
            }),
          models: () =>
            read(() => (target ? this.bridge.remoteEngineConfigurations(target) : this.bridge.engineConfigurations())),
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
                ? await this.devices.mutation(
                    target,
                    () => {
                      this.check(origin, epoch);
                      return this.bridge.saveRemoteConversationExecutionPreferences({
                        ...target,
                        requestId: input.id,
                        ...input,
                      });
                    },
                    { requestId: input.id, action: "saveExecutionPreferences" },
                  )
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
