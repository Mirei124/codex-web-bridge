import { isAgentAvatar } from "./agent-profile.js";

/** Local coordinator ledger; explicit mentions may target local or registered remote members. */
export interface GroupRounds {
  readonly epochId: string;
  readonly used: number;
  readonly manualPaused: boolean;
  readonly limitPaused: boolean;
}
export interface Group {
  readonly id: string;
  readonly name: string;
  readonly revision: number;
  readonly paused: boolean;
  readonly mode: "mentions" | "assistant";
  readonly assistantMemberId?: string;
  readonly rounds?: GroupRounds;
}
export interface GroupProfile {
  readonly name: string;
  readonly revision: number;
  readonly avatar: string | null;
  readonly lastRequestId?: string;
}
export interface GroupProfileUpdate {
  readonly requestId: string;
  readonly expectedRevision: number;
  readonly name: string;
  readonly avatar: string | null;
}
export function isGroupProfileUpdate(value: unknown): value is GroupProfileUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return (
    Object.keys(input).sort().join(",") === "avatar,expectedRevision,name,requestId" &&
    typeof input.requestId === "string" &&
    /^[A-Za-z0-9_-]{1,100}$/.test(input.requestId) &&
    typeof input.expectedRevision === "number" &&
    Number.isSafeInteger(input.expectedRevision) &&
    input.expectedRevision >= 1 &&
    typeof input.name === "string" &&
    input.name.trim() === input.name &&
    input.name.length > 0 &&
    input.name.length <= 200 &&
    !/[\u0000-\u001f\u007f]/u.test(input.name) &&
    (input.avatar === null || (isAgentAvatar(input.avatar) && input.avatar.startsWith("data:image/png;base64,")))
  );
}

export interface GroupSidebarPreferences {
  readonly readThrough: number;
  readonly pinned: boolean;
  readonly muted: boolean;
  readonly archived: boolean;
}
export type GroupSidebarPreferencesPatch = Partial<GroupSidebarPreferences>;

export interface GroupSidebarMember {
  readonly agentId: string;
  readonly name: string;
  readonly hostId?: string;
  readonly instanceId?: string;
}

export interface GroupSidebarEntry {
  readonly group: Group;
  readonly avatar?: string;
  readonly preferences: GroupSidebarPreferences;
  readonly latest?: Pick<GroupMessage, "sequence" | "author" | "authorName" | "text" | "createdAt">;
  readonly unread: number;
  readonly members: readonly GroupSidebarMember[];
  readonly running: boolean;
  readonly pending: boolean;
}

export function isGroupSidebarPreferencesPatch(value: unknown): value is GroupSidebarPreferencesPatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const fields = Object.entries(value);
  return (
    fields.length > 0 &&
    fields.every(([key, entry]) => {
      if (key === "readThrough") return typeof entry === "number" && Number.isSafeInteger(entry) && entry > 0;
      return (key === "pinned" || key === "muted" || key === "archived") && typeof entry === "boolean";
    })
  );
}

export interface GroupMember {
  readonly id: string;
  readonly groupId: string;
  readonly agentId: string;
  readonly conversationId: string;
  /** Only successful completion advances this boundary; it is not a native consumption acknowledgement. */
  readonly completedThrough: number;
  readonly historyAfter?: number;
  readonly alias?: string;
  readonly duty?: string;
  readonly paused?: boolean;
  readonly departedAt?: string;
  readonly cwd?: string;
  readonly pendingMove?: { readonly conversationId: string; readonly remote: NonNullable<GroupMember["remote"]> };
  readonly remote?: {
    readonly hostId: string;
    readonly bindingId: string;
    readonly setupRequestId: string;
    readonly setupIntentHash: string;
    readonly coordinatorId: string;
    readonly cwd: string;
    readonly instanceId: string;
    readonly dataId?: string;
    readonly state: "creating" | "ready" | "rejected" | "unknown";
    readonly error?: string;
    readonly outboxError?: string;
    readonly plansPaused?: boolean;
  };
}
export interface GroupPathSearchInput {
  readonly groupId: string;
  readonly memberId: string;
  readonly conversationId: string;
  readonly query: string;
}
export interface GroupPathReference {
  readonly memberId: string;
  readonly conversationId: string;
  readonly sourceConversationId?: string;
  readonly sourceHostId?: string;
  readonly sourceInstanceId?: string;
  readonly scopeId: string;
  readonly path: string;
  readonly kind: "file" | "directory";
}
export interface GroupPathTarget {
  readonly groupId: string;
  readonly groupName: string;
  readonly memberId: string;
  readonly memberName: string;
  readonly conversationId: string;
}
export type GroupExecutionPath = Pick<GroupPathReference, "path" | "kind">;
export interface GroupLabeledPath extends GroupExecutionPath {
  readonly sourceDevice: string;
  readonly sourceHostId?: string;
}
export interface GroupKnowledgeReference {
  readonly id: string;
  readonly text: string;
}
export interface GroupMentionRange {
  readonly memberId: string;
  readonly start: number;
  readonly end: number;
}

