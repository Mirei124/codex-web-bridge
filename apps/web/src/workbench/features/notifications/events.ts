import type { ClientNotificationKind, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { WorkbenchRoute } from "../../navigation/routes";
import { requestKind } from "../request-kind";
import { pendingRoute } from "../pending/items";
import { requestKey, takeoverKey, type PendingFocus } from "../pending/target";

export interface NotificationTarget extends PendingFocus {
  readonly kind: ClientNotificationKind;
  readonly route: WorkbenchRoute;
  readonly sourceLabel: string;
  readonly groupCompletion?: {
    readonly groupId: string;
    readonly memberId: string;
    readonly agentId: string;
    readonly worker?: { hostId: string; instanceId: string };
  };
}

export interface NotificationSource {
  readonly id: string;
  readonly label: string;
  readonly snapshot: RuntimeSnapshot;
  readonly target?: { hostId: string; instanceId: string };
}

export function notificationTargets(
  { id, label, snapshot, target }: NotificationSource,
  keys?: Set<string>,
): NotificationTarget[] {
  const targets: NotificationTarget[] = [];
  const append = (conversationId: string, kind: ClientNotificationKind, key: string) => {
    if (keys?.has(key)) return;
    const conversation = snapshot.conversations.find(({ id }) => id === conversationId);
    if (!conversation) return;
    keys?.add(key);
    const purpose = conversation.purpose;
    const ownedGroupCandidate =
      kind === "completed" &&
      purpose &&
      ((!target && purpose.kind === "group-member") || (!!target && purpose.kind === "group-worker"));
    targets.push({
      ...(ownedGroupCandidate
        ? {
            groupCompletion: {
              groupId: purpose.groupId,
              memberId: purpose.memberId,
              agentId: conversation.agentId,
              ...(target ? { worker: target } : {}),
            },
          }
        : {}),
      source: id,
      conversationId,
      kind,
      key,
      route: pendingRoute(conversation, target),
      sourceLabel: label.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 160),
    });
  };
  for (const request of snapshot.browserTakeoverRequests ?? []) {
    if (request.state === "pending")
      append(request.owner.conversationId, "takeover", takeoverKey(request.owner.leaseId, request.id));
  }
  for (const request of snapshot.pending) {
    const kind = requestKind(request);
    if (kind && request.state === "pending" && request.attempt !== undefined && request.nativeTurnId)
      append(request.conversationId, kind, requestKey(request));
  }
  for (const execution of snapshot.executions) {
    if (execution.status === "completed")
      append(execution.conversationId, "completed", JSON.stringify(["completed", execution.id]));
  }
  return targets;
}

export class NotificationObservations {
  private readonly seen = new Map<string, { sequence: number; keys: Set<string> }>();
  observe(source: NotificationSource): NotificationTarget[] {
    const previous = this.seen.get(source.id);
    if (previous && previous.sequence >= source.snapshot.sequence) return [];
    const keys = previous?.keys ?? new Set<string>();
    const added = notificationTargets(source, keys);
    this.seen.set(source.id, { sequence: source.snapshot.sequence, keys });
    return previous ? added : [];
  }
}
