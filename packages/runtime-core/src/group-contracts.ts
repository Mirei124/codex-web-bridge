/** Local coordinator ledger. Cross-device members and automatic routing are not supported by this slice. */
export interface Group {
  readonly id: string;
  readonly name: string;
  readonly revision: number;
  readonly paused: boolean;
  readonly mode: "mentions";
}
export interface GroupMember {
  readonly id: string;
  readonly groupId: string;
  readonly agentId: string;
  readonly conversationId: string;
  /** Only successful completion advances this boundary; it is not a native consumption acknowledgement. */
  readonly completedThrough: number;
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
    readonly crossDevice: false;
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
