import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { validCronBashInput, type CronBashAttempt, type CronRun } from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { CronActionHandler, CronActionObservation } from "./actions.js";
import { RuntimeServiceError } from "../service-errors.js";

const outputLimit = 16_000;
type StopReason = "timeout" | "stopped";
type AttemptResult = Omit<CronBashAttempt, "startedAt" | "endedAt">;
type Live = { stop: (reason: StopReason) => void; finished: Promise<void> };

const groupSignal = (pid: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
};

async function terminateGroup(pid: number) {
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    groupSignal(pid, signal);
    for (let check = 0; check < 50; check++) {
      if (!groupSignal(pid, 0)) return true;
      await delay(20);
    }
  }
  return false;
}

/** Owns command execution only; the notification uses a separate durable conversation delivery ID. */
export class CronBashAction implements CronActionHandler {
  readonly type = "bash";
  readonly retryOwner = "handler";
  private readonly live = new Map<string, Live>();
  private readonly unconfirmedStops = new Set<string>();
  private closing = false;

  constructor(
    private readonly store: RuntimeStorage,
    private readonly write: <T>(operation: () => T) => T,
    private readonly enqueue: (request: { id: string; conversationId: string; input: string }, run: CronRun) => boolean,
  ) {}

  private payload(payload: CronRun["action"]["payload"]) {
    const { conversationId, ...bash } = payload;
    if (typeof conversationId !== "string" || !validCronBashInput(bash))
      throw new RuntimeServiceError("Bash 计划参数无效", 400);
    return { conversationId, ...bash };
  }

  validate(payload: CronRun["action"]["payload"]) {
    const { conversationId } = this.payload(payload);
    const conversation = this.store.conversations().find((item) => item.id === conversationId);
    if (!conversation) throw new RuntimeServiceError("绑定会话不存在", 404);

    if (process.platform === "win32") throw new RuntimeServiceError("当前设备不支持 Bash 进程组", 400);
  }

  canDispatch() {
    return !this.closing;
  }

  inspect(run: CronRun): CronActionObservation {
    if (this.live.has(run.id)) return { state: "active" };
    if (!run.bash?.attempts.length) return { state: "absent" };
    if (run.state === "unknown") return { state: "unknown", error: run.error };
    const error = "Server 重启前的 Bash 结果未确认，请核对运行记录";
    const previous = run.bash.attempts.at(-1)!;
    const attempts =
      previous.state === "running"
        ? [
            ...run.bash.attempts.slice(0, -1),
            {
              ...previous,
              state: "unknown" as const,
              endedAt: new Date().toISOString(),
              error,
            },
          ]
        : run.bash.attempts;
    return { state: "unknown", error, bash: { ...run.bash, attempts } };
  }

  dispatch(run: CronRun) {
    const live: Live = { stop: () => {}, finished: Promise.resolve() };
    this.live.set(run.id, live);
    live.finished = this.execute(run, live)
      .catch((error: unknown) => {
        const current = this.store.cronRun(run.id)!;
        const message = error instanceof Error ? error.message : "Bash 执行未确认";
        this.save({ ...current, state: "unknown", error: message });
      })
      .finally(() => this.live.delete(run.id));
    // Shutdown can await the same rejection if persisting the failure itself failed.
    void live.finished.catch(() => {});
  }

  async stop(planId: string, runId: string) {
    const run = this.store.cronRun(runId);
    const live = this.live.get(runId);
    if (run?.planId !== planId || !live) throw new RuntimeServiceError("该 Bash 运行已结束或需要先核对", 409);
    live.stop("stopped");
    await live.finished;
    return this.store.cronRun(runId)!;
  }

  async close() {
    this.closing = true;
    const active = [...this.live.values()];
    for (const item of active) item.stop("stopped");
    await Promise.all(active.map((item) => item.finished));
    if (this.unconfirmedStops.size) throw new Error("Bash 进程组退出尚未确认");
  }

