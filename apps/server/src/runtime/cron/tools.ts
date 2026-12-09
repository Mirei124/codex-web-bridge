import {
  cronBashDefaults,
  validCronBashInput,
  type CronPlan,
  type CronPlanCreate,
  type CronScheduleInput,
  type StoredExecution,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import type { CronProposals } from "./proposals.js";
import type { CronService } from "./service.js";

const identifier = { type: "string", pattern: "^[A-Za-z0-9_-]{1,100}$" };
const scopeSchema = { enum: ["current", "all"] };
const cadenceSchema = { expression: { type: "string" }, localAt: { type: "string" } };
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
});
export const cronTools = [
  tool(
    "cron_list",
    "列出本设备由自己负责的计划。群内默认当前成员本群，普通会话默认当前会话。用户明确要求扩大范围才用 all，或精确指定自己会话。目标有歧义先追问。",
    {
      scope: scopeSchema,
      conversationId: identifier,
    },
  ),
  tool(
    "cron_save",
    "用户交办且时间明确时建立/修改计划。使用设备时区；周期提交 Cron 表达式、一次性提交 YYYY-MM-DDTHH:mm。消息计划直接保存，Bash 新建、改命令或改频率只发真人提案。保留相同提案 ID 核对丢失的结果，拒绝后使用新提案 ID。",
    {
      scope: scopeSchema,
      conversationId: identifier,
      id: identifier,
      proposalId: identifier,
      name: { type: "string" },
      expectedRevision: { type: "integer" },
      input: { type: "string" },
      bash: {
        type: "object",
        properties: {
          command: { type: "string" },
          timeoutSeconds: { type: "integer" },
          retries: { type: "integer" },
          failure: { enum: ["pause", "continue"] },
          notify: { enum: ["none", "failure", "always"] },
        },
        additionalProperties: false,
      },
      ...cadenceSchema,
    },
    ["id"],
  ),
  tool(
    "cron_set_state",
    "用户明确要求时暂停、恢复或删除自己的计划。先找到唯一计划 ID；群内仅在用户明确要求时跨出本群。",
    {
      scope: scopeSchema,
      id: identifier,
      state: { enum: ["pause", "resume", "delete"] },
    },
    ["id", "state"],
  ),
  tool(
    "cron_copy",
    "用户明确要求时，将同一群成员由换目录冻结的计划复制到当前新会话。离群再加入不具备复制资格。Bash 副本必须由真人重新批准。",
    {
      sourceId: identifier,
      id: identifier,
      proposalId: identifier,
    },
    ["sourceId", "id"],
  ),
  tool("cron_proposal_status", "只读核对本会话自己发出的原 Bash 提案和真人决定。", { id: identifier }, ["id"]),
];

const fail = (text: string, statusCode = 400): never => {
  throw new RuntimeServiceError(text, statusCode);
};
function object(input: unknown, keys: readonly string[]) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !keys.includes(key))
  )
    return fail("计划工具字段无效。");
  return input as Record<string, unknown>;
}
const id = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : fail("计划身份无效。");
const optionalId = (value: unknown) => (value === undefined ? undefined : id(value));
const revision = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) >= 1 ? Number(value) : fail("请提供原计划版本。");

export class CronManagement {
  constructor(
    private readonly store: RuntimeStorage,
    private readonly cron: CronService,
    private readonly proposals: CronProposals,
  ) {}

  private binding(conversationId: string) {
    const worker = this.store.groups.workerConversation(conversationId);
    if (worker) return { groupId: worker.groupId, memberId: worker.memberId };
    const member = this.store.groups.conversation(conversationId);
    return member && { groupId: member.groupId, memberId: member.id };
  }

  private scope(execution: StoredExecution, requested: unknown, targetId?: string) {
    if (requested !== undefined && requested !== "all" && requested !== "current") fail("计划范围无效。");
    const source = this.binding(execution.conversationId);
    return (conversationId: unknown) => {
      if (typeof conversationId !== "string" || (targetId && targetId !== conversationId)) return false;
      const conversation = this.store.conversation(conversationId);
      if (conversation?.agentId !== execution.agentId) return false;
      if (requested === "all") return true;
      const target = this.binding(conversationId);
      if (source) return target?.groupId === source.groupId && target.memberId === source.memberId;
      return targetId ? !target : conversationId === execution.conversationId;
    };
  }

  private publicPlan(plan: CronPlan) {
    return { ...plan, timezone: this.cron.currentTimezone(), entry: "工作台 → 计划任务" };
  }

