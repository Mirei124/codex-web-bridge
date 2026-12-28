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
    JSON.stringify(message.mentions) !== JSON.stringify(intent.mentions) ||
    !sameGroupMentionRanges(message.mentionRanges, intent.mentionRanges)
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
  snapshotErrors?: Record<string, true>;
  errorGroupId?: string;
}
/** Read-only renderer projection. No polling callback ever connects, submits or retries business. */
export class GroupsClient {
  readonly deliveryControls = new GroupDeliveryControls();
  private state: State = { groups: [], sidebar: [], snapshots: {}, drafts: {} };
  private readonly defaults = new Map<string, GroupMessageDraft>();
  private ticket = 0;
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
  async reload(id?: string) {
    const ticket = ++this.ticket;
    let snapshotFailed = false;
    try {
      const [sidebar, snapshot] = await Promise.all([
        this.bridge.groupSidebar(),
        id
          ? this.bridge.groupSnapshot(id).catch((failure) => {
              snapshotFailed = true;
              throw failure;
            })
          : Promise.resolve(undefined),
      ]);
      if (ticket === this.ticket) {
        const snapshotErrors = { ...this.state.snapshotErrors };
        if (snapshot && id) delete snapshotErrors[id];
        this.update({
          snapshotErrors,
          sidebar,
          groups: sidebar.map(({ group }) => group),
          loaded: true,
          ...(snapshot ? { snapshots: { ...this.state.snapshots, [id!]: snapshot } } : {}),
          error: undefined,
          errorGroupId: undefined,
        });
      }
      return snapshot;
    } catch (error) {
      const fallback = "无法读取群聊，请检查主服务后重新读取。";
      const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
      const failure =
        typeof status === "number" && status >= 500
          ? Object.assign(new Error(fallback, { cause: error }), { statusCode: status })
          : error;
      if (ticket === this.ticket)
        this.update({
          error: errorMessage(failure, fallback),
          errorGroupId: snapshotFailed ? id : undefined,
          ...(snapshotFailed && id ? { snapshotErrors: { ...this.state.snapshotErrors, [id]: true } } : {}),
        });
      throw failure;
    }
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
    ++this.ticket;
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
  watch(id?: string, instanceId?: string) {
    if (this.state.instanceId !== instanceId) {
      this.lastReadAttempt.clear();
      this.update({
        instanceId,
        groups: [],
        sidebar: [],
        snapshots: {},
        snapshotErrors: {},
        errorGroupId: undefined,
        loaded: false,
        error: undefined,
        detailIntent: this.state.detailIntent?.instanceId === instanceId ? this.state.detailIntent : undefined,
      });
    }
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
