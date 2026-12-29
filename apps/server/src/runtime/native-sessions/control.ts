import {
  nativeAssociationAttachmentKey,
  nativeAttachmentScope,
  nativeReferenceText,
  type NativeAttachments,
} from "./attachments.js";
import type { ConversationImageData, NativePathReferences } from "@cwb/runtime-core";
import { createHash, randomUUID } from "node:crypto";
import type { NativeSessionLedger, NativeExecutionRequest, NativeQueuePause } from "@cwb/storage/runtime";
import {
  nativeClaudePermission,
  parseNativeCommand,
  nativePreferenceName,
  nativeReasoningEffort,
  type NativeClaudePermission,
  type NativeModelPreferences,
} from "@cwb/runtime-core";
import type {
  NativeApprovalDecision,
  NativeHistoryRecords,
  NativeSessionAssociation,
  NativeSessionCacheTarget,
  NativeSessionCacheView,
  NativeSessionEngine,
  NativeSessionSource,
  NativeUserAnswers,
} from "@cwb/runtime-core";
import { NativeActionRejected } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import type { NativeSessionCacheService } from "./cache.js";
import type { NativeSessionService } from "./service.js";
import type { NativeHistoryService } from "./history.js";
import type {
  NativeExecutionHandle,
  NativeExecutionNotice,
  NativeSessionExecutionService,
  NativeTurnResult,
} from "./execution.js";

type Send = {
  requestId: string;
  input: string;
  paths?: NativePathReferences;
  imageIds?: string[];
  preferences?: NativeModelPreferences;
  permissionMode?: NativeClaudePermission;
  confirmDangerous?: true;
};
type Queued = Send & NativeSessionCacheTarget & { acknowledgeRisk?: boolean; skillId?: string };
type New = Send & {
  engine: NativeSessionEngine;
  cwd: string;
  projectId: string | null;
  images?: ConversationImageData[];
};
type Address = NativeSessionCacheTarget & { requestId: string };
type TurnAddress = Address & { nativeTurnId: string };
type HeldRequest = Extract<NativeExecutionNotice, { type: "request" }>["request"];
type Receive = (notice: NativeExecutionNotice & { executionRequestId: string }) => void;
type Live = {
  readonly driverId: string;
  readonly engine: NativeSessionEngine;
  readonly requests: Map<string | number, HeldRequest>;
  associationId?: string;
  handle?: NativeExecutionHandle;
  nativeTurnId?: string;
  permission?: NativeClaudePermission;
};
type Evidence = NonNullable<NativeHistoryRecords["controlTurns"]>;
const reviewedEvidence = (turns: Evidence, branches?: Evidence) => digest(branches?.length ? [turns, branches] : turns);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const conflict = (message: string) => new RuntimeServiceError(message, 409);
const bad = (message: string) => new RuntimeServiceError(message, 400);
export interface ControlReceipt {
  requestId: string;
  state: NativeExecutionRequest["state"];
  associationId?: string;
  nativeTurnId?: string;
  message?: string;
  native?: { nativeId: string; source: NativeSessionSource };
}
interface ControlView {
  revision: number;
  history: NativeSessionCacheView;
  historyVersion: string | undefined;
  actualPermission?: NativeClaudePermission;
  pause?: NativeQueuePause;
  queue: (ControlReceipt & { input?: string })[];
  pending: { executionRequestId: string; request: HeldRequest }[];
}
const receipt = ({
  requestId,
  state,
  associationId,
  nativeTurnId,
  message,
  nativeId,
  environmentId,
  deviceId,
  engine,
}: NativeExecutionRequest): ControlReceipt => ({
  requestId,
  state,
  ...(associationId ? { associationId } : {}),
  ...(nativeTurnId ? { nativeTurnId } : {}),
  ...(message ? { message } : {}),
  ...(nativeId && environmentId && deviceId
    ? { native: { nativeId, source: { engine, environmentId, deviceId } } }
    : {}),
});
function fixedTarget({ id, engine, environmentId, deviceId }: NativeSessionAssociation): NativeSessionCacheTarget {
  return { associationId: id, source: { engine, environmentId, deviceId } };
}

export class NativeExecutionControl {
  private sealed = false;
  private readonly oneTimeModes = new Map<string, { associationId: string; mode: NativeClaudePermission }>();
  private readonly pendingReads = new Map<string, ReturnType<NativeExecutionControl["refreshHistory"]>>();
  private readonly exclusive = new Map<
    string,
    { operation: Promise<unknown>; controller: AbortController; management?: true }
  >();
  private readonly starting = new Set<Promise<void>>();
  private readonly repump = new Set<string>();
  private readonly pumping = new Map<string, Promise<void>>();
  private readonly live = new Map<string, Live>();
  private readonly approvedRisk = new Map<string, string>();
  private readonly listeners = new Map<string, Set<Receive>>();

