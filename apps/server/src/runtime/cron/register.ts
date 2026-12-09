import type {
  ConversationMessageInput,
  CronGroupIntent,
  Runtime,
  RuntimeEventEnvelope,
  StoredExecution,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { CronBashAction } from "./bash.js";
import { CronActionRegistry } from "./actions.js";
import { currentCronMember, publishCronGroupIntent } from "./group-delivery.js";
import { CronService } from "./service.js";

interface CronRuntimeDependencies {
  readonly store: RuntimeStorage;
  readonly runtime: Runtime;
  readonly liveIds: Set<string>;
  readonly agentConfiguration: (id: string) => unknown;
  readonly enqueue: (request: ConversationMessageInput, source: NonNullable<StoredExecution["cronSource"]>) => unknown;
  readonly assertWritable: () => void;
  readonly commit: (operation: () => RuntimeEventEnvelope | undefined) => void;
  readonly write: <T>(operation: () => T) => T;
}

export function registerRuntimeCron({
  store,
  runtime,
  liveIds,
  agentConfiguration,
  enqueue,
  assertWritable,
  commit,
  write,
}: CronRuntimeDependencies): CronService {
  const registry = new CronActionRegistry();
  const groupEnqueue = (request: ConversationMessageInput, source: NonNullable<StoredExecution["cronSource"]>) => {
    const worker = store.groups.workerConversation(request.conversationId);
    const local = currentCronMember(store, request.conversationId);
    if (!worker && !local) return false;
    const agentId = worker?.agentId ?? local!.agentId;
    agentConfiguration(agentId);
    if (store.hasUnknown(agentId)) throw new RuntimeServiceError("Agent 上一轮结果尚未核对，通知待入队");
    const intent: CronGroupIntent = {
      planId: source.planId,
      runId: source.runId,
      kind: source.kind,
      executionId: request.id,
      conversationId: request.conversationId,
      input: request.input,
      createdAt: new Date().toISOString(),
    };
    write(() => {
      if (worker) store.saveCronGroupIntent(intent);
      else publishCronGroupIntent(store, local!, intent);
    });
    return true;
  };
  registry.register({
    type: "agent.message",
    retryOwner: "runtime",
    validate: (payload) => {
      if (
        typeof payload.conversationId !== "string" ||
        typeof payload.input !== "string" ||
        !payload.input.trim() ||
        Buffer.byteLength(payload.input, "utf8") > 1_000_000 ||
        Object.keys(payload).some((key) => !["conversationId", "input"].includes(key))
      )
        throw new RuntimeServiceError("Agent 定时动作需要已有会话与非空消息", 400);
      if (!store.conversations().some((item) => item.id === payload.conversationId))
        throw new RuntimeServiceError("绑定会话不存在", 404);
    },
    canDispatch: (run) => {
      assertWritable();
      const conversation = store.conversations().find((item) => item.id === run.action.payload.conversationId)!;
      currentCronMember(store, conversation.id);
      agentConfiguration(conversation.agentId);
      return !store.hasUnknown(conversation.agentId);
    },
    inspect: (run) => {
      const execution = store.execution(run.executionId);
      if (!execution) {
        const pending = store.groups.deliveryForExecution(run.executionId);
        if (pending?.state === "cancelled" || pending?.state === "failed" || pending?.state === "unknown")
          return { state: pending.state, error: pending.error };
        return pending || store.cronGroupIntent(run.executionId) ? { state: "active" } : { state: "absent" };
      }
      if (
        execution.attempts === 0 &&
        (execution.status === "paused" || (execution.status === "cancelled" && run.shutdownDeferred))
      )
        return { state: "deferred" };
      if (["queued", "running", "retrying", "paused", "configuration-blocked"].includes(execution.status))
        return { state: "active" };
      return { state: execution.status as "completed" | "failed" | "cancelled" | "unknown", error: execution.error };
    },
    dispatch: (run) => {
      const request = {
        id: run.executionId,
        conversationId: run.action.payload.conversationId as string,
        input: run.action.payload.input as string,
      };
      const previous = store.execution(run.executionId);
      if (!previous) {
        const source = { planId: run.planId, runId: run.id };
        if (!groupEnqueue(request, source)) enqueue(request, source);
      } else {
        if (
          previous.attempts !== 0 ||
          !(previous.status === "paused" || (previous.status === "cancelled" && run.shutdownDeferred))
        )
          throw new RuntimeServiceError("该执行不满足安全未开始恢复条件");
        assertWritable();
        if (liveIds.has(previous.id) && !["failed", "cancelled"].includes(runtime.getExecution(previous.id).status))
          throw new RuntimeServiceError("未开始执行仍在收尾，请稍后核对");
        commit(() =>
          store.resumeCronExecution({ ...previous, humanMessage: undefined, status: "queued", error: undefined }, run),
        );
        if (liveIds.has(previous.id)) runtime.resumeUnstarted(previous.id);
        else {
          liveIds.add(previous.id);
          runtime.submit(request);
        }
      }
    },
  });
  const bash = new CronBashAction(
    store,
    (operation) => write(operation),
    (request, run) => {
      const previous = store.execution(request.id);
      if (!previous) {
        const source = { planId: run.planId, runId: run.id, kind: "bash" as const };
        if (groupEnqueue(request, source)) return false;
        enqueue(request, source);
        return true;
      }
      if (previous.attempts !== 0 || !["cancelled", "paused"].includes(previous.status))
        throw new RuntimeServiceError("Bash 通知原执行不满足未开始恢复条件");
      agentConfiguration(previous.agentId);
      if (store.hasUnknown(previous.agentId)) throw new RuntimeServiceError("Agent 上一轮结果尚未核对，通知待入队");
      commit(() => store.saveExecution({ ...previous, status: "queued", error: undefined }));
      if (liveIds.has(previous.id)) runtime.resumeUnstarted(previous.id);
      else {
        liveIds.add(previous.id);
        runtime.submit(request);
      }
      return true;
    },
  );
  registry.register(bash);
  return new CronService({
    bash,
    store: store,
    registry,
    assertTarget: (action, rejectGroup) => {
      const id = action.payload.conversationId;
      if (typeof id !== "string") return;
      const local = currentCronMember(store, id);
      const worker = store.groups.workerConversation(id);
      if (store.cronGroupBindingFrozen(id)) throw new RuntimeServiceError("原群绑定已冻结。", 409);
      if (rejectGroup && (local || worker)) throw new RuntimeServiceError("请在群成员会话中创建群计划。", 409);
    },
    assertWritable: () => assertWritable(),
    write: (operation) => write(operation),
  });
}

/** Preserve the existing identity of an admitted Cron message that is proven not to have started. */
export async function deferCronOnShutdown(
  { store, runtime, write, commit }: Pick<CronRuntimeDependencies, "store" | "runtime" | "write" | "commit">,
  execution: StoredExecution,
): Promise<boolean> {
  const run = store.cronRunForExecution(execution.id);
  const bashNotice = execution.cronSource?.kind === "bash";
  if ((!run && !bashNotice) || execution.attempts !== 0 || runtime.getExecution(execution.id).status !== "queued")
    return false;
  if (bashNotice) write(() => store.markCronBashNotificationDeferred(execution));
  await runtime.cancel(execution.id);
  if (runtime.getExecution(execution.id).status !== "cancelled")
    throw new RuntimeServiceError("未开始的计划执行未确认停止");
  if (!bashNotice) commit(() => store.saveExecution({ ...execution, status: "cancelled" }, run));
  return true;
}
