import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { CreateGroupInput, Group, GroupSnapshot, Conversation } from "@cwb/runtime-core";
import { errorMessage } from "../client";
export type GroupMessageIntent = Parameters<DesktopBridge["postGroupMessage"]>[0];
export function messageProof(snapshot: GroupSnapshot, intent: GroupMessageIntent): boolean {
  const message = snapshot.messages.find((value) => value.id === intent.id);
  if (!message) return false;
  if (
    message.groupId !== intent.groupId ||
    message.author !== "user" ||
    message.text !== intent.text ||
    message.quote?.messageId !== intent.quoteMessageId ||
    JSON.stringify(message.mentions) !== JSON.stringify(intent.mentions)
  )
    throw Object.assign(new Error("原消息身份存在但内容不同，请保留草稿并核对。"), { statusCode: 409 });
  return true;
}
export function creationProof(
  snapshot: GroupSnapshot,
  intent: CreateGroupInput,
  conversations: readonly Conversation[],
): boolean {
  if (
    snapshot.group.id !== intent.id ||
    snapshot.group.name !== intent.name ||
    snapshot.members.filter((member) => !member.remote).length !== intent.members.length ||
    intent.members.some(
      (member) =>
        !snapshot.members.some(
          (value) =>
            !value.remote &&
            value.id === member.id &&
            value.agentId === member.agentId &&
            value.conversationId === member.conversationId,
        ) ||
        !conversations.some(
          (value) => value.id === member.conversationId && value.agentId === member.agentId && value.cwd === member.cwd,
        ),
    )
  )
    throw Object.assign(new Error("群创建身份与草稿不同，请核对。"), { statusCode: 409 });
  return true;
}
interface State {
  groups: Group[];
  snapshots: Record<string, GroupSnapshot>;
  error?: string;
}
/** Read-only renderer projection. No polling callback ever connects, submits or retries business. */
export class GroupsClient {
  private state: State = { groups: [], snapshots: {} };
  private ticket = 0;
  private listeners = new Set<() => void>();
  constructor(readonly bridge: DesktopBridge) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  async reload(id?: string) {
    const ticket = ++this.ticket;
    try {
      const [groups, snapshot] = await Promise.all([
        this.bridge.groups(),
        id ? this.bridge.groupSnapshot(id) : Promise.resolve(undefined),
      ]);
      if (ticket === this.ticket)
        this.update({
          groups,
          ...(snapshot ? { snapshots: { ...this.state.snapshots, [id!]: snapshot } } : {}),
          error: undefined,
        });
      return snapshot;
    } catch (error) {
      if (ticket === this.ticket) this.update({ error: errorMessage(error, "无法读取群聊，请检查本机服务。") });
      throw error;
    }
  }
  watch(id?: string) {
    let active = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        await this.reload(id);
      } catch {
        /* Visible read error; never replay. */
      } finally {
        if (active) timer = setTimeout(() => void poll(), 1500);
      }
    };
    void poll();
    return () => {
      active = false;
      this.ticket++;
      if (timer) clearTimeout(timer);
    };
  }
}