  constructor(
    private readonly options: {
      attachments?: NativeAttachments;
      drivers: Record<NativeSessionEngine, NativeSessionExecutionService>;
      links: NativeSessionService;
      cache: NativeSessionCacheService;
      history: NativeHistoryService;
      ledger: NativeSessionLedger;
      write<T>(operation: () => T): T;
      assertWritable(): void;
    },
  ) {
    options.write(() => options.ledger.pauseExecutionQueues());
  }

  start(input: New, onNotice?: Receive): ControlReceipt {
    this.validate(input);
    const { engine, cwd, projectId, requestId } = input;
    if (
      !(engine === "codex" || engine === "claude") ||
      typeof cwd !== "string" ||
      !(projectId === null || id(projectId))
    )
      throw bad("原生新会话参数无效。");
    const preferences = this.choice(engine, input.preferences);
    const permissionMode = this.permission(engine, input.permissionMode, input.confirmDangerous);
    const fingerprint = digest([
      "start",
      engine,
      cwd,
      projectId,
      input.input,
      preferences,
      permissionMode,
      ...(input.imageIds?.length ? [input.imageIds] : []),
    ]);
    const previous = this.prior(requestId, fingerprint);
    if (previous) return previous;
    this.assertWritable();
    this.options.write(() =>
      this.options.ledger.addExecutionRequest({ engine, requestId, fingerprint, state: "active" }),
    );
    const live = this.createLive(requestId, engine);
    const task = this.execute(requestId, live, () =>
      this.options.drivers[engine].start(
        {
          requestId: live.driverId,
          cwd,
          projectId,
          input: input.input,
          ...(input.images?.length ? { images: input.images } : {}),
          ...(preferences ? { preferences } : {}),
          ...(permissionMode
            ? { permissionMode, ...(permissionMode === "bypassPermissions" ? { confirmDangerous: true as const } : {}) }
            : {}),
        },
        (notice) => this.notice(requestId, live, notice, onNotice),
      ),
    )
      .then(async (result) => {
        this.finish(requestId, result);
        if (this.sealed || !live.associationId) return;
        if (result.state === "unknown") {
          this.pause(live.associationId, "unknown");
        } else if (result.association) {
          const target = fixedTarget(result.association);
          if (this.options.ledger.executionQueue(target.associationId).some((entry) => entry.state === "queued"))
            await this.reconcile(target, digest([]), result);
          this.pump(target);
        }
      })
      .catch(() => {
        if (!this.sealed && live.associationId) this.pause(live.associationId, "unavailable");
      })
      .catch(() => {})
      .finally(() => {
        this.starting.delete(task);
        this.live.delete(requestId);
      });
    this.starting.add(task);
    return receipt(this.options.ledger.executionRequest(requestId)!);
  }

  replayQueued(input: Queued): ControlReceipt | undefined {
    return this.prior(input.requestId, this.queuedIntent(input).fingerprint);
  }

  async enqueueWithPaths(input: Queued) {
    if (!input.paths) return this.enqueue(input);
    const { link, fingerprint } = this.queuedIntent(input);
    const previous = this.prior(input.requestId, fingerprint);
    if (previous) return previous;
    const scope = nativeAttachmentScope(link.cwd, nativeAssociationAttachmentKey(fixedTarget(link)));
    await nativeReferenceText(scope, input.paths, input.input);
    return this.enqueue(input);
  }

  enqueue(input: Queued): ControlReceipt {
    const { link, preferences, permissionMode, fingerprint } = this.queuedIntent(input);
    const previous = this.prior(input.requestId, fingerprint);
    if (previous) return previous;
    this.assertWritable();
    if (this.hasManagement(link.id)) throw conflict("原生会话正在变更，请先核对管理结果。");
    if (this.options.ledger.archiveScope(link.id)) throw conflict("会话已归档，请先恢复。");
    if (input.imageIds?.length) {
      const scope = nativeAttachmentScope(link.cwd, nativeAssociationAttachmentKey(fixedTarget(link)));
      this.options.attachments?.read(scope.scopeId, input.requestId, input.imageIds);
    }
    this.options.write(() =>
      this.options.ledger.atomic(() => {
        if (
          this.options.ledger.executionCheckpoint(link.id)?.pause &&
          !this.options.ledger.executionQueue(link.id).length
        )
          this.options.ledger.saveExecutionCheckpoint(link.id, { baseline: null, pause: null });
        this.options.ledger.addExecutionRequest({
          requestId: input.requestId,
          engine: link.engine,
          associationId: link.id,
          input: input.input,
          fingerprint,
          state: "queued",
        });
        if (preferences || permissionMode || input.skillId || input.imageIds?.length || input.paths)
          this.options.ledger.saveExecutionChoice(input.requestId, {
            ...preferences,
            ...(permissionMode ? { needsPermission: true } : {}),
            ...(input.skillId ? { skillId: input.skillId } : {}),
            ...(input.imageIds?.length ? { imageIds: input.imageIds } : {}),
            ...(input.paths ? { paths: input.paths } : {}),
          });
      }),
    );
    if (permissionMode) this.oneTimeModes.set(input.requestId, { associationId: link.id, mode: permissionMode });
    if (input.acknowledgeRisk) this.approvedRisk.set(input.requestId, link.id);
    this.pump(fixedTarget(link));
    return receipt(this.options.ledger.executionRequest(input.requestId)!);
  }