  flushNotifications() {
    for (const run of this.store.cronPendingNotifications()) {
      const notification = run.bash!.notification!;
      const { conversationId, command } = this.payload(run.action.payload);
      const previous = this.store.execution(notification.executionId);
      const member = this.store.groups.conversation(conversationId);
      const current = member && this.store.groups.member(member.id);
      if (
        !previous &&
        (this.store.cronGroupBindingFrozen(conversationId) ||
          (member && (!current || current.departedAt || current.conversationId !== conversationId)))
      ) {
        this.save({
          ...run,
          bash: {
            ...run.bash!,
            notification: {
              ...notification,
              state: "skipped",
              error: "原成员已离群或更换目录，未通知 Agent。",
            },
          },
        });
        continue;
      }
      const cwd = this.cwd(conversationId);
      const attempt = run.bash!.attempts.at(-1)!;
      const input = [
        `目录：${cwd}`,
        `命令：${command}`,
        `退出码：${attempt.exitCode ?? "无"}`,
        `结果：${{ completed: "完成", failed: "失败", timeout: "超时", stopped: "已停止" }[attempt.state as "completed" | "failed" | "timeout" | "stopped"]}`,
        `输出${attempt.truncated ? "（已截取）" : ""}：\n${attempt.output ?? ""}`,
      ].join("\n");
      try {
        const delivery = this.store.groups.deliveryForExecution(notification.executionId);
        if (!previous && delivery && ["failed", "cancelled"].includes(delivery.state)) {
          this.save({
            ...run,
            bash: {
              ...run.bash!,
              notification: {
                ...notification,
                state: "skipped",
                error: delivery.error ?? "群计划通知未入队。",
              },
            },
          });
          continue;
        }
        if (!previous || (notification.shutdownDeferred && ["cancelled", "paused"].includes(previous.status))) {
          if (!this.enqueue({ id: notification.executionId, conversationId, input }, run)) continue;
        } else if (
          previous.cronSource?.kind !== "bash" ||
          previous.cronSource.runId !== run.id ||
          previous.conversationId !== conversationId
        )
          throw new Error("Bash 通知执行身份冲突，待核对");
        this.save({
          ...run,
          bash: {
            ...run.bash!,
            notification: { ...notification, state: "accepted", shutdownDeferred: undefined, error: undefined },
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "会话通知待重试";
        if (notification.error !== message)
          this.save({ ...run, bash: { ...run.bash!, notification: { ...notification, error: message } } });
      }
    }
  }

  private cwd(conversationId: string) {
    return this.store.conversations().find((item) => item.id === conversationId)!.cwd;
  }

  private save(run: CronRun) {
    this.write(() => this.store.saveCronRun({ ...run, updatedAt: new Date().toISOString() }));
  }

  private async execute(original: CronRun, live: Live) {
    const payload = this.payload(original.action.payload);
    const cwd = this.cwd(payload.conversationId);
    const attempts: CronBashAttempt[] = [];
    for (let retry = 0; retry <= payload.retries; retry++) {
      const startedAt = new Date().toISOString();
      this.save({ ...original, state: "active", bash: { attempts: [...attempts, { state: "running", startedAt }] } });
      const result = await this.runCommand(payload.command, cwd, payload.timeoutSeconds, live);
      attempts.push({ ...result, startedAt, endedAt: new Date().toISOString() });
      const failed = result.state === "failed" || result.state === "timeout";
      if (failed && !this.closing && retry < payload.retries) {
        this.save({ ...original, state: "active", bash: { attempts: [...attempts] } });
        continue;
      }
      if (result.state === "unknown") this.unconfirmedStops.add(original.id);
      const notify =
        result.state !== "unknown" && (payload.notify === "always" || (payload.notify === "failure" && failed));
      const run = {
        ...original,
        state: failed
          ? ("failed" as const)
          : result.state === "stopped"
            ? ("cancelled" as const)
            : (result.state as "completed" | "unknown"),
        error: result.error,
        bash: {
          attempts,
          ...(notify ? { notification: { executionId: randomUUID(), state: "pending" as const } } : {}),
        },
        updatedAt: new Date().toISOString(),
      };
      const plan = this.store.cronPlans().find((plan) => plan.id === run.planId);
      this.write(() =>
        this.store.finishCronRun(
          run,
          failed && payload.failure === "pause" && plan?.enabled
            ? { ...plan, enabled: false, pauseReason: "failed", updatedAt: run.updatedAt }
            : undefined,
        ),
      );
      return;
    }
  }

  private async runCommand(command: string, cwd: string, timeout: number, live: Live): Promise<AttemptResult> {
    const child = spawn("bash", ["--noprofile", "--norc", "-c", command], {
      cwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: process.env.LANG,
        LC_ALL: process.env.LC_ALL,
        TMPDIR: process.env.TMPDIR,
      },
    });
    let size = 0;
    let truncated = false;
    const chunks: Buffer[] = [];
    const capture = (chunk: Buffer) => {
      const room = outputLimit - size;
      if (chunk.length > room) truncated = true;
      if (room <= 0) return;
      const saved = chunk.subarray(0, room);
      chunks.push(saved);
      size += saved.length;
    };
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    let requested: StopReason | undefined;
    let termination: Promise<boolean> | undefined;
    let wake!: () => void;
    const stopping = new Promise<void>((resolve) => {
      wake = resolve;
    });
    const stop = (reason: StopReason) => {
      if (requested) return;
      requested = reason;
      termination = child.pid ? terminateGroup(child.pid).catch(() => false) : Promise.resolve(true);
      wake();
    };
    live.stop = stop;
    const timer = setTimeout(() => stop("timeout"), timeout * 1000);
    const exited = new Promise<{ code: number | null; error?: string }>((resolve) => {
      child.once("exit", (code) => resolve({ code }));
      child.once("error", (error) => resolve({ code: null, error: error.message }));
    });
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    try {
      await Promise.race([closed, stopping]);
      if (!requested && child.pid && groupSignal(child.pid, 0)) {
        stop("stopped");
        // A detached command must not leave a running background group after reporting completion.
        if (!(await termination)) return { state: "unknown", error: "Bash 子进程退出未确认" };
        requested = undefined;
      }
      if (requested && !(await termination)) {
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
        return { state: "unknown", error: "Bash 进程组退出未确认" };
      }
      if (requested) {
        child.stdout.destroy();
        child.stderr.destroy();
      }
      const result = await exited;
      const decoded = Buffer.concat(chunks).toString("utf8");
      const encoded = Buffer.from(decoded);
      truncated ||= encoded.length > outputLimit;
      return {
        state: requested ?? (result.code === 0 ? "completed" : "failed"),
        exitCode: result.code ?? undefined,
        output: truncated ? encoded.subarray(0, outputLimit).toString("utf8") : decoded,
        truncated: truncated || undefined,
        error: result.error,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