export function validGroupMentionRanges(
  value: unknown,
  text: string,
  mentions: readonly unknown[],
): value is readonly GroupMentionRange[] {
  if (!Array.isArray(value) || value.length > Math.floor(text.length / 2)) return false;
  const members = new Set(mentions);
  let previousEnd = 0;
  for (const range of value) {
    if (
      !range ||
      typeof range !== "object" ||
      Array.isArray(range) ||
      Object.keys(range).length !== 3 ||
      typeof range.memberId !== "string" ||
      !members.has(range.memberId) ||
      !Number.isSafeInteger(range.start) ||
      !Number.isSafeInteger(range.end) ||
      range.start < previousEnd ||
      range.end <= range.start + 1 ||
      range.end > text.length ||
      text[range.start] !== "@" ||
      !/^@[^\r\n]+$/u.test(text.slice(range.start, range.end)) ||
      !text.slice(range.start + 1, range.end).trim() ||
      (range.end < text.length && /[\uDC00-\uDFFF]/u.test(text[range.end]!))
    )
      return false;
    previousEnd = range.end;
  }
  return true;
}

export function sameGroupMentionRanges(a?: readonly GroupMentionRange[], b?: readonly GroupMentionRange[]) {
  return (
    (a?.length ?? 0) === (b?.length ?? 0) &&
    (a?.every((range, index) => {
      const other = b?.[index];
      return range.memberId === other?.memberId && range.start === other.start && range.end === other.end;
    }) ??
      true)
  );
}

export interface GroupMessageInput {
  readonly imageIds?: readonly string[];
  readonly mentionAll?: true;
  readonly id: string;
  readonly text: string;
  readonly mentions: readonly string[];
  readonly mentionRanges?: readonly GroupMentionRange[];
  readonly quoteMessageId?: string;
  readonly paths?: readonly GroupPathReference[];
  readonly knowledgeReferences?: readonly string[];
}
export interface GroupQuote {
  readonly messageId: string;
  readonly sequence: number;
  readonly authorName: string;
  readonly text: string;
  readonly truncated?: boolean;
}
export interface GroupMessage {
  readonly attachments?: readonly import("./group-attachments.js").GroupAttachmentPreview[];
  readonly mentionAll?: true;
  readonly id: string;
  readonly groupId: string;
  readonly sequence: number;
  readonly routing?: { readonly mode: "mentions" | "assistant"; readonly assistantMemberId?: string };
  readonly author: "user" | "member" | "system";
  readonly authorName?: string;
  readonly authorCwd?: string;
  readonly cronSource?: Pick<import("./cron-contracts.js").CronGroupIntent, "planId" | "runId" | "kind">;
  readonly quote?: GroupQuote;
  readonly memberId?: string;
  readonly causeMessageId?: string;
  readonly steeringDeliveryId?: string;
  readonly deliveryId?: string;
  readonly text: string;
  readonly mentions: readonly string[];
  readonly mentionRanges?: readonly GroupMentionRange[];
  readonly createdAt: string;
}
export type GroupDeliverySource =
  | "user-mention"
  | "agent-mention"
  | "assistant-router"
  | "assistant-dispatch"
  | "assistant-summary"
  | "browser-continuation"
  | "browser-ready"
  | "cron";