  lookup(
    engine: NativeSessionEngine,
    requestId: string,
    target?: NativeSessionCacheTarget,
  ): ControlReceipt | undefined {
    const row = this.options.ledger.executionRequest(requestId);
    if (
      !row ||
      row.engine !== engine ||
      (target && this.options.links.read(target.source, target.associationId).id !== row.associationId)
    )
      return;
    return receipt(row);
  }

  subscribe(target: NativeSessionCacheTarget, onNotice: Receive) {
    const { id } = this.options.links.read(target.source, target.associationId);
    const listeners = this.listeners.get(id) ?? new Set<Receive>();
    listeners.add(onNotice);
    this.listeners.set(id, listeners);
    return () => {
      listeners.delete(onNotice);
      if (!listeners.size && this.listeners.get(id) === listeners) this.listeners.delete(id);
    };
  }

  async read(target: NativeSessionCacheTarget): Promise<ControlView> {
    const link = this.options.links.read(target.source, target.associationId);
    const latest = await this.latest(fixedTarget(link));
    return { ...this.activity(target), history: latest.history, historyVersion: latest.version };
  }

  activity(target: NativeSessionCacheTarget): Omit<ControlView, "history" | "historyVersion"> {
    const link = this.options.links.read(target.source, target.associationId);
    const requests = this.options.ledger.executionQueue(link.id);
    const checkpoint = this.options.ledger.executionCheckpoint(link.id);
    return {
      revision: link.revision,
      actualPermission: requests.map(({ requestId }) => this.live.get(requestId)?.permission).find(Boolean),
      ...(checkpoint?.pause && requests.length ? { pause: checkpoint.pause } : {}),
      queue: requests.map((row) => ({
        ...receipt(row),
        ...(row.state === "queued" && row.input ? { input: row.input } : {}),
      })),
      pending: requests.flatMap(({ requestId }) => {
        const item = this.live.get(requestId);
        return item ? [...item.requests.values()].map((request) => ({ executionRequestId: requestId, request })) : [];
      }),
    };
  }

  async confirm(
    input: Address & {
      revision: number;
      historyVersion: string;
      acknowledgeRisk?: boolean;
      permissionMode?: NativeClaudePermission;
      confirmDangerous?: true;
    },
  ) {
    this.assertWritable();
    const link = this.options.links.read(input.source, input.associationId);
    const target = fixedTarget(link);
    const outstanding = () => this.options.ledger.executionQueue(link.id);
    const head = () => outstanding().find((item) => item.state === "queued" || item.state === "unknown");
    const checkpoint = () => this.options.ledger.executionCheckpoint(link.id);
    const paused = checkpoint();
    if (
      !paused?.pause ||
      link.revision !== input.revision ||
      head()?.requestId !== input.requestId ||
      this.pumping.has(link.id) ||
      outstanding().some((item) => item.state === "active")
    )
      throw conflict("原生队列或关联已改变，请重新核对。");
    const latest = await this.latest(target);
    const occupancy = await this.options.history.occupancy(target);
    const current = this.options.links.read(input.source, input.associationId);
    if (occupancy === "occupied") throw conflict("原生会话正由其他进程使用，请仅浏览。");
    this.assertWritable();
    if (
      !latest.version ||
      input.historyVersion !== latest.version ||
      current.revision !== input.revision ||
      head()?.requestId !== input.requestId ||
      checkpoint()?.pause !== paused.pause ||
      this.pumping.has(link.id)
    )
      throw conflict("原生历史或队列已改变，请查看最新历史后继续。");
    const next = outstanding().find((item) => item.state === "queued");
    if (next && occupancy === "uncertain" && input.acknowledgeRisk !== true)
      throw conflict("无法确认原生会话没有其他写入者；请确认本次继续的风险。");
    const needsPermission = next && this.options.ledger.executionChoice(next.requestId)?.needsPermission;
    if (input.permissionMode !== undefined) {
      if (!next || !needsPermission || next.requestId !== input.requestId)
        throw conflict("此确认不属于需要重新选择权限的原发送请求。");
      const mode = this.permission(link.engine, input.permissionMode, input.confirmDangerous)!;
      this.oneTimeModes.set(next.requestId, { associationId: link.id, mode });
    }
    if (needsPermission && next.requestId === input.requestId && !this.oneTimeModes.has(next.requestId)) {
      this.pause(link.id, "permission", paused.baseline ?? undefined);
      throw conflict("原请求的临时权限已失效，请重新选择，或取消未发项。");
    }
    if (next && input.acknowledgeRisk === true) this.approvedRisk.set(next.requestId, link.id);
    this.options.write(() =>
      this.options.ledger.atomic(() => {
        this.options.ledger.reviewUnknownExecutions(link.id);
        this.options.ledger.saveExecutionCheckpoint(link.id, { baseline: latest.version!, pause: null });
      }),
    );
    this.options.drivers[link.engine].confirmUnknown(target);
    this.pump(target);
  }

