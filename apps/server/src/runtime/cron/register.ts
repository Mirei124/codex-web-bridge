import type { ConversationMessageInput, Runtime, RuntimeEventEnvelope, StoredExecution } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { CronBashAction } from "./bash.js";
import { CronActionRegistry } from "./actions.js";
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
  registry.register({
    type: "agent.message",
    retryOwner: "runtime",
    validate: (payload) => {
      if (
        typeof payload.conversationId !== "string" ||
        typeof payload.input !== "string" ||
        !payload.input.trim() ||
        payload.input.length > 1_000_000 ||
        Object.keys(payload).some((key) => !["conversationId", "input"].includes(key))
      )
        throw new RuntimeServiceError("Agent 定时动作需要已有会话与非空消息", 400);
      if (!store.conversations().some((item) => item.id === payload.conversationId))
        throw new RuntimeServiceError("绑定会话不存在", 404);
      if (store.groups.conversation(payload.conversationId) || store.groups.workerConversation(payload.conversationId))
        throw new RuntimeServiceError("群专用会话不能绑定普通定时消息，请通过群消息分派。", 409);
    },
    canDispatch: (run) => {
      assertWritable();
      const conversation = store.conversations().find((item) => item.id === run.action.payload.conversationId)!;
      agentConfiguration(conversation.agentId);
      return !store.hasUnknown(conversation.agentId);
    },
    inspect: (run) => {
      const execution = store.execution(run.executionId);
      if (!execution) return { state: "absent" };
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
      if (!previous) enqueue(request, { planId: run.planId, runId: run.id });
      else {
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
        enqueue(request, { planId: run.planId, runId: run.id, kind: "bash" });
        return;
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
    },
  );
  registry.register(bash);
  return new CronService({
    bash,
    store: store,
    registry,
    assertWritable: () => assertWritable(),
    write: (operation) => write(operation),
  });
}