export interface GroupToolContext {
  readonly canMentionAll?: true;
  readonly attachmentIds?: readonly string[];
  readonly localAttachmentPaths?: readonly import("./group-attachments.js").LocalGroupAttachmentPath[];
  readonly coordinatorId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly triggerMessageId: string;
  readonly readableMessageIds?: readonly string[];
  readonly history?: { readonly after: number; readonly through: number };
  readonly sourceEpochId: string;
  readonly purpose: "reply" | "router" | "summary";
  readonly roster: readonly {
    readonly id: string;
    readonly name: string;
    readonly duty?: string;
    readonly accepting?: boolean;
  }[];
  /** Local-only, revalidated against the durable continuation ancestry. Not accepted by worker ingress. */
  readonly dispatchRootExecutionId?: string;
}
export interface GroupRequestActivity {
  readonly pendingInput: boolean;
  readonly answeredInput: boolean;
  readonly pendingApproval: boolean;
}
export interface GroupDelivery {
  readonly conversationId?: string;
  readonly browserReady?: {
    readonly sessionId: string;
    readonly sourceDeliveryId: string;
    readonly details?: import("./browser-contracts.js").BrowserReturnDetails;
  };
  /** Missing on the earlier mentions-only ledger means a human explicit mention. */
  readonly source?: GroupDeliverySource;
  readonly cron?: GroupMessage["cronSource"];
  readonly requests?: GroupRequestActivity;
  readonly pathReferences?: readonly GroupLabeledPath[];
  readonly knowledgeReferences?: readonly GroupKnowledgeReference[];
  readonly purpose?: "reply" | "router" | "summary";
  readonly summary?: { readonly cutoffSequence: number };
  readonly toolContext?: GroupToolContext;
  readonly continuation?: {
    readonly intentId: string;
    readonly sourceDeliveryId: string;
    readonly rootDeliveryId: string;
    readonly cutoffSequence: number;
    readonly notice: string;
    readonly details?: import("./browser-contracts.js").BrowserReturnDetails;
  };
  readonly id: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly triggerMessageId: string;
  readonly executionId: string;
  readonly state: "pending" | "dispatching" | "active" | "completed" | "failed" | "cancelled" | "unknown";
  readonly fromSequence?: number;
  readonly throughSequence?: number;
  readonly input?: string;
  readonly error?: string;
}
export function groupDeliveryIsAutomatic(delivery: Pick<GroupDelivery, "source">): boolean {
  return delivery.source !== undefined && delivery.source !== "user-mention" && delivery.source !== "cron";
}
export interface GroupSummary {
  readonly dispatchMessageId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly conversationId: string;
  readonly directDeliveryIds: readonly string[];
  readonly state: "waiting" | "scheduled" | "skipped";
  readonly deliveryId?: string;
  readonly reason?: string;
}
export interface GroupSummaryStatus {
  readonly dispatchMessageId: string;
  readonly state: "waiting" | "pending" | "active" | "unknown" | "completed" | "failed" | "skipped";
  readonly replyMessageId?: string;
  readonly reason?: string;
}
export interface GroupSteeringInput {
  readonly id: string;
  readonly groupId: string;
  readonly deliveryId: string;
  readonly attempt: number;
  readonly nativeTurnId: string;
  readonly input: string;
}
export interface GroupSteering extends GroupSteeringInput {
  readonly executionId: string;
  readonly conversationId: string;
  readonly bindingId?: string;
  readonly state: "sending" | "accepted" | "rejected" | "unknown";
  readonly error?: string;
}
export interface GroupSnapshot {
  readonly error?: string;
  readonly creationName?: string;
  readonly group: Group;
  readonly members: readonly GroupMember[];
  readonly formerMembers?: readonly GroupMember[];
  readonly messages: readonly GroupMessage[];
  readonly deliveries: readonly GroupDelivery[];
  readonly summaries?: readonly GroupSummaryStatus[];
  readonly steering?: readonly GroupSteering[];
  readonly capabilities: {
    readonly localMentions: true;
    readonly automaticRouting: true;
    readonly crossDevice: true;
    readonly memberTools: true;
  };
}

export interface CreateGroupInput {
  readonly id: string;
  readonly name: string;
  readonly members: readonly {
    readonly id: string;
    readonly agentId: string;
    readonly conversationId: string;
    readonly cwd: string;
    readonly alias?: string;
  }[];
  readonly remoteMembers?: readonly (RemoteGroupMemberInput & { readonly cwd: string })[];
  readonly assistantMemberId?: string;
  readonly avatar?: string;
}

export interface RemoteGroupMemberInput {
  readonly id: string;
  readonly hostId: string;
  readonly instanceId: string;
  readonly agentId: string;
  readonly conversationId: string;
  readonly selectionId: string;
  readonly alias?: string;
}
export interface GroupWorkerBinding {
  readonly id: string;
  readonly dataId: string;
  readonly coordinatorId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly agentId: string;
  readonly conversationId: string;
  readonly cwd: string;
}
export type GroupWorkerBindingInput = Omit<GroupWorkerBinding, "dataId">;
export interface GroupWorkerDeliveryInput {
  readonly toolContext?: GroupToolContext;
  readonly dataId: string;
  readonly id: string;
  readonly coordinatorId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly executionId: string;
  readonly input: string;
}
export interface GroupWorkerDelivery {
  readonly toolContext?: GroupToolContext;
  readonly contextHash?: string;
  readonly id: string;
  readonly bindingId: string;
  readonly dataId: string;
  readonly coordinatorId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly agentId: string;
  readonly conversationId: string;
  readonly executionId: string;
  readonly inputHash: string;
  readonly execution?: {
    readonly id: string;
    readonly conversationId: string;
    readonly agentId: string;
    readonly status: string;
    readonly attempts: number;
    readonly requests?: GroupRequestActivity;
    readonly output?: string;
    readonly error?: string;
  };
}