  cancel(input: Address): ControlReceipt {
    this.assertWritable();
    const row = this.bound(input);
    if (row.state === "cancelled") return receipt(row);
    if (row.state !== "queued") throw conflict("只能取消尚未发送的原生队列项。");
    this.approvedRisk.delete(row.requestId);
    this.oneTimeModes.delete(row.requestId);
    const ledger = this.options.ledger;
    this.options.write(() =>
      ledger.atomic(() => {
        ledger.settleExecutionRequest(row.requestId, { state: "cancelled" });
        if (!ledger.executionQueue(input.associationId).length)
          ledger.saveExecutionCheckpoint(input.associationId, { baseline: null, pause: null });
      }),
    );
    this.options.attachments?.release(row.requestId);
    void this.live
      .get(row.requestId)
      ?.handle?.cancel()
      .catch(() => {});
    return receipt(this.options.ledger.executionRequest(row.requestId)!);
  }

  stop(input: TurnAddress) {
    return this.active(input).handle!.cancel();
  }

  stopNew(input: { engine: NativeSessionEngine; requestId: string; nativeTurnId?: string }) {
    const row = this.options.ledger.executionRequest(input.requestId);
    const live = this.live.get(input.requestId);
    if (
      row?.engine !== input.engine ||
      row.associationId ||
      row.state !== "active" ||
      !live?.handle ||
      live.nativeTurnId !== input.nativeTurnId
    )
      throw conflict("原生执行操作不属于当前新建回合。");
    return live.handle.cancel();
  }

  respondApproval(input: TurnAddress & { pendingRequestId: string | number; decision: NativeApprovalDecision }) {
    const live = this.pending(input);
    return this.options.drivers[live.engine].respondApproval(
      live.driverId,
      { requestId: input.pendingRequestId, nativeTurnId: input.nativeTurnId },
      input.decision,
    );
  }

  respondUserInput(input: TurnAddress & { pendingRequestId: string | number; answers: NativeUserAnswers }) {
    const live = this.pending(input);
    return this.options.drivers[live.engine].respondUserInput(
      live.driverId,
      { requestId: input.pendingRequestId, nativeTurnId: input.nativeTurnId },
      input.answers,
    );
  }

  async steer(input: TurnAddress & { operationId: string; input: string }): Promise<ControlReceipt> {
    this.validate({ requestId: input.operationId, input: input.input });
    const row = this.bound(input);
    if (row.engine !== "codex") throw bad("当前原生引擎不支持插话。");
    const fingerprint = digest(["steer", row.requestId, row.associationId, input.nativeTurnId, input.input]);
    const requested = this.prior(input.operationId, fingerprint);
    if (requested) return requested;
    const live = this.active(input);
    this.assertWritable();
    const target = fixedTarget(this.options.links.read(input.source, input.associationId));
    this.options.write(() =>
      this.options.ledger.addExecutionRequest({
        requestId: input.operationId,
        engine: live.engine,
        associationId: target.associationId,
        fingerprint,
        state: "active",
      }),
    );
    try {
      await this.options.drivers.codex.steer(live.driverId, input.nativeTurnId, input.input);
      this.finish(input.operationId, { state: "completed", nativeTurnId: input.nativeTurnId });
    } catch (error) {
      if (error instanceof NativeActionRejected) {
        this.finish(input.operationId, { state: "failed", nativeTurnId: input.nativeTurnId });
      } else {
        this.finish(input.operationId, { state: "unknown", nativeTurnId: input.nativeTurnId });
        this.pause(
          target.associationId,
          "unknown",
          this.options.ledger.executionCheckpoint(target.associationId)?.baseline ?? undefined,
        );
      }
    }
    this.pump(target);
    return receipt(this.options.ledger.executionRequest(input.operationId)!);
  }

