import { runtimeRequestBodyLimit, sameGroupMentionRanges } from "@cwb/runtime-core";
import type { JSONContent } from "@tiptap/core";
import { workbenchOperations, type DesktopBridge } from "@cwb/desktop-contracts";
import type {
  CreateGroupInput,
  Group,
  GroupSnapshot,
  GroupProfile,
  Conversation,
  GroupPathReference,
  GroupMentionRange,
  GroupSidebarEntry,
} from "@cwb/runtime-core";
import { randomId } from "../random-id";
import { errorMessage } from "../client";
import type { DraftImage } from "./conversation-images/draft";
import { GroupDeliveryControls } from "./group-delivery-controls";
import type { GroupDetailTab } from "./group-detail-tabs";
export type GroupMessageIntent = Parameters<DesktopBridge["postGroupMessage"]>[0];
export function groupIntentWithMentionRanges(intent: GroupMessageIntent, ranges: readonly GroupMentionRange[]) {
  if (!ranges.length) return intent;
  const candidate = { ...intent, mentionRanges: ranges };
  // The Dashboard proof envelope is larger than its publish envelope and the Server request.
  const body = JSON.stringify({ operation: workbenchOperations.groupMessageProof, input: candidate });
  return new TextEncoder().encode(body).byteLength <= runtimeRequestBodyLimit ? candidate : intent;
}
export function messageProof(snapshot: GroupSnapshot, intent: GroupMessageIntent): boolean {
  const message = snapshot.messages.find((value) => value.id === intent.id);
  if (!message) return false;
  if (
    message.groupId !== intent.groupId ||
    message.author !== "user" ||
    message.steeringDeliveryId !== undefined ||
    message.text !== intent.text ||
    message.quote?.messageId !== intent.quoteMessageId ||
    message.mentionAll !== intent.mentionAll ||
    !sameGroupMessageImages(message, intent) ||
    JSON.stringify(message.mentions) !== JSON.stringify(intent.mentions) ||
    !sameGroupMentionRanges(message.mentionRanges, intent.mentionRanges)
  )
    throw Object.assign(new Error("原消息身份存在但内容不同，请保留草稿并核对。"), { statusCode: 409 });
  return true;
}
export function sameGroupMessageImages(message: import("@cwb/runtime-core").GroupMessage, intent: GroupMessageIntent) {
  const images = message.attachments?.filter(({ kind }) => kind === "image").map(({ id }) => id) ?? [];
  return JSON.stringify(images) === JSON.stringify(intent.imageIds ?? []);
}
export function creationProof(
  snapshot: GroupSnapshot,
  intent: CreateGroupInput,
  conversations: readonly Conversation[],
): boolean {
  if (
    snapshot.group.id !== intent.id ||
    (snapshot.creationName ?? snapshot.group.name) !== intent.name ||
    snapshot.members.filter((member) => !member.remote).length !== intent.members.length ||
    snapshot.members.filter((member) => !!member.remote).length !== (intent.remoteMembers?.length ?? 0) ||
    (intent.assistantMemberId !== undefined &&
      (snapshot.group.mode !== "assistant" || snapshot.group.assistantMemberId !== intent.assistantMemberId)) ||
    intent.remoteMembers?.some(
      (member) =>
        !snapshot.members.some(
          (value) =>
            value.id === member.id &&
            value.agentId === member.agentId &&
            value.conversationId === member.conversationId &&
            value.remote?.state === "ready" &&
            value.remote.hostId === member.hostId &&
            value.remote.instanceId === member.instanceId &&
            value.remote.cwd === member.cwd,
        ),
    ) ||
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
export interface GroupMessageDraft {
  id: string;
  text: string;
  document?: JSONContent;
  mentions: string[];
  paths: GroupPathReference[];
  pathCatalog?: GroupPathReference[];
  knowledgeReferences?: string[];
  knowledgeTitles?: Record<string, string>;
  images?: Extract<DraftImage, { kind: "upload" }>[];
  quoteMessageId?: string;
  sending?: boolean;
  unknown?: GroupMessageIntent;
}
const newDraft = (): GroupMessageDraft => ({ id: randomId(), text: "", mentions: [], paths: [] });
export const groupPathKey = (value: GroupPathReference) =>
  JSON.stringify([
    value.memberId,
    value.conversationId,
    value.sourceConversationId,
    value.sourceHostId,
    value.sourceInstanceId,
    value.scopeId,
    value.path,
    value.kind,
  ]);
interface GroupDetailIntent {
  instanceId: string;
  groupId: string;
  tab: GroupDetailTab;
}
interface State {
  instanceId?: string;
  groups: Group[];
  sidebar: GroupSidebarEntry[];
  detailIntent?: GroupDetailIntent;
  createFocus?: { instanceId: string; groupId: string };
  loaded?: boolean;
  snapshots: Record<string, GroupSnapshot>;
  drafts: Record<string, GroupMessageDraft>;
  error?: string;
  snapshotErrors?: Record<string, string>;
}
/** Read-only renderer projection. No polling callback ever connects, submits or retries business. */
export class GroupsClient {
  readonly deliveryControls = new GroupDeliveryControls();
  private state: State = { groups: [], sidebar: [], snapshots: {}, drafts: {} };
  private readonly defaults = new Map<string, GroupMessageDraft>();
  private ticket = 0;
  private sidebarTicket = 0;
  private ownerEpoch = 0;
  private readonly snapshotTickets = new Map<string, number>();
  private readonly lastReadAttempt = new Map<string, number>();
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
  draft(instanceId: string | undefined, groupId: string) {
    const key = JSON.stringify([instanceId, groupId]);
    const known = this.state.drafts[key] ?? this.defaults.get(key);
    if (known) return known;
    const draft = newDraft();
    this.defaults.set(key, draft);
    return draft;
  }
  setDraft(instanceId: string | undefined, groupId: string, draft = newDraft()) {
    const key = JSON.stringify([instanceId, groupId]);
    this.defaults.delete(key);
    this.update({ drafts: { ...this.state.drafts, [key]: draft } });
  }
  addPath(instanceId: string | undefined, groupId: string, reference: GroupPathReference) {
    const draft = this.draft(instanceId, groupId);
    if (!instanceId || draft.sending || draft.unknown || draft.paths.length >= 20) return false;
    if (!draft.paths.some((item) => groupPathKey(item) === groupPathKey(reference)))
      this.setDraft(instanceId, groupId, { ...draft, paths: [...draft.paths, reference] });
    return true;
  }
  async reload(id?: string, current = () => true) {
    const ticket = ++this.ticket;
    this.sidebarTicket = ticket;
    if (id) this.snapshotTickets.set(id, ticket);
    const epoch = this.ownerEpoch;
    const fallback = "无法读取群聊，请检查主服务后重新读取。";
    const failure = (error: unknown) => {
      const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
      return typeof status === "number" && status >= 500
        ? Object.assign(new Error(fallback, { cause: error }), { statusCode: status })
        : error;
    };
    const [sidebar, snapshot] = await Promise.allSettled([
      this.bridge.groupSidebar(),
      id ? this.bridge.groupSnapshot(id) : Promise.resolve(undefined),
    ]);
    if (epoch === this.ownerEpoch && current()) {
      const patch: Partial<State> = {};
      if (this.sidebarTicket === ticket) {
        if (sidebar.status === "fulfilled") {
          patch.sidebar = sidebar.value;
          patch.groups = sidebar.value.map(({ group }) => group);
          patch.loaded = true;
          patch.error = undefined;
        } else patch.error = errorMessage(failure(sidebar.reason), fallback);
      }
      if (id && this.snapshotTickets.get(id) === ticket) {
        const errors = { ...this.state.snapshotErrors };
        if (snapshot.status === "fulfilled") {
          if (snapshot.value) patch.snapshots = { ...this.state.snapshots, [id]: snapshot.value };
          delete errors[id];
        } else errors[id] = errorMessage(failure(snapshot.reason), fallback);
        patch.snapshotErrors = errors;
      }
      if (Object.keys(patch).length) this.update(patch);
    }
    if (sidebar.status === "rejected") throw failure(sidebar.reason);
    if (snapshot.status === "rejected") throw failure(snapshot.reason);
    return snapshot.value;
  }
  acceptProfile(instanceId: string | undefined, id: string, profile: GroupProfile, previousRevision?: number) {
    if (!instanceId || this.state.instanceId !== instanceId) return;
    const known = this.state.sidebar.find(({ group }) => group.id === id);
    if (known && known.group.revision > profile.revision) return;
    const renamed = (group: Group): Group => {
      if (group.id !== id || group.revision > profile.revision) return group;
      return {
        ...group,
        name: profile.name,
        revision: group.revision === previousRevision ? profile.revision : group.revision,
      };
    };
    const current = this.state.snapshots[id];
    this.sidebarTicket = ++this.ticket;
    this.snapshotTickets.delete(id);
    this.update({
      groups: this.state.groups.map(renamed),
      sidebar: this.state.sidebar.map((row) => {
        if (row.group.id !== id) return row;
        const { avatar: _priorAvatar, ...entry } = row;
        return { ...entry, group: renamed(row.group), ...(profile.avatar ? { avatar: profile.avatar } : {}) };
      }),
      ...(current
        ? { snapshots: { ...this.state.snapshots, [id]: { ...current, group: renamed(current.group) } } }
        : {}),
    });
  }
  requestCreateFocus(instanceId: string, groupId: string) {
    this.update({ createFocus: { instanceId, groupId } });
  }
  takeCreateFocus(instanceId: string, groupId: string) {
    const target = this.state.createFocus;
    if (target?.instanceId !== instanceId || target.groupId !== groupId) return false;
    this.update({ createFocus: undefined });
    return true;
  }
  requestDetail(instanceId: string, groupId: string, tab: GroupDetailTab) {
    const intent = { instanceId, groupId, tab };
    this.update({ detailIntent: intent });
    return intent;
  }
  takeDetail(intent: GroupDetailIntent) {
    if (this.state.detailIntent !== intent) return false;
    this.update({ detailIntent: undefined });
    return true;
  }
  markViewed(instanceId: string | undefined, id: string, sequence: number) {
    if (!instanceId || this.state.instanceId !== instanceId) return;
    const row = this.state.sidebar.find(({ group }) => group.id === id);
    if (!row?.unread || sequence <= Math.max(row.preferences.readThrough, this.lastReadAttempt.get(id) ?? 0)) return;
    this.lastReadAttempt.set(id, sequence);
    void this.bridge.updateGroupSidebar({ groupId: id, patch: { readThrough: sequence } }).catch(() => {
      // A failed automatic receipt is never replayed. The row's explicit Mark as read remains available.
    });
  }
  connectPrimary(instanceId?: string) {
    if (this.state.instanceId === instanceId) return;
    this.ownerEpoch++;
    this.snapshotTickets.clear();
    this.lastReadAttempt.clear();
    this.update({
      instanceId,
      groups: [],
      sidebar: [],
      snapshots: {},
      snapshotErrors: {},
      loaded: false,
      error: undefined,
      detailIntent: this.state.detailIntent?.instanceId === instanceId ? this.state.detailIntent : undefined,
      createFocus: this.state.createFocus?.instanceId === instanceId ? this.state.createFocus : undefined,
    });
  }
  watch(id?: string, instanceId?: string, owner?: Document) {
    this.connectPrimary(instanceId);
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => active && instanceId === this.state.instanceId;
    const poll = async () => {
      if (!current() || running) return;
      running = true;
      clearTimeout(timer);
      try {
        await this.reload(id, current);
      } catch {
        /* Visible read error; never replay a write. */
      } finally {
        running = false;
        if (current()) timer = setTimeout(() => void poll(), 1500);
      }
    };
    const resume = () => {
      if (owner?.visibilityState !== "hidden") void poll();
    };
    owner?.addEventListener("visibilitychange", resume);
    owner?.defaultView?.addEventListener("focus", resume);
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      owner?.removeEventListener("visibilitychange", resume);
      owner?.defaultView?.removeEventListener("focus", resume);
    };
  }
}
