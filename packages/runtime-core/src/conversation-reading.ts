export interface ConversationReading {
  readonly activitySequence: number;
  readonly readSequence: number;
  readonly firstUnreadExecutionId?: string;
  readonly reply?: { readonly sequence: number; readonly executionId: string };
}

export type ConversationMessageActivity =
  | { readonly kind: "input" }
  | {
      readonly kind: "reply";
      readonly executionId: string;
    };

export interface MarkConversationRead {
  readonly conversationId: string;
  readonly through: number;
}

export function isMarkConversationRead(value: unknown): value is MarkConversationRead {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return (
    Object.keys(input).sort().join(",") === "conversationId,through" &&
    typeof input.conversationId === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(input.conversationId) &&
    typeof input.through === "number" &&
    Number.isSafeInteger(input.through) &&
    input.through > 0
  );
}