  completeCommand(input: Address, result: NativeTurnResult) {
    this.options.write(() =>
      this.options.ledger.atomic(() => {
        this.options.ledger.settleExecutionRequest(input.requestId, result);
        if (result.state === "unknown")
          this.options.ledger.saveExecutionCheckpoint(input.associationId, { baseline: null, pause: "unknown" });
      }),
    );
  }

  commandStatus(target: NativeSessionCacheTarget) {
    const { id } = this.options.links.read(target.source, target.associationId);
    const rows = this.options.ledger.executionQueue(id);
    const actualPermission = rows.map(({ requestId }) => this.live.get(requestId)?.permission).find(Boolean);
    const counts = { queued: 0, active: 0, unknown: 0, pending: 0 };
    for (const row of rows) {
      if (row.state === "queued" || row.state === "active" || row.state === "unknown") counts[row.state]++;
      counts.pending += this.live.get(row.requestId)?.requests.size ?? 0;
    }
    return {
      ...counts,
      actualPermission,
      historyState: this.options.cache.read(target).state,
      pause: this.options.ledger.executionCheckpoint(id)?.pause ?? undefined,
    };
  }

  claudeMcp(target: NativeSessionCacheTarget) {
    const link = this.options.links.read(target.source, target.associationId);
    return this.options.drivers.claude.nativeMcp(link.id);
  }

  hasExclusive(associationId: string) {
    return this.exclusive.has(associationId);
  }

  hasManagement(associationId: string) {
    return this.exclusive.get(associationId)?.management === true;
  }

  exclusiveIdle<T>(
    target: NativeSessionCacheTarget,
    operation: (signal: AbortSignal) => Promise<T>,
    management?: true,
  ): Promise<T> {
    this.assertWritable();
    const link = this.options.links.read(target.source, target.associationId);
    if (
      this.exclusive.has(link.id) ||
      this.pumping.has(link.id) ||
      this.options.drivers[link.engine].holds(link.id) ||
      this.options.ledger.executionQueue(link.id).length
    )
      throw conflict("原生会话仍有运行或排队事项，请先处理后再变更会话设置。");
    const controller = new AbortController();
    const pending = Promise.resolve()
      .then(() => operation(controller.signal))
      .finally(() => {
        this.exclusive.delete(link.id);
        this.pump(fixedTarget(link));
      });
    this.exclusive.set(link.id, { operation: pending, controller, management });
    return pending;
  }

  setClaudePermission(input: TurnAddress & { mode: NativeClaudePermission; confirmDangerous?: true }) {
    this.assertWritable();
    const mode = this.permission("claude", input.mode, input.confirmDangerous);
    if (!mode) throw bad("原生 Claude 权限模式无效。");
    const live = this.active(input);
    if (live.engine !== "claude") throw bad("当前回合不是原生 Claude。");
    return this.options.drivers.claude.setClaudePermission(live.driverId, input.nativeTurnId, mode);
  }

  releaseAssociation(association: NativeSessionAssociation) {
    this.listeners.delete(association.id);
    for (const [requestId, associationId] of this.approvedRisk)
      if (associationId === association.id) this.approvedRisk.delete(requestId);
    for (const [requestId, { associationId }] of this.oneTimeModes)
      if (associationId === association.id) this.oneTimeModes.delete(requestId);
    this.options.drivers[association.engine].releaseAssociation(association);
  }

  seal() {
    this.sealed = true;
    for (const { controller } of this.exclusive.values()) controller.abort();
    this.listeners.clear();
    this.approvedRisk.clear();
    this.oneTimeModes.clear();
  }

  async drained() {
    await Promise.allSettled([
      ...this.starting,
      ...this.pumping.values(),
      ...Array.from(this.exclusive.values(), ({ operation }) => operation),
    ]);
  }

  private assertWritable() {
    if (this.sealed) throw new RuntimeServiceError("原生会话执行服务正在关闭。", 503);
    this.options.assertWritable();
  }

  private validate({ requestId, input, imageIds, paths }: Send, skill = false) {
    if (
      !id(requestId) ||
      typeof input !== "string" ||
      (!skill && !input.trim() && !imageIds?.length && !paths) ||
      input.length > 1_000_000
    )
      throw bad("原生会话请求参数无效。");
    if (!skill && parseNativeCommand(input).kind !== "message") throw bad("原生控制命令需通过命令入口处理。");
  }

