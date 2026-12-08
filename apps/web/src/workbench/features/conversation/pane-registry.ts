import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import { IntentStore } from "../../store/intent-store";
import type { QuickConversationClient } from "../quick-conversation/client";
import { ConversationPaneClient } from "./pane-client";

/** Bridge-owned clients survive pane close; each immutable primary instance has its own scope. */
export class ConversationPaneRegistry extends IntentStore<{ revision: number }> {
  protected state = { revision: 0 };
  private primary?: DesktopState;
  private epoch = 0;
  private sourceGeneration?: number;
  private clients = new Map<string, ConversationPaneClient>();
  constructor(
    private readonly bridge: DesktopBridge,
    private readonly drafts: QuickConversationClient,
  ) {
    super();
  }
  connectPrimary(state: DesktopState, generation?: number) {
    const generationChanged = generation !== undefined && generation !== this.sourceGeneration;
    if (generation !== undefined) this.sourceGeneration = generation;
    if (
      generationChanged ||
      state.instanceId !== this.primary?.instanceId ||
      state.status !== this.primary?.status ||
      state.serviceOnline !== this.primary?.serviceOnline
    )
      this.epoch++;
    this.primary = state;
    for (const client of this.clients.values()) client.connect(this.ready(client.origin.instanceId), this.epoch);
  }
  private ready(instanceId: string) {
    return (
      this.primary?.instanceId === instanceId && this.primary.status === "ready" && this.primary.serviceOnline !== false
    );
  }
  private check(instanceId: string, epoch: number) {
    if (!this.ready(instanceId) || epoch !== this.epoch)
      throw Object.assign(Error("执行来源或连接已变化，原消息结果待核对。"), { statusCode: 409 });
  }
  private async confirmSource(instanceId: string, epoch: number) {
    this.check(instanceId, epoch);
    const state = await this.bridge.state();
    this.check(instanceId, epoch);
    if (state.status !== "ready" || state.serviceOnline === false || state.instanceId !== instanceId)
      throw Object.assign(Error("当前连接不属于原执行实例，不能以新来源核对旧消息。"), { statusCode: 409 });
  }
  async runPrimary<T>(instanceId: string, call: () => Promise<T>): Promise<T> {
    const epoch = this.epoch;
    await this.confirmSource(instanceId, epoch);
    const result = await call();
    await this.confirmSource(instanceId, epoch);
    return result;
  }
  getPrimary(instanceId: string, conversationId: string, agentId: string) {
    const key = JSON.stringify([instanceId, conversationId]);
    let client = this.clients.get(key);
    if (client) {
      if (client.agentId !== agentId) throw Error("会话的固定 Agent 身份不匹配。");
      return client;
    }
    const current =
      <T>(call: () => Promise<T>) =>
      async () => {
        const epoch = this.epoch;
        await this.confirmSource(instanceId, epoch);
        const result = await call();
        await this.confirmSource(instanceId, epoch);
        return result;
      };
    client = new ConversationPaneClient(
      { kind: "primary", instanceId, label: "主 Server" },
      conversationId,
      agentId,
      {
        uploadImage: (input) => current(() => this.bridge.uploadConversationImage(input))(),
        send: (input) => current(() => this.bridge.sendMessage(input))(),
        steer: (input) => current(() => this.bridge.steerMessage(input))(),
        snapshot: async () => {
          const snapshot = await current(() => this.bridge.snapshot())();
          // Real HTTP snapshots also carry instanceId. If present, verify the wire
          // identity in addition to the surrounding main-bridge state/epoch barriers.
          if ("instanceId" in snapshot && snapshot.instanceId !== instanceId)
            throw Error("快照来自其他执行实例，保留原消息待核对。");
          return snapshot;
        },
      },
      {
        read: () => this.drafts.messageDraft(instanceId, conversationId),
        setUpload: (id, uploaded, error) =>
          this.drafts.updateSourceImageUpload(instanceId, conversationId, id, uploaded, error),
        clear: (revision) => this.drafts.clearSourceMessage(instanceId, conversationId, revision),
      },
    );
    client.connect(this.ready(instanceId), this.epoch);
    this.clients.set(key, client);
    client.subscribe(() => this.update({ revision: this.state.revision + 1 }));
    return client;
  }
  all() {
    return [...this.clients.values()];
  }
}