export type GroupPublication =
  | { readonly state: "published" }
  | {
      readonly state: "rejected";
      readonly reason: "member-left" | "source-unavailable" | "quote-unavailable" | "too-large";
    };

export function isGroupPublication(value: unknown): value is GroupPublication {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const publication = value as Record<string, unknown>;
  if (publication.state === "published") return Object.keys(publication).length === 1;
  return (
    publication.state === "rejected" &&
    Object.keys(publication).length === 2 &&
    ["member-left", "source-unavailable", "quote-unavailable", "too-large"].includes(publication.reason as string)
  );
}

export interface GroupOutboxEntry {
  readonly all?: true;
  readonly id: string;
  readonly dataId: string;
  readonly bindingId?: string;
  readonly coordinatorId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly executionId: string;
  readonly attempt: number;
  readonly requestId: string;
  readonly context: GroupToolContext;
  readonly kind: "send" | "dispatch";
  readonly summarize?: true;
  readonly text?: string;
  readonly memberIds: readonly string[];
  readonly requestHash: string;
  readonly acknowledged: boolean;
  readonly publication?: GroupPublication;
  readonly quoteMessageId?: string;
  readonly createdAt: string;
}
export interface GroupHistoryQuery {
  readonly from?: number;
  readonly through?: number;
  readonly keyword?: string;
  readonly cursor?: { readonly sequence: number; readonly offset: number };
}
export interface GroupHistoryRequest {
  readonly id: string;
  readonly executionId: string;
  readonly attempt: number;
  readonly contextHash: string;
  readonly query: GroupHistoryQuery;
}
export interface GroupHistoryPage {
  readonly messages: readonly {
    readonly id: string;
    readonly sequence: number;
    readonly authorName: string;
    readonly createdAt: string;
    readonly text: string;
    readonly attachments?: ReturnType<typeof import("./group-publication.js").groupAttachmentHints>;
    readonly offset: number;
    readonly partial?: boolean;
    readonly quoted?: boolean;
    readonly quote?: GroupQuote;
  }[];
  readonly next?: GroupHistoryQuery["cursor"];
}
export type GroupHistoryResponse = { readonly page: GroupHistoryPage } | { readonly unavailable: true };

export interface GroupOutboxPage {
  readonly scheduled?: readonly import("./cron-contracts.js").CronGroupIntent[];
  readonly attachmentFetches?: readonly {
    readonly id: string;
    readonly executionId: string;
    readonly attempt: number;
    readonly contextHash: string;
    readonly attachmentIds: readonly string[];
  }[];
  readonly history?: readonly GroupHistoryRequest[];
  readonly binding: GroupWorkerBinding;
  readonly entries: readonly GroupOutboxEntry[];
  readonly more: boolean;
}

export type GroupMembershipChange =
  | {
      action: "add";
      expectedRevision: number;
      id: string;
      agentId: string;
      conversationId: string;
      cwd: string;
      alias?: string;
    }
  | { action: "edit"; expectedRevision: number; memberId: string; alias: string; duty: string; paused: boolean }
  | { action: "remove"; expectedRevision: number; memberId: string }
  | {
      action: "move";
      expectedRevision: number;
      memberId: string;
      conversationId: string;
      cwd?: string;
      selectionId?: string;
      instanceId?: string;
    };

export const groupAliasKey = (alias: string) => alias.trim().normalize("NFKC").toLowerCase();

export function isGroupMembershipChange(value: unknown): value is GroupMembershipChange {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  const id = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
  const text = (value: unknown, count: number) => typeof value === "string" && value.length <= count;
  const keys = (...allowed: string[]) =>
    Object.keys(input).every((key) => ["action", "expectedRevision", ...allowed].includes(key));
  if (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1) return false;
  if (input.action === "add")
    return (
      keys("id", "agentId", "conversationId", "cwd", "alias") &&
      id(input.id) &&
      id(input.agentId) &&
      id(input.conversationId) &&
      text(input.cwd, 4096) &&
      (input.alias === undefined || text(input.alias, 100))
    );
  if (!id(input.memberId)) return false;
  if (input.action === "edit")
    return (
      keys("memberId", "alias", "duty", "paused") &&
      text(input.alias, 100) &&
      text(input.duty, 400) &&
      typeof input.paused === "boolean"
    );
  if (input.action === "remove") return keys("memberId");
  if (input.action === "move")
    return (
      keys("memberId", "conversationId", "cwd", "selectionId", "instanceId") &&
      id(input.conversationId) &&
      (input.cwd !== undefined
        ? text(input.cwd, 4096) && input.selectionId === undefined && input.instanceId === undefined
        : id(input.selectionId) && id(input.instanceId))
    );
  return false;
}
