import { isDeepStrictEqual } from "node:util";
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
const scopeSchema = {
  type: "string",
  enum: ["current", "all"],
  description:
    "Defaults to current conversation or current member in this group. Use all only when the user explicitly requests a wider scope.",
};
const cadenceSchema = {
  expression: {
    type: "string",
    description: "Five fields: minute hour day month weekday, in execution device timezone. Daily 09:00 is 0 9 * * *.",
  },
  localAt: {
    type: "string",
    description: "Once only: device-local YYYY-MM-DDTHH:mm with no UTC offset. Omit expression.",
  },
};
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
});
const { expectedRevision, ...createFields } = {
  scope: scopeSchema,
  conversationId: {
    ...identifier,
    description:
      "Omit to target this conversation. Only provide an existing permitted conversation ID when the user asks for a different destination.",
  },
  id: {
    ...identifier,
    description:
      "Stable new plan ID, or an existing ID from cron_list. After an uncertain create, reuse this ID and the exact original inputs.",
  },
  proposalId: {
    ...identifier,
    description:
      "Stable identity of the Bash approval proposal. Use as cron_proposal_status.id to check before any retry.",
  },
  name: { type: "string", minLength: 1, maxLength: 200, description: "Human-readable name for a new plan." },
  expectedRevision: {
    type: "integer",
    minimum: 1,
    description: "Required for edits; use the revision returned by cron_list. Omit on create.",
  },
  input: {
    type: "string",
    minLength: 1,
    description: "Reminder message sent to the bound conversation. Omit bash when using input.",
  },
  bash: {
    type: "object",
    properties: {
      command: { type: "string", minLength: 1, maxLength: 32_000 },
      timeoutSeconds: { type: "integer", minimum: 1, maximum: 86_400 },
      retries: { type: "integer", minimum: 0, maximum: 3 },
      failure: { type: "string", enum: ["pause", "continue"] },
      notify: { type: "string", enum: ["none", "failure", "always"] },
    },
    additionalProperties: false,
  },
  ...cadenceSchema,
};
const editFields = { ...createFields, expectedRevision };
const editChanges = ["name", "expression", "localAt", "input", "bash"] as const;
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
    "cron_create",
    "新建本设备的计划。用稳定的 id、name，选择 expression 或 localAt，并选择 input 或 bash。不传 conversationId 时绑定当前会话。自然语言提醒用 input，时间使用执行设备时区。Bash 要提供 proposalId 和命令，等真人批准。结果未知时使用同样的 id 和原参数核对，Bash 用 cron_proposal_status。",
    createFields,
    ["id", "name"],
  ),
  tool(
    "cron_edit",
    "编辑已存在的本设备计划。先从 cron_list 读取 id 和 revision，将 revision 作为 expectedRevision，至少提交一项名称、时间或动作的改动。不会改变目标会话。Bash 新动作、改命令或改时间需要 proposalId 和真人批准；用 cron_proposal_status 核对原提案。",
    editFields,
    ["id", "expectedRevision"],
  ),
  tool(
    "cron_save",
    "兼容旧调用。新的建立或编辑计划请分别用 cron_create 或 cron_edit。普通「每天 9 点在这里提醒我」用 input 和 expression=0 9 * * *，省略 conversationId，绑定当前会话，勿用 Bash、临时计时或新建会话。默认执行设备时区，不确定时用 cron_list 核对。新建用稳定 id、name、唯一时间字段和动作。编辑先 cron_list 查原 id 和 expectedRevision。消息计划保存直接生效；Bash 新建、改命令或改频率返回 pending，等真人批准，丢回执用原 proposalId 查询 cron_proposal_status。",
    editFields,
    ["id"],
  ),
  tool(
    "cron_set_state",
    "用户明确要求时暂停、恢复或删除自己的计划。先找到唯一计划 ID；群内仅在用户明确要求时跨出本群。",
    {
      scope: scopeSchema,
      id: identifier,
      state: { type: "string", enum: ["pause", "resume", "delete"] },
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
    const creating = name === "cron_create";
    const editing = name === "cron_edit";
    const args = object(raw, Object.keys(creating ? editFields : descriptor.inputSchema.properties));
    if (creating) {
      if (args.expectedRevision !== undefined) return fail("新建计划不接受 expectedRevision，请使用 cron_edit。");
      if ((args.expression === undefined) === (args.localAt === undefined))
        return fail("新建计划只接受 expression 或 localAt 其中一种时间。");
      if ((args.input === undefined) === (args.bash === undefined))
        return fail("新建计划只接受 input 或 bash 其中一种动作。");
    }
    if (creating || editing) {
      if (args.name !== undefined && typeof args.name !== "string") return fail("name 必须是计划名称。");
      if (args.input !== undefined && typeof args.input !== "string") return fail("input 必须是计划消息。");
      if (args.proposalId !== undefined) id(args.proposalId);
    }
    if (editing && !editChanges.some((field) => args[field] !== undefined))
      return fail("请至少提供一项要修改的名称、时间或动作。");
    if (editing && args.input !== undefined && args.bash !== undefined) return fail("请仅提交一种动作。");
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
    const stored = plans.find((plan) => plan.id === planId);
    if (stored && !allowed(stored.action.payload.conversationId)) return fail("计划不属于当前 Agent 或请求范围。", 403);
    if (editing && !stored) return fail("计划不存在或已删除，不能通过编辑新建。", 404);
    const existing = creating ? undefined : stored;
    if (name === "cron_set_state") {
      if (!existing) return fail("计划不存在。", 404);
      if (args.state === "delete") {
        this.cron.delete(planId);
        return { id: planId, state: "deleted" };
      }
      if (args.state !== "resume" && args.state !== "pause") return fail("计划状态无效。");
      return this.publicPlan(this.cron.setEnabled(planId, args.state === "resume"));
    }
    // Only the original complete message-create request may be replayed without a revision.
    // Resolve its target again from the caller instead of borrowing the stored plan's target.
    if (
      !editing &&
      existing &&
      args.expectedRevision === undefined &&
      args.bash === undefined &&
      typeof args.name === "string" &&
      typeof args.input === "string" &&
      ((typeof args.expression === "string" && args.localAt === undefined) ||
        (typeof args.localAt === "string" && args.expression === undefined))
    ) {
      return this.publicPlan(
        this.cron.create(
          {
            id: planId,
            name: args.name,
            ...(typeof args.expression === "string"
              ? { expression: args.expression }
              : { localAt: args.localAt as string }),
            action: {
              type: "agent.message",
              payload: { conversationId: target ?? execution.conversationId, input: args.input },
            },
          },
          true,
        ),
      );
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
    const sameDetails =
      editing &&
      existing?.name === planName &&
      existing?.expression === cadence.expression &&
      existing?.once?.localAt === cadence.localAt;
    const changeBash = args.bash !== undefined || (existing?.action.type === "bash" && args.input === undefined);
    if (changeBash) {
      if (args.input !== undefined) return fail("请仅提交一种动作。");
      const settings =
        args.bash === undefined ? {} : object(args.bash, ["command", "timeoutSeconds", "retries", "failure", "notify"]);
      const { conversationId: _, ...original } = existing?.action.type === "bash" ? before! : {};
      const bash = { ...cronBashDefaults, ...original, ...settings };
      if (!validCronBashInput(bash)) return fail("完整的非交互 Bash 命令或设置无效。");
      if (sameDetails && existing?.action.type === "bash" && isDeepStrictEqual(original, bash))
        return fail("没有需要保存的修改。");
      const action = { type: "bash", payload: { conversationId, ...bash } };
      const intent: CronPlanCreate = { id: planId, name: planName, ...cadence, action };
      if (
        existing?.action.type !== "bash" ||
        before?.command !== bash.command ||
        existing.expression !== cadence.expression ||
        existing.once?.localAt !== cadence.localAt
      ) {
        if ((creating || editing) && args.proposalId === undefined)
          return fail("需要 proposalId 以提交 Bash 审批提案。");
        return this.proposals.propose(execution, id(args.proposalId), intent, expectedRevision);
      }
      return this.publicPlan(
        this.cron.edit(planId, { name: planName, ...cadence, bash, expectedRevision: expectedRevision! }, true),
      );
    }
    if (existing?.action.type === "bash") return fail("请保留已批准的 Bash 动作或删除后新建消息计划。");
    const input = args.input ?? before?.input;
    if (typeof input !== "string" || !input.trim()) return fail("请填写计划消息。");
    if (sameDetails && before?.input === input) return fail("没有需要保存的修改。");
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
