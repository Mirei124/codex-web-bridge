import type { BrowserTakeoverRequest, Conversation, StoredExecution, StoredPendingRequest } from "@cwb/runtime-core";
import { InlineStatus } from "../components/ui/status";

export function recentConversations(conversations: readonly Conversation[]): Conversation[] {
  return [...conversations].sort(
    (left, right) => (right.reading?.activitySequence ?? 0) - (left.reading?.activitySequence ?? 0),
  );
}

export function pendingConversationIds(
  pending: readonly StoredPendingRequest[],
  executions: readonly StoredExecution[],
  takeovers: readonly BrowserTakeoverRequest[] = [],
) {
  const ids = new Set<string>();
  for (const request of pending) if (request.state !== "resolved") ids.add(request.conversationId);
  for (const execution of executions)
    if (execution.status === "configuration-blocked") ids.add(execution.conversationId);
  for (const request of takeovers) if (request.state === "pending") ids.add(request.owner.conversationId);
  return ids;
}

export function conversationStatus(conversation: Conversation, pending: ReadonlySet<string>) {
  const reading = conversation.reading;
  return {
    unread: !!reading?.reply && reading.reply.sequence > reading.readSequence,
    pending: pending.has(conversation.id),
  };
}

export function ConversationStatusLabels({ unread, pending }: ReturnType<typeof conversationStatus>) {
  if (!unread && !pending) return null;
  return (
    <span className="inline-flex shrink-0 flex-wrap gap-1 ms-1.5">
      {unread && <InlineStatus>未读</InlineStatus>}
      {pending && <InlineStatus pending>待处理</InlineStatus>}
    </span>
  );
}
