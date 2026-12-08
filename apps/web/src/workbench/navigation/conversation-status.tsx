import type { BrowserTakeoverRequest, Conversation, StoredExecution, StoredPendingRequest } from "@cwb/runtime-core";
import "./conversation-status.css";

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
    <span className="conversation-status-labels">
      {unread && <span className="conversation-status-unread">未读</span>}
      {pending && <span className="conversation-status-pending">待处理</span>}
    </span>
  );
}
