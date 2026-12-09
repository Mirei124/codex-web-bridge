import {
  cronBashApprovalMethod,
  validCronBashInput,
  type CronBashProposal,
  type CronPlanCreate,
  type NativeRequestTarget,
  type RuntimeEventEnvelope,
  type StoredExecution,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { CronService } from "./service.js";
import { RuntimeServiceError } from "../service-errors.js";

const prefix = "cron-bash-proposal-";
const decisions = ["approve", "decline"] as const;

export class CronProposals {
  constructor(
    private readonly store: RuntimeStorage,
    private readonly cron: CronService,
    private readonly commit: (work: () => RuntimeEventEnvelope | undefined) => void,
  ) {
    this.cron.onPlanChanged = (planId) => this.invalidatePlan(planId);
  }

  matches(requestId: string | number): requestId is string {
    return typeof requestId === "string" && requestId.startsWith(prefix);
  }

  status(execution: StoredExecution, id: string) {
    const proposal = this.store.cronBashProposal(id);
    return proposal &&
      proposal.agentId === execution.agentId &&
      proposal.sourceConversationId === execution.conversationId
      ? { id, planId: proposal.plan.id, state: proposal.state, reason: proposal.reason }
      : { id, state: "not_found" as const };
  }

  propose(execution: StoredExecution, id: string, input: CronPlanCreate, expectedRevision?: number) {
    const existing = this.store.cronBashProposal(id);
    if (existing) {
      if (
        existing.executionId !== execution.id ||
        existing.attempt !== execution.attempts ||
        JSON.stringify(existing.plan) !== JSON.stringify(input) ||
        existing.expectedRevision !== expectedRevision
      )
        throw new RuntimeServiceError("原 Bash 提案已绑定其他内容或尝试。", 409);
      return this.status(execution, id);
    }
    const { conversationId, ...settings } = input.action.payload;
    const conversation = typeof conversationId === "string" ? this.store.conversation(conversationId) : undefined;
    if (
      !conversation ||
      conversation.agentId !== execution.agentId ||
      input.action.type !== "bash" ||
      !validCronBashInput(settings) ||
      !execution.nativeTurnId
    )
      throw new RuntimeServiceError("Bash 提案目标或执行身份无效。", 400);
    const current = this.store.cronPlans().find((plan) => plan.id === input.id);
    if (
      expectedRevision === undefined
        ? current !== undefined
        : !current ||
          current.deletedAt ||
          current.revision !== expectedRevision ||
          current.action.payload.conversationId !== conversationId
    )
      throw new RuntimeServiceError("原计划已变化，请重新读取。", 409);
    const timing = this.cron.preview(input);
    const proposal: CronBashProposal = {
      id,
      plan: input,
      executionId: execution.id,
      attempt: execution.attempts,
      nativeTurnId: execution.nativeTurnId,
      agentId: execution.agentId,
      sourceConversationId: execution.conversationId,
      state: "pending",
      expectedRevision,
      expectedControlVersion: current?.controlVersion ?? 0,
    };
    this.commit(() =>
      this.store.cronTransaction(() => {
        this.store.saveCronBashProposal(proposal);
        return this.store.savePending({
          executionId: execution.id,
          conversationId: execution.conversationId,
          requestId: prefix + id,
          attempt: execution.attempts,
          nativeTurnId: execution.nativeTurnId!,
          kind: "approval",
          method: cronBashApprovalMethod,
          params: {
            toolName: "Bash 计划确认",
            command: settings.command,
            cwd: conversation.cwd,
            details: {
              计划: input.name,
              时区: timing.timezone,
              时间: input.localAt ?? input.expression,
              超时秒数: settings.timeoutSeconds,
              失败重试: settings.retries,
              失败策略: settings.failure === "pause" ? "暂停计划" : "下次照常",
              会话通知: { none: "无", failure: "仅最终失败", always: "每次完成" }[settings.notify],
            },
          },
        });
      }),
    );
    return this.status(execution, id);
  }

  respond(
    executionId: string,
    pendingId: string,
    input: NativeRequestTarget & { answers?: Record<string, string[]>; decision?: string },
  ) {
    const proposal = this.store.cronBashProposal(pendingId.slice(prefix.length));
    const execution = this.store.execution(executionId);
    if (
      !proposal ||
      !execution ||
      proposal.executionId !== executionId ||
      proposal.nativeTurnId !== input.nativeTurnId ||
      proposal.attempt !== input.attempt ||
      execution.attempts !== proposal.attempt ||
      execution.nativeTurnId !== proposal.nativeTurnId
    )
      throw new RuntimeServiceError("Bash 提案不属于原执行尝试。", 409);
    const answer = input.answers?.choice?.[0];
    const reason = input.answers?.reason?.[0]?.trim();
    if (
      input.decision ||
      !decisions.some((decision) => decision === answer) ||
      input.answers?.choice?.length !== 1 ||
      Object.keys(input.answers).some((key) => !["choice", "reason"].includes(key)) ||
      (input.answers.reason &&
        (answer !== "decline" || input.answers.reason.length !== 1 || (reason?.length ?? 0) > 2000))
    )
      throw new RuntimeServiceError("请选择批准或拒绝。", 400);
    const state = answer === "approve" ? "approved" : "declined";
    if (proposal.state === state && proposal.reason === reason) return;
    if (proposal.state !== "pending") throw new RuntimeServiceError("原提案已结束，请刷新核对。", 409);
    const pending = this.store.pending().find((row) => row.executionId === executionId && row.requestId === pendingId);
    if (pending?.state !== "pending" || pending.method !== cronBashApprovalMethod)
      throw new RuntimeServiceError("原提案状态需要核对。", 409);
    if (state === "declined") {
      this.finish({ ...proposal, state, reason });
      return;
    }
    if (!["running", "completed"].includes(execution.status)) {
      this.finish({ ...proposal, state: "invalid" });
      throw new RuntimeServiceError("原执行已失效，请重新提案。", 409);
    }
    const plan = proposal.plan;
    const current = this.store.cronPlans().find((item) => item.id === plan.id);
    if (
      proposal.expectedRevision === undefined
        ? current !== undefined
        : !current ||
          current.deletedAt ||
          current.revision !== proposal.expectedRevision ||
          (current.controlVersion ?? 0) !== proposal.expectedControlVersion
    ) {
      this.finish({ ...proposal, state: "invalid" });
      throw new RuntimeServiceError("已批准的原计划发生变化，请重新提案。", 409);
    }
    const { conversationId: _, ...settings } = plan.action.payload;
    if (!validCronBashInput(settings)) throw new RuntimeServiceError("原 Bash 提案参数无效。", 409);
    try {
      this.cron.preview(plan);
    } catch (error) {
      if (error instanceof RuntimeServiceError && error.statusCode < 500)
        this.finish({ ...proposal, state: "invalid" });
      throw error;
    }
    this.commit(() =>
      this.store.cronTransaction(() => {
        if (current)
          this.cron.edit(
            current.id,
            {
              ...(plan.localAt === undefined ? { expression: plan.expression } : { localAt: plan.localAt }),
              name: plan.name,
              expectedRevision: current.revision,
              bash: settings,
            },
            true,
          );
        else this.cron.create(plan, true);
        this.store.saveCronBashProposal({ ...proposal, state });
        return this.store.resolvePending(proposal.executionId, pendingId);
      }),
    );
    this.invalidatePlan(plan.id);
  }

  private finish(proposal: CronBashProposal) {
    this.commit(() =>
      this.store.cronTransaction(() => {
        this.store.saveCronBashProposal(proposal);
        return this.store.resolvePending(proposal.executionId, prefix + proposal.id);
      }),
    );
  }

  invalidateConversation(conversationId: string) {
    for (const proposal of this.store.pendingCronBashProposalsForConversation(conversationId))
      this.finish({ ...proposal, state: "invalid" });
  }

  private invalidatePlan(planId: string) {
    const pending = this.store.pendingCronBashProposals(planId);
    for (const proposal of pending) this.finish({ ...proposal, state: "invalid" });
  }
}
