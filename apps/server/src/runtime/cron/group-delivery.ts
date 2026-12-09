import type { CronGroupIntent, GroupMember } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";

export function currentCronMember(store: RuntimeStorage, conversationId: string) {
  const binding = store.groups.conversation(conversationId);
  if (!binding) return;
  const member = store.groups.member(binding.id);
  if (!member || member.departedAt || member.conversationId !== conversationId)
    throw new RuntimeServiceError("原群成员已离群或更换目录，不能发起新计划运行。", 409);
  return member;
}

/** A public system item anchors the reply. Its command and output stay in the target execution. */
export function publishCronGroupIntent(store: RuntimeStorage, member: GroupMember, intent: CronGroupIntent) {
  const ledger = store.groups;
  const original = ledger.deliveryForExecution(intent.executionId);
  if (original) {
    if (
      original.cron?.runId !== intent.runId ||
      original.cron.planId !== intent.planId ||
      original.conversationId !== intent.conversationId ||
      original.memberId !== member.id
    )
      throw new RuntimeServiceError("原群计划执行身份不匹配。", 409);
    return original;
  }
  if (member.departedAt || member.conversationId !== intent.conversationId)
    throw new RuntimeServiceError("原成员已离群，未通知 Agent。", 409);
  const messageId = "cron-" + intent.executionId;
  const source = { runId: intent.runId, planId: intent.planId, kind: intent.kind };
  ledger.post(
    {
      id: messageId,
      groupId: member.groupId,
      author: "system",
      text: intent.kind === "bash" ? "Bash 计划结果已送往成员会话。" : "定时任务已送往成员会话。",
      mentions: [],
      createdAt: intent.createdAt,
      cronSource: source,
    },
    [
      {
        id: intent.executionId,
        executionId: intent.executionId,
        triggerMessageId: messageId,
        groupId: member.groupId,
        memberId: member.id,
        conversationId: member.conversationId,
        source: "cron",
        cron: source,
        state: "pending",
        input: intent.input,
      },
    ],
  );
  return ledger.delivery(intent.executionId)!;
}