  call(execution: StoredExecution, name: string, raw: unknown) {
    const descriptor = cronTools.find((tool) => tool.name === name);
    if (!descriptor) return fail("未知计划工具。");
    const args = object(raw, Object.keys(descriptor.inputSchema.properties));
    if (name === "cron_proposal_status") return this.proposals.status(execution, id(args.id));
    const plans = this.store.cronPlans().filter((plan) => !plan.deletedAt);
    if (name === "cron_copy") {
      const source = plans.find((plan) => plan.id === id(args.sourceId));
      const sourceConversation = source?.action.payload.conversationId;
      const from = typeof sourceConversation === "string" && this.binding(sourceConversation);
      const to = this.binding(execution.conversationId);
      if (
        !source ||
        !from ||
        !to ||
        from.groupId !== to.groupId ||
        from.memberId !== to.memberId ||
        sourceConversation === execution.conversationId ||
        !this.store.cronGroupBindingFrozen(sourceConversation as string) ||
        this.store.conversation(sourceConversation as string)?.agentId !== execution.agentId
      )
        return fail("只允许复制同一成员换目录前的原计划。", 409);
      const copy: CronPlanCreate = {
        id: id(args.id),
        name: source.name,
        ...(source.once ? { localAt: source.once.localAt } : { expression: source.expression }),
        action: { ...source.action, payload: { ...source.action.payload, conversationId: execution.conversationId } },
      };
      if (copy.action.type === "bash") return this.proposals.propose(execution, id(args.proposalId), copy);
      return this.publicPlan(this.cron.create(copy, true));
    }
    const target = optionalId(args.conversationId);
    const allowed = this.scope(execution, args.scope, target);
    if (name === "cron_list") {
      if (target && !allowed(target)) return fail("目标会话不在当前计划范围。", 403);
      return {
        timezone: this.cron.currentTimezone(),
        plans: plans.filter((plan) => allowed(plan.action.payload.conversationId)).map((plan) => this.publicPlan(plan)),
      };
    }
    const planId = id(args.id);
    const existing = plans.find((plan) => plan.id === planId);
    if (existing && !allowed(existing.action.payload.conversationId))
      return fail("计划不属于当前 Agent 或请求范围。", 403);
    if (name === "cron_set_state") {
      if (!existing) return fail("计划不存在。", 404);
      if (args.state === "delete") {
        this.cron.delete(planId);
        return { id: planId, state: "deleted" };
      }
      if (args.state !== "resume" && args.state !== "pause") return fail("计划状态无效。");
      return this.publicPlan(this.cron.setEnabled(planId, args.state === "resume"));
    }
    const conversationId = existing?.action.payload.conversationId ?? target ?? execution.conversationId;
    if (typeof conversationId !== "string" || !allowed(conversationId)) return fail("目标会话不在当前计划范围。", 403);
    const expectedRevision = existing ? revision(args.expectedRevision) : undefined;
    if ((existing && existing.revision !== expectedRevision) || (!existing && args.expectedRevision !== undefined))
      return fail("原计划已变化，请重新读取。", 409);
    if (args.localAt !== undefined && args.expression !== undefined) return fail("仅指定一种计划时间。");
    const cadence: CronScheduleInput =
      typeof args.localAt === "string"
        ? { localAt: args.localAt }
        : typeof args.expression === "string"
          ? { expression: args.expression }
          : args.expression !== undefined || args.localAt !== undefined
            ? fail("无效的计划时间。")
            : existing?.once
              ? { localAt: existing.once.localAt }
              : existing?.expression
                ? { expression: existing.expression }
                : fail("请先明确计划时间。");
    const planName = args.name ?? existing?.name;
    if (typeof planName !== "string" || !planName.trim() || planName.length > 200) return fail("请填写计划名称。");
    const before = existing?.action.payload;
    const changeBash = args.bash !== undefined || (existing?.action.type === "bash" && args.input === undefined);
    if (changeBash) {
      if (args.input !== undefined) return fail("请仅提交一种动作。");
      const settings =
        args.bash === undefined ? {} : object(args.bash, ["command", "timeoutSeconds", "retries", "failure", "notify"]);
      const { conversationId: _, ...original } = existing?.action.type === "bash" ? before! : {};
      const bash = { ...cronBashDefaults, ...original, ...settings };
      if (!validCronBashInput(bash)) return fail("完整的非交互 Bash 命令或设置无效。");
      const action = { type: "bash", payload: { conversationId, ...bash } };
      const intent: CronPlanCreate = { id: planId, name: planName, ...cadence, action };
      if (
        existing?.action.type !== "bash" ||
        before?.command !== bash.command ||
        existing.expression !== cadence.expression ||
        existing.once?.localAt !== cadence.localAt
      ) {
        return this.proposals.propose(execution, id(args.proposalId), intent, expectedRevision);
      }
      return this.publicPlan(
        this.cron.edit(planId, { name: planName, ...cadence, bash, expectedRevision: expectedRevision! }, true),
      );
    }
    if (existing?.action.type === "bash") return fail("请保留已批准的 Bash 动作或删除后新建消息计划。");
    const input = args.input ?? before?.input;
    if (typeof input !== "string" || !input.trim()) return fail("请填写计划消息。");
    return this.publicPlan(
      existing
        ? this.cron.edit(planId, { name: planName, ...cadence, input, expectedRevision: expectedRevision! }, true)
        : this.cron.create(
            {
              id: planId,
              name: planName,
              ...cadence,
              action: { type: "agent.message", payload: { conversationId, input } },
            },
            true,
          ),
    );
  }
}
