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
export interface GroupMember {
  readonly id: string;
  readonly groupId: string;
  readonly agentId: string;
  readonly conversationId: string;
  /** Only successful completion advances this boundary; it is not a native consumption acknowledgement. */
  readonly completedThrough: number;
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
  };
}
export interface GroupMessage {
  readonly id: string;
  readonly groupId: string;
  readonly sequence: number;
  readonly routing?: { readonly mode: "mentions" | "assistant"; readonly assistantMemberId?: string };
  readonly author: "user" | "member";
  readonly memberId?: string;
  readonly causeMessageId?: string;
  readonly deliveryId?: string;
  readonly text: string;
  readonly mentions: readonly string[];
  readonly createdAt: string;
}
export type GroupDeliverySource =
  | "user-mention"
  | "agent-mention"
  | "assistant-router"
  | "assistant-dispatch"
  | "browser-continuation"
  | "browser-ready";
export interface GroupToolContext {
  readonly coordinatorId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly triggerMessageId: string;
  readonly sourceEpochId: string;
  readonly purpose: "reply" | "router";
  readonly roster: readonly { readonly id: string; readonly name: string }[];
  /** Local-only, revalidated against the durable continuation ancestry. Not accepted by worker ingress. */
  readonly dispatchRootExecutionId?: string;
}
export interface GroupDelivery {
  readonly browserReady?: {
    readonly sessionId: string;
    readonly sourceDeliveryId: string;
    readonly details?: import("./browser-contracts.js").BrowserReturnDetails;
  };
  /** Missing on the earlier mentions-only ledger means a human explicit mention. */
  readonly source?: GroupDeliverySource;
  readonly purpose?: "reply" | "router";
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
  return delivery.source !== undefined && delivery.source !== "user-mention";
}
export interface GroupSnapshot {
  readonly error?: string;
  readonly group: Group;
  readonly members: readonly GroupMember[];
  readonly messages: readonly GroupMessage[];
  readonly deliveries: readonly GroupDelivery[];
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
  }[];
}

export interface RemoteGroupMemberInput {
  readonly id: string;
  readonly hostId: string;
  readonly instanceId: string;
  readonly agentId: string;
  readonly conversationId: string;
  readonly selectionId: string;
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
    readonly output?: string;
    readonly error?: string;
  };
}

export interface GroupOutboxEntry {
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
  readonly text?: string;
  readonly memberIds: readonly string[];
  readonly requestHash: string;
  readonly acknowledged: boolean;
  readonly createdAt: string;
}
export interface GroupOutboxPage {
  readonly binding: GroupWorkerBinding;
  readonly entries: readonly GroupOutboxEntry[];
  readonly more: boolean;
}