  private permission(engine: NativeSessionEngine, value: unknown, confirmDangerous?: true) {
    if (value === undefined) return;
    const mode = nativeClaudePermission(value);
    if (engine !== "claude" || !mode || (mode === "bypassPermissions" && confirmDangerous !== true))
      throw bad("不支持此原生 Claude 临时权限。");
    return mode;
  }

  private choice(
    engine: NativeSessionEngine,
    input: NativeModelPreferences | undefined,
  ): NativeModelPreferences | undefined {
    if (input === undefined) return;
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => key !== "model" && key !== "effort") ||
      (input.model !== undefined && !nativePreferenceName(input.model)) ||
      (input.effort !== undefined && !nativeReasoningEffort(engine, input.effort))
    )
      throw bad("原生模型或推理档位无效。");
    const { model, effort } = input;
    if (model === undefined && effort === undefined) return;
    return { model, effort };
  }

  private queuedIntent(input: Queued) {
    if (input.skillId !== undefined && (typeof input.skillId !== "string" || !/^[a-f0-9]{64}$/.test(input.skillId)))
      throw bad("原生 Skill 标识无效。");
    if (input.skillId && (input.imageIds?.length || input.paths)) throw bad("原生 Skill 不能携带此消息的附件。");
    this.validate(input, input.skillId !== undefined);
    if (input.acknowledgeRisk !== undefined && typeof input.acknowledgeRisk !== "boolean")
      throw bad("原生会话风险确认参数无效。");
    const link = this.options.links.read(input.source, input.associationId);
    const preferences = this.choice(link.engine, input.preferences);
    if (link.engine === "codex" && preferences) throw bad("请先更新当前 Codex 原生会话的模型与推理档位。");
    const permissionMode = this.permission(link.engine, input.permissionMode, input.confirmDangerous);
    const fingerprint = digest([
      "continue",
      fixedTarget(link),
      input.input,
      input.acknowledgeRisk === true,
      preferences,
      permissionMode,
      input.skillId,
      ...(input.imageIds?.length || input.paths ? [input.imageIds, input.paths] : []),
    ]);
    return { link, preferences, permissionMode, fingerprint };
  }

  private prior(requestId: string, fingerprint: string) {
    const row = this.options.ledger.executionRequest(requestId);
    if (!row) return;
    if (row.fingerprint !== fingerprint) throw conflict("原生会话请求 ID 已用于不同请求。");
    return receipt(row);
  }

  private bound(input: Address) {
    const { id } = this.options.links.read(input.source, input.associationId);
    const row = this.options.ledger.executionRequest(input.requestId);
    if (!row || row.associationId !== id) throw new RuntimeServiceError("当前关联没有此原生执行请求。", 404);
    return row;
  }

  private active(input: TurnAddress) {
    const row = this.bound(input);
    const live = this.live.get(row.requestId);
    if (row.state !== "active" || !live?.handle || !live.nativeTurnId || live.nativeTurnId !== input.nativeTurnId)
      throw conflict("原生执行操作不属于当前回合。");
    return live;
  }

  currentPending(input: TurnAddress & { pendingRequestId: string | number }) {
    return this.pending(input).requests.get(input.pendingRequestId)!;
  }

  private pending(input: TurnAddress & { pendingRequestId: string | number }) {
    const live = this.active(input);
    if (!live.requests.has(input.pendingRequestId)) throw conflict("原生工具请求不再等待处理。");
    return live;
  }

  private createLive(requestId: string, engine: NativeSessionEngine, associationId?: string) {
    const live: Live = { driverId: randomUUID(), engine, requests: new Map(), associationId };
    this.live.set(requestId, live);
    return live;
  }

  private notice(requestId: string, live: Live, event: NativeExecutionNotice, receive?: Receive) {
    if (event.type === "linked") {
      const { id } = event.association;
      live.associationId = id;
      this.options.write(() => this.options.ledger.recordExecutionStart(requestId, id));
    } else if (event.type === "started") {
      const { nativeTurnId } = event;
      const { associationId } = live;
      live.nativeTurnId = nativeTurnId;
      if (associationId)
        this.options.write(() => this.options.ledger.recordExecutionStart(requestId, associationId, nativeTurnId));
    } else if (event.type === "permission") {
      live.permission = event.mode;
    } else if (event.type === "request") {
      const request = { ...event.request, executionId: requestId, conversationId: live.associationId ?? requestId };
      live.requests.set(request.requestId, request);
      event = { type: "request", request };
    } else if (event.type === "request-resolved") {
      live.requests.delete(event.requestId);
    }
    const listeners = live.associationId ? this.listeners.get(live.associationId) : undefined;
    for (const callback of [...(listeners ?? []), ...(receive ? [receive] : [])]) {
      try {
        callback({ ...event, executionRequestId: requestId });
      } catch {
        // A disconnected consumer does not own the execution.
      }
    }
  }

  private finish(requestId: string, result: NativeTurnResult) {
    this.options.write(() =>
      this.options.ledger.settleExecutionRequest(requestId, {
        ...result,
        // A lost first reply can leave a native identity without an association.
        ...(result.state === "unknown" && result.native
          ? {
              nativeId: result.native.nativeId,
              environmentId: result.native.source.environmentId,
              deviceId: result.native.source.deviceId,
            }
          : {}),
      }),
    );
    this.options.attachments?.release(requestId);
  }

  private async execute(requestId: string, live: Live, start: () => NativeExecutionHandle) {
    try {
      live.handle = start();
      return await live.handle.completion;
    } catch {
      return { state: live.handle ? "unknown" : "failed" } as const;
    } finally {
      this.options.drivers[live.engine].forget(live.driverId);
    }
  }

  private latest(target: NativeSessionCacheTarget) {
    const current = this.pendingReads.get(target.associationId);
    if (current) return current;
    const fresh = this.refreshHistory(target).finally(() => this.pendingReads.delete(target.associationId));
    this.pendingReads.set(target.associationId, fresh);
    return fresh;
  }

  private async refreshHistory(target: NativeSessionCacheTarget) {
    const refresh = async () => {
      let evidence: Evidence | undefined;
      let branches: Evidence | undefined;
      const history = await this.options.cache.refresh(target, (records) => {
        evidence = records.controlTurns;
        branches = records.branchEvidence;
      });
      return {
        history,
        evidence,
        branches,
        version: history.state === "ready" && evidence ? reviewedEvidence(evidence, branches) : undefined,
      };
    };
    const first = await refresh();
    return first.history.state === "unverified" && !this.sealed ? refresh() : first;
  }

  private pause(associationId: string, pause: NativeQueuePause, baseline?: string) {
    this.options.write(() =>
      this.options.ledger.saveExecutionCheckpoint(associationId, { baseline: baseline ?? null, pause }),
    );
  }

  private pump(target: NativeSessionCacheTarget) {
    if (this.sealed || this.exclusive.has(target.associationId)) return;
    if (this.pumping.has(target.associationId)) {
      this.repump.add(target.associationId);
      return;
    }
    const work = this.drain(target)
      .catch(() => {
        if (!this.sealed) this.pause(target.associationId, "unavailable");
      })
      .catch(() => {})
      .finally(() => {
        this.pumping.delete(target.associationId);
        if (this.repump.delete(target.associationId)) this.pump(target);
      });
    this.pumping.set(target.associationId, work);
  }

  private async drain(target: NativeSessionCacheTarget) {
    const { associationId } = target;
    const ledger = this.options.ledger;
    while (!this.sealed) {
      const checkpoint = ledger.executionCheckpoint(associationId);
      const queue = ledger.executionQueue(associationId);
      if (checkpoint?.pause || queue.some((item) => item.state === "active")) return;
      const row = queue.find((item) => item.state === "queued");
      if (!row || row.input == null) return;
      const link = this.options.links.read(target.source, associationId);
      const before = await this.latest(target);
      const occupancy = await this.options.history.occupancy(target);
      if (this.sealed || ledger.executionRequest(row.requestId)?.state !== "queued") continue;
      if (occupancy === "occupied")
        return this.pause(associationId, "occupied", checkpoint?.baseline ?? before.version);
      if (!before.version) return this.pause(associationId, "unavailable", checkpoint?.baseline ?? undefined);
      const baseline = before.version;
      if (checkpoint?.baseline && checkpoint.baseline !== baseline)
        return this.pause(associationId, "history", checkpoint.baseline);
      this.options.links.read(target.source, associationId);
      if (occupancy === "uncertain" && !this.approvedRisk.has(row.requestId))
        return this.pause(associationId, "risk", baseline);
      let pause: NativeQueuePause | undefined;
      const choice = ledger.executionChoice(row.requestId);
      const permissionMode = this.oneTimeModes.get(row.requestId)?.mode;
      if (choice?.needsPermission && !permissionMode) return this.pause(associationId, "permission", baseline);
      const preferences = choice?.model || choice?.effort ? { model: choice.model, effort: choice.effort } : undefined;
      let body = row.input!;
      let images: ConversationImageData[] | undefined;
      if (choice?.paths || choice?.imageIds?.length) {
        try {
          const scope = nativeAttachmentScope(link.cwd, nativeAssociationAttachmentKey(target));
          if (choice.paths) body = await nativeReferenceText(scope, choice.paths, body);
          if (choice.imageIds?.length)
            images = this.options.attachments?.read(scope.scopeId, row.requestId, choice.imageIds);
        } catch {
          if (this.sealed || ledger.executionRequest(row.requestId)?.state !== "queued") continue;
          this.approvedRisk.delete(row.requestId);
          this.oneTimeModes.delete(row.requestId);
          this.options.write(() =>
            ledger.rejectQueuedExecution(row.requestId, "无法读取此条原生消息的附件，请重新选择。"),
          );
          this.options.attachments?.release(row.requestId);
          continue;
        }
      }
      if (this.sealed || ledger.executionRequest(row.requestId)?.state !== "queued") continue;
      const live = this.createLive(row.requestId, row.engine, associationId);
      const result = await this.execute(row.requestId, live, () =>
        this.options.drivers[row.engine].continue(
          {
            ...target,
            requestId: live.driverId,
            input: body,
            ...(images?.length ? { images } : {}),
            ...(choice?.skillId ? { skillId: choice.skillId } : {}),
            ...(preferences ? { preferences } : {}),
            ...(permissionMode
              ? {
                  permissionMode,
                  ...(permissionMode === "bypassPermissions" ? { confirmDangerous: true as const } : {}),
                }
              : {}),
          },
          (event) => this.notice(row.requestId, live, event),
          {
            verify: async (ownedPid) => {
              const latest = await this.latest(target);
              if (latest.version !== baseline) pause = latest.version ? "history" : "unavailable";
              const state = await this.options.history.occupancy(target, ownedPid);
              if (state === "occupied") pause = "occupied";
              if (this.options.links.read(target.source, associationId).revision !== link.revision) pause = "history";
              if (pause) throw conflict("原生队列需要重新核对。");
            },
            commit: () => {
              this.assertWritable();
              this.approvedRisk.delete(row.requestId);
              this.oneTimeModes.delete(row.requestId);
              if (!this.options.write(() => ledger.beginExecutionRequest(row.requestId)))
                throw conflict("原生队列项已取消。");
            },
          },
        ),
      );
      this.live.delete(row.requestId);
      if (this.sealed && ledger.executionRequest(row.requestId)?.state === "queued") return;
      const submitted = ledger.executionRequest(row.requestId)?.state === "active";
      if (!submitted) {
        if (ledger.executionRequest(row.requestId)?.state === "cancelled") continue;
        this.approvedRisk.delete(row.requestId);
        if (result.reason === "skill") {
          this.oneTimeModes.delete(row.requestId);
          this.options.write(() => ledger.rejectQueuedExecution(row.requestId, result.message));
          continue;
        }
        this.options.write(() => ledger.recordQueuedExecutionMessage(row.requestId, result.message));
        return this.pause(
          associationId,
          pause ??
            (result.reason === "configuration" ? "configuration" : undefined) ??
            (result.state === "read-only" ? "occupied" : "unavailable"),
          baseline,
        );
      }
      this.finish(row.requestId, result);
      if (this.sealed) return;
      if (result.state === "unknown") return this.pause(associationId, "unknown", baseline);
      if (!(await this.reconcile(target, baseline, result))) return;
    }
  }

  private async reconcile(target: NativeSessionCacheTarget, baseline: string, result: NativeTurnResult) {
    const { associationId } = target;
    const after = await this.latest(target);
    if (this.options.ledger.executionQueue(associationId).some((row) => row.state === "unknown")) {
      this.pause(associationId, "unknown", baseline);
      return false;
    }
    if (!after.evidence || !after.version) {
      this.pause(associationId, "unavailable", baseline);
      return false;
    }
    const own = result.nativeTurnId;
    const prior = own ? after.evidence.filter(({ id }) => id !== own) : after.evidence;
    const priorBranches = own ? after.branches?.filter(({ id }) => id !== own) : after.branches;
    if (
      reviewedEvidence(prior, priorBranches) !== baseline ||
      (result.state === "completed" && !after.evidence.some(({ id }) => id === own))
    ) {
      this.pause(associationId, "history", baseline);
      return false;
    }
    const ledger = this.options.ledger;
    this.options.write(() =>
      ledger.saveExecutionCheckpoint(associationId, {
        baseline: ledger.executionQueue(associationId).some((entry) => entry.state === "queued")
          ? after.version!
          : null,
        pause: null,
      }),
    );
    return true;
  }
}
