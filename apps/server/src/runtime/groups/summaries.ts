import { randomUUID } from "node:crypto";
import {
  groupTurn,
  plainGroupMessage,
  type GroupDelivery,
  type GroupMember,
  type GroupSummary,
  type GroupSummaryStatus,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";

const terminal = new Set<GroupDelivery["state"]>(["completed", "failed", "cancelled"]);

export function prepareGroupSummary(ledger: RuntimeStorage["groups"], summary: GroupSummary, member: GroupMember) {
  const direct = summary.directDeliveryIds.map((id) => ledger.delivery(id));
  if (direct.some((delivery) => !delivery)) return "原分派的直接目标记录缺失。";
  if (direct.some((delivery) => !terminal.has(delivery.state))) return;
  const dispatch = ledger.message(summary.dispatchMessageId);
  const original = dispatch?.causeMessageId ? ledger.message(dispatch.causeMessageId) : undefined;
  if (!original || original.groupId !== summary.groupId) return "原任务记录缺失。";

  const cutoff = ledger.lastSequence(summary.groupId);
  const targets = direct.map((delivery) => {
    const member = ledger.member(delivery.memberId);
    const reply = ledger.replyForDelivery(delivery.id);
    return {
      memberId: delivery.memberId,
      name: reply?.authorName ?? (member ? ledger.memberName(member) : delivery.memberId),
      state: delivery.state,
      reply: reply && plainGroupMessage(reply),
    };
  });
  const prepared: GroupDelivery = {
    id: randomUUID(),
    executionId: randomUUID(),
    groupId: summary.groupId,
    triggerMessageId: summary.dispatchMessageId,
    memberId: summary.memberId,
    conversationId: summary.conversationId,
    state: "pending",
    source: "assistant-summary",
    purpose: "summary",
    summary: { cutoffSequence: cutoff },
  };
  const render = (includeExcerpts: boolean) => {
    const history = ledger.turnHistory(summary.groupId, member.completedThrough, cutoff, member.id, original.id);
    return groupTurn(
      {
        groupId: summary.groupId,
        memberId: member.id,
        replyingToMessageId: original.id,
        summary: {
          dispatchMessageId: summary.dispatchMessageId,
          originalMessageId: original.id,
          cutoffSequence: cutoff,
          instructions:
            "汇总原任务、直接目标的结果和截至截止点的未读公开讨论。已结束不代表问题已解决。明确标出待验证、失败或取消，仅以普通群回复发表一次。",
          directTargets: targets.map(({ reply, ...target }) => ({
            ...target,
            ...(reply
              ? { reply: includeExcerpts ? reply : { messageId: reply.messageId, sequence: reply.sequence } }
              : {}),
          })),
        },
      },
      original,
      history,
    );
  };
  const rendered = render(true) ?? render(false);
  if (!rendered) return "原任务和直接目标摘要超过分派输入上限。";
  return { delivery: prepared, rendered, cutoff };
}

export function groupSummaryStatus(ledger: RuntimeStorage["groups"], summary: GroupSummary): GroupSummaryStatus {
  const base = { dispatchMessageId: summary.dispatchMessageId };
  if (summary.state === "skipped") return { ...base, state: "skipped", reason: summary.reason };
  if (summary.state === "waiting") return { ...base, state: "waiting" };
  const delivery = summary.deliveryId ? ledger.delivery(summary.deliveryId) : undefined;
  if (!delivery) return { ...base, state: "unknown", reason: "汇总投递记录待核对。" };
  const reply = ledger.replyForDelivery(delivery.id);
  if (delivery.state === "completed" && !reply) return { ...base, state: "unknown", reason: "汇总回复待核对。" };
  const origin = ledger.member(summary.memberId);
  const group = ledger.group(summary.groupId);
  const waiting =
    delivery.state === "pending"
      ? group?.rounds?.manualPaused
        ? "群已暂停。"
        : group?.rounds?.limitPaused
          ? "群达到自动回合上限。"
          : origin?.paused
            ? "原助理成员已暂停。"
            : undefined
      : undefined;
  return {
    ...base,
    state: delivery.state === "dispatching" ? "active" : delivery.state === "cancelled" ? "skipped" : delivery.state,
    ...(delivery.state !== "completed" && { reason: delivery.error ?? waiting }),
    ...(reply ? { replyMessageId: reply.id } : {}),
  };
}
