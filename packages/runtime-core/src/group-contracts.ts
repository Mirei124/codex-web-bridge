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
  readonly mode: "mentions";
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
  };
}
export interface GroupMessage {
  readonly id: string;
  readonly groupId: string;
  readonly sequence: number;
  readonly author: "user" | "member";
  readonly memberId?: string;
  readonly causeMessageId?: string;
  readonly deliveryId?: string;
  readonly text: string;
  readonly mentions: readonly string[];
  readonly createdAt: string;
}
export interface GroupDelivery {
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
export interface GroupSnapshot {
  readonly error?: string;
  readonly group: Group;
  readonly members: readonly GroupMember[];
  readonly messages: readonly GroupMessage[];
  readonly deliveries: readonly GroupDelivery[];
  readonly capabilities: {
    readonly localMentions: true;
    readonly automaticRouting: false;
    readonly crossDevice: true;
    readonly memberTools: false;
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
  readonly dataId: string;
  readonly id: string;
  readonly coordinatorId: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly executionId: string;
  readonly input: string;
}
export interface GroupWorkerDelivery {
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
