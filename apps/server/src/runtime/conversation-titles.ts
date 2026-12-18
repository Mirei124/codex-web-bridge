import {
  EngineOutcomeUnknown,
  AuxiliaryIsolationRefused,
  type Conversation,
  type ConversationTitleGeneration,
  type EngineExecution,
  type StoredExecution,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { EngineConfiguration } from "./engine-configuration/types.js";
import { redact } from "./engine-configuration/launch.js";
import type { TitleEngineFactory } from "./title-engine.js";
interface Job {
  executionId: string;
  conversationId: string;
  ready: Promise<EngineExecution>;
  reason?: "cancelled" | "timeout";
  startedAt: string;
}
export class ConversationTitles {
  private jobs = new Map<string, Job>();
  private sealed = false;
  constructor(
    private readonly options: {
      store: RuntimeStorage;
      factory: TitleEngineFactory;
      timeoutMs?: number;
      publish(conversation: Conversation): void;
      cleanupUnknown(executionId: string): void;
    },
  ) {}
  recover() {
    for (const conversation of this.options.store.conversations())
      if (conversation.titleGeneration && !conversation.titleGeneration.stopConfirmed) {
        this.options.publish({
          ...conversation,
          titleGeneration: {
            ...conversation.titleGeneration,
            state: "unknown",
            error: "服务重启前的标题辅助调用缺少收尾证明，不会重新执行。",
          },
        });
      }
  }
  seal() {
    this.sealed = true;
  }
  ownsExecution(id: string) {
    return this.jobs.has(id);
  }
  get hasOwnedJobs() {
    return this.jobs.size > 0;
  }
  requiresStopProof(executionId: string) {
    return this.options.store
      .conversations()
      .some(
        (conversation) =>
          conversation.titleGeneration?.executionId === executionId && !conversation.titleGeneration.stopConfirmed,
      );
  }
  async cancel(executionId: string, reason: "cancelled" | "timeout" = "cancelled"): Promise<boolean> {
    const job = this.jobs.get(executionId);
    if (!job) return false;
    job.reason ??= reason;
    const handle = await job.ready;
    await handle.cancel();
    return true;
  }
  private update(
    job: Job,
    state: ConversationTitleGeneration["state"],
    stopConfirmed: boolean,
    error?: string,
    title?: string,
  ) {
    const conversation = this.options.store.conversations().find((value) => value.id === job.conversationId);
    if (!conversation || conversation.titleGeneration?.executionId !== job.executionId) return;
    this.options.publish({
      ...conversation,
      ...(title
        ? { title, titleSource: "automatic" as const, titleRevision: (conversation.titleRevision ?? 0) + 1 }
        : {}),
      titleGeneration: {
        executionId: job.executionId,
        state,
        startedAt: job.startedAt,
        stopConfirmed,
        ...(stopConfirmed ? { finishedAt: new Date().toISOString() } : {}),
        ...(error ? { error } : {}),
      },
    });
  }
  shouldGenerate(execution: StoredExecution, reply: string) {
    const conversationId = execution.conversationId;
    const conversation = this.options.store.conversations().find((value) => value.id === conversationId);
    return (
      !this.sealed &&
      !this.options.store.browsers.cancelled(execution.id, execution.attempts) &&
      !!conversation &&
      conversation.titleSource === "provisional" &&
      !conversation.titleGeneration &&
      !!reply.trim() &&
      !this.options.store.groups.conversation(conversationId) &&
      !this.options.store.groups.workerConversation(conversationId)
    );
  }
  async generate(
    execution: StoredExecution,
    profile: EngineConfiguration,
    reply: string,
    secrets: readonly string[],
  ): Promise<void> {
    const conversation = this.options.store.conversations().find((value) => value.id === execution.conversationId);
    if (
      this.sealed ||
      this.options.store.browsers.cancelled(execution.id, execution.attempts) ||
      !conversation ||
      conversation.titleSource !== "provisional" ||
      conversation.titleGeneration ||
      !reply.trim() ||
      this.options.store.groups.conversation(conversation.id) ||
      this.options.store.groups.workerConversation(conversation.id)
    )
      return;
    const baseRevision = conversation.titleRevision ?? 0;
    const fallbackTitle = () => {
      const safe = redact(execution.input, profile, secrets)
        .replace(/[\x00-\x1f\x7f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .split(/[。！？!?]/u)[0];
      const characters = Array.from(safe);
      return characters.length > 18 ? characters.slice(0, 18).join("") + "…" : safe || "新会话";
    };
    let release!: (handle: EngineExecution) => void;
    const job: Job = {
      executionId: execution.id,
      conversationId: conversation.id,
      startedAt: new Date().toISOString(),
      ready: new Promise((resolve) => {
        release = resolve;
      }),
    };
    this.jobs.set(execution.id, job);
    const failTitle = (reason: string) => {
      const latest = this.options.store.conversations().find(({ id }) => id === job.conversationId);
      const canUseFallback =
        profile.engine === "codex" &&
        latest?.titleSource === "provisional" &&
        (latest.titleRevision ?? 0) === baseRevision;
      this.update(job, "failed", true, reason, canUseFallback ? fallbackTitle() : undefined);
    };
    let handle: EngineExecution;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lifecycleError = () => {
      if (this.jobs.get(execution.id) !== job) return;
      this.update(job, "unknown", false, "主回复已返回，但标题辅助进程的收尾尚未确认；请重试停止。");
      this.options.cleanupUnknown(execution.id);
    };
    try {
      this.options.publish({
        ...conversation,
        titleGeneration: {
          executionId: execution.id,
          state: "running",
          startedAt: job.startedAt,
          stopConfirmed: false,
        },
      });
      if (this.sealed || job.reason || this.options.store.browsers.cancelled(execution.id, execution.attempts)) {
        this.update(job, "cancelled", true);
        return;
      }
      const beforeLaunch = this.options.store.conversations().find((value) => value.id === conversation.id);
      if (beforeLaunch?.titleSource !== "provisional" || (beforeLaunch.titleRevision ?? 0) !== baseRevision) {
        this.update(job, "superseded", true);
        return;
      }
      // A rejected preflight is not a model reply: summarize the first successful answered pair.
      const firstInput = execution.input;
      try {
        handle = this.options.factory({
          execution: {
            id: execution.id,
            agentId: execution.agentId,
            conversationId: execution.conversationId,
            ...(execution.resolvedReasoningEffort
              ? { resolvedReasoningEffort: execution.resolvedReasoningEffort }
              : {}),
          },
          profile,
          firstInput: redact(firstInput, profile, secrets),
          reply: redact(reply, profile, secrets),
          secrets,
          onLifecycleError: lifecycleError,
        });
      } catch {
        handle = { completion: Promise.reject(Error("标题准备失败")), cancel: async () => {} };
      }
      release(handle);
      timer = setTimeout(() => {
        void this.cancel(execution.id, "timeout").catch(lifecycleError);
      }, this.options.timeoutMs ?? 30_000);
      timer.unref?.();
      let result: Awaited<EngineExecution["completion"]>;
      try {
        result = await handle.completion;
      } catch (error) {
        if (error instanceof EngineOutcomeUnknown)
          this.update(job, "unknown", true, "标题请求结果未知，但原生进程已停止，未重试。");
        else
          failTitle(
            error instanceof AuxiliaryIsolationRefused
              ? "无法确认标题辅助任务的无工具隔离配置，未发起模型请求。"
              : "标题辅助调用失败，原生进程已停止。",
          );
        return;
      }
      if (job.reason || result.cancelled) {
        if (job.reason === "timeout") failTitle("标题辅助调用超时，原生进程已停止。");
        else this.update(job, "cancelled", true);
        return;
      }
      const text = redact(result.output ?? "", profile, secrets).trim();
      if (!text || /[\x00-\x1f\x7f]/.test(text) || Array.from(text).length > 120) {
        failTitle("标题返回不是有效的短文本。");
        return;
      }
      const current = this.options.store.conversations().find((value) => value.id === conversation.id);
      if (current?.titleSource !== "provisional" || (current.titleRevision ?? 0) !== baseRevision) {
        this.update(job, "superseded", true);
        return;
      }
      this.update(job, "applied", true, undefined, Array.from(text).slice(0, 40).join(""));
    } finally {
      if (timer) clearTimeout(timer);
      release({ completion: Promise.resolve({}), cancel: async () => {} });
      if (this.jobs.get(execution.id) === job) this.jobs.delete(execution.id);
    }
  }
}
