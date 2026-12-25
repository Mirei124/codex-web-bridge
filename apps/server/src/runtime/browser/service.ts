import { BrowserProviderRegistry } from "./provider-registry.js";
import { randomUUID, createHash } from "node:crypto";
import { browserCommandChangesTab, isBrowserReturnDetails } from "@cwb/runtime-core";
import type {
  BrowserControlReceipt,
  BrowserControlRequest,
  BrowserHostPort,
  BrowserReviewSummary,
  BrowserReviewConfirmation,
  BrowserCommandRequest,
  BrowserOperation,
  BrowserOwner,
  BrowserSnapshot,
  BrowserState,
  BrowserContinuation,
  BrowserFinishRequest,
  BrowserHumanSession,
  BrowserHumanRequest,
  BrowserHumanReceipt,
  BrowserTakeoverRequest,
  RuntimeEventEnvelope,
  BrowserReturnTarget,
  BrowserHumanReturnInput,
  BrowserReturnDetails,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";

interface Options {
  store: RuntimeStorage;
  instanceId: string;
  host?: BrowserHostPort;
  assertWritable(): void;
  write<T>(operation: () => T): T;
  activeOwner(agentId: string, owner: BrowserOwner): boolean;
  continuationReady?(): void;
  publishTakeover?(operation: () => RuntimeEventEnvelope): void;
  humanHandoffTarget?(agentId: string): BrowserReturnTarget | undefined;
  freezeHumanHandoff?(agentId: string, selected?: string): NonNullable<BrowserHumanSession["handoff"]>;
  humanReady?(): void;
}
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
/** IDs correlate proofs; none are bearer capabilities. Host authorization is trusted injection only. */
/** The request was refused before a new takeover could be recorded. */
export class BrowserTakeoverRequestConflict extends RuntimeServiceError {}

export class BrowserService {
  readonly providers: BrowserProviderRegistry;
  private sealed = false;
  private hostOnline = true;
  private unsubscribeHost?: () => void;
  private readonly settlements = new Map<string, Promise<void>>();
  private readonly flights = new Map<string, Promise<BrowserSnapshot>>();
  private readonly humanFlights = new Map<string, Promise<BrowserHumanSession>>();
  constructor(private readonly options: Options) {
    this.providers = new BrowserProviderRegistry(options.host, options.instanceId);
    this.hostOnline = this.providers.available;
    for (const session of options.store.browsers.humanSessions())
      if (session.phase !== "closed")
        this.saveHuman({
          ...session,
          revision: session.revision + 1,
          phase: "unknown",
          error: "上一服务的手动浏览结果待核对，不会重放。",
        });
    for (const state of options.store.browsers.states())
      if (state.phase !== "idle")
        options.write(() =>
          options.store.browsers.save(
            {
              ...state,
              revision: state.revision + 1,
              phase: "fenced",
              error: stopped(state)
                ? "上次浏览器宿主已确认停止，原接管来源仍保留。"
                : "上一服务的浏览器租约已封闭，请显式核对；不会重放操作。",
            },
            state.revision,
          ),
        );
    this.unsubscribeHost = this.providers.onLost((instanceId) => {
      try {
        options.write(() => this.hostDisconnected(instanceId));
      } catch {
        this.sealed = true;
      }
    });
  }
  /** Trusted injection only. A new provider never changes an old lease or continuation. */
  attachProvider(host: BrowserHostPort): string {
    this.options.assertWritable();
    if (this.sealed) throw new RuntimeServiceError("浏览器服务已封闭。", 503);
    const generation = this.providers.attach(host);
    this.hostOnline = this.providers.available;
    return generation;
  }
  detachProvider(hostInstanceId: string, drainCommands: () => Promise<void> = async () => {}): Promise<void> {
    this.options.assertWritable();
    if (this.sealed) return Promise.reject(new RuntimeServiceError("浏览器服务已封闭。", 503));
    return this.providers.detach(
      hostInstanceId,
      async () => {
        await Promise.allSettled([
          ...this.flights.values(),
          ...this.settlements.values(),
          ...this.humanFlights.values(),
        ]);
        await drainCommands();
      },
      () => {
        this.closeHumanProof(hostInstanceId);
        for (const state of this.options.store.browsers.states())
          if (state.hostInstanceId === hostInstanceId && !stopped(state))
            this.save(
              {
                ...state,
                revision: state.revision + 1,
                phase: "fenced",
                stopProof: { hostInstanceId, runtimeInstanceId: this.options.instanceId },
              },
              state.revision,
            );
      },
    );
  }
  list(): BrowserSnapshot[] {
    return this.options.store.agents().map((agent) => this.snapshot(agent.id));
  }
  snapshot(agentId: string): BrowserSnapshot {
    this.agent(agentId);
    const state = this.options.store.browsers.state(agentId) ?? { agentId, revision: 0, phase: "idle" as const };
    const operation = state.actionId ? this.options.store.browsers.operation(state.actionId) : undefined;
    const continuation = state.continuationId
      ? this.options.store.browsers.continuation(state.continuationId)
      : undefined;
    const unavailable =
      !!state.hostInstanceId &&
      !stopped(state) &&
      (!this.hostOnline || state.hostInstanceId !== this.providers.host?.instanceId);
    const manual = this.options.store.browsers
      .humanSessions()
      .filter((s) => s.agentId === agentId)
      .at(-1);
    const handoff = manual?.handoff;
    const takeoverRequest = state.owner && this.options.store.browsers.takeoverRequest(state.owner.leaseId);
    const takeoverAccess =
      takeoverRequest?.state !== "pending"
        ? undefined
        : stopped(state)
          ? "previous-lease-stopped"
          : !this.hostOnline || !this.providers.available
            ? "host-offline"
            : state.hostInstanceId !== this.providers.host?.instanceId ||
                state.runtimeInstanceId !== this.options.instanceId
              ? "host-replaced"
              : "ready";
    return {
      takeoverRequest,
      takeoverAccess,
      humanReturnTarget: manual?.phase === "human" ? this.options.humanHandoffTarget?.(agentId) : undefined,
      humanSession: this.options.store.browsers.activeHumanSession(agentId),
      humanHandoff: handoff
        ? {
            ...handoff,
            state:
              manual?.phase !== "closed" || manual.receipt?.state !== "applied"
                ? "await-release"
                : !handoff.conversationId
                  ? "no-target"
                  : this.options.store.execution(handoff.executionId)
                    ? "queued"
                    : "pending",
          }
        : undefined,
      available: this.providers.available && this.hostOnline && !this.sealed,
      review: this.review(agentId),
      state: unavailable
        ? { ...state, phase: "fenced", error: "浏览器宿主不可用或实例已变化，旧租约不会恢复。" }
        : this.options.store.browsers.unresolvedCommands(agentId).length
          ? { ...state, error: state.error ?? "网页操作结果尚未确认，请人工接管核对后完成接管。" }
          : state,
      ...(operation ? { operation } : {}),
      ...(continuation ? { continuation } : {}),
    };
  }
  operation(id: string): BrowserOperation {
    const value = this.options.store.browsers.operation(id);
    if (!value) throw new RuntimeServiceError("浏览器控制记录不存在。", 404);
    return value;
  }
  /** Internal execution boundary only. Never exposed as an HTTP claim endpoint. */
  claim(agentId: string, owner: BrowserOwner): Promise<BrowserSnapshot> {
    this.writable();
    this.agent(agentId);
    this.freeFlight(agentId);
    if (this.options.store.browsers.activeHumanSession(agentId))
      throw new RuntimeServiceError("该 Agent 正在手动浏览或等待核对，请先结束手动浏览。", 409);
    if (this.options.store.browsers.unresolvedCommands(agentId).length)
      throw new RuntimeServiceError("该 Agent 的网页操作仍待人工核对，不能创建新租约绕过。", 409);
    if (
      !validId(owner.leaseId) ||
      !validId(owner.executionId) ||
      !validId(owner.conversationId) ||
      !Number.isInteger(owner.attempt) ||
      owner.attempt < 1 ||
      !this.options.activeOwner(agentId, owner) ||
      this.options.store.browsers.cancelled(owner.executionId)
    )
      throw new RuntimeServiceError("浏览器占用必须来自当前实际执行的 Agent 回合。", 409);
    if (this.options.store.groups.workerConversation(owner.conversationId))
      throw new RuntimeServiceError("群 worker 尚无同设备桌面浏览器宿主。", 409);
    const state = this.snapshot(agentId).state;
    const freshAfterStop = stopped(state) && !state.takeoverId && state.owner?.leaseId !== owner.leaseId;
    if (
      (state.owner && this.options.store.browsers.takeoverRequest(state.owner.leaseId)?.state === "pending") ||
      state.takeoverId ||
      (state.phase !== "idle" && !freshAfterStop)
    )
      throw new RuntimeServiceError("该 Agent 的浏览器已被占用或需要核对。", 409);
    const context: BrowserOwner = {
      leaseId: owner.leaseId,
      executionId: owner.executionId,
      conversationId: owner.conversationId,
      attempt: owner.attempt,
    };
    const request: BrowserControlRequest = {
      id: randomUUID(),
      kind: "grant",
      agentId,
      owner: context,
      hostInstanceId: this.providers.host!.instanceId,
      runtimeInstanceId: this.options.instanceId,
    };
    return this.begin(state, request, "claiming");
  }
  /** Internal trusted-provider coordination. No HTTP/renderer entry point in this checkpoint. */
  openHumanSession(
    agentId: string,
    input: { sessionId: string; expectedRevision: number },
  ): Promise<BrowserHumanSession> {
    this.writable();
    this.agent(agentId);
    if (!validId(input.sessionId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
      throw new RuntimeServiceError("手动浏览参数无效。", 400);
    const ledger = this.options.store.browsers,
      old = ledger.humanSession(input.sessionId);
    if (old) {
      if (old.agentId !== agentId || old.browserRevision !== input.expectedRevision)
        throw new RuntimeServiceError("手动浏览身份已用于不同内容。", 409);
      return Promise.resolve(old);
    }
    this.freeFlight(agentId);
    const state = this.snapshot(agentId).state;
    if (!this.providers.host?.human) throw new RuntimeServiceError("当前可信宿主尚不支持空闲手动浏览。", 503);
    if (
      state.phase !== "idle" ||
      state.revision !== input.expectedRevision ||
      ledger.activeHumanSession(agentId) ||
      ledger.unresolvedCommands(agentId).length
    )
      throw new RuntimeServiceError("浏览器已占用或状态待核对，不能开始手动浏览。", 409);
    const request: BrowserHumanRequest = {
      id: input.sessionId,
      sessionId: input.sessionId,
      agentId,
      kind: "open",
      expectedRevision: input.expectedRevision,
      hostInstanceId: this.providers.host.instanceId,
      runtimeInstanceId: this.options.instanceId,
    };
    const session: BrowserHumanSession = {
      id: input.sessionId,
      agentId,
      browserRevision: state.revision,
      revision: 1,
      request,
      phase: "opening",
    };
    this.saveHuman(session);
    return this.runHuman(session, false);
  }
  closeHumanSession(
    agentId: string,
    input: {
      sessionId: string;
      requestId: string;
      expectedRevision: number;
      handoff?: boolean;
    } & BrowserHumanReturnInput,
  ): Promise<BrowserHumanSession> {
    this.writable();
    if (!validId(input.requestId) || !validId(input.sessionId) || !Number.isSafeInteger(input.expectedRevision))
      throw new RuntimeServiceError("手动浏览结束参数无效。", 400);
    const details = normalizeReturnDetails(input.details);
    if (
      (input.targetConversationId !== undefined && !validId(input.targetConversationId)) ||
      (input.previousTarget !== undefined && typeof input.previousTarget !== "boolean") ||
      (input.previousTarget && !input.targetConversationId) ||
      (!input.handoff && (input.targetConversationId !== undefined || input.previousTarget !== undefined || details))
    )
      throw new RuntimeServiceError("归还目标无效。", 400);
    const returnInputKey = (conversationId?: string) =>
      fingerprint([
        input.targetConversationId,
        input.previousTarget,
        conversationId ? details?.note : undefined,
        conversationId ? details?.position : undefined,
      ]);
    const ledger = this.options.store.browsers,
      old = ledger.humanRequest(input.requestId),
      session = ledger.humanSession(input.sessionId);
    if (old) {
      if (
        old.id !== input.sessionId ||
        old.agentId !== agentId ||
        old.request.kind !== "close" ||
        old.request.expectedRevision !== input.expectedRevision ||
        !!old.handoff !== !!input.handoff ||
        (old.returnInputKey !== undefined && old.returnInputKey !== returnInputKey(old.handoff?.conversationId))
      )
        throw new RuntimeServiceError("结束身份已用于不同内容。", 409);
      return Promise.resolve(session!);
    }
    this.freeFlight(agentId);
    if (
      !session ||
      session.agentId !== agentId ||
      session.phase !== "human" ||
      session.revision !== input.expectedRevision ||
      !this.currentHumanHost(session.request)
    )
      throw new RuntimeServiceError("手动浏览身份或宿主已变化，请核对原记录。", 409);
    const currentTarget = this.options.humanHandoffTarget?.(agentId);
    if (
      input.targetConversationId &&
      !input.previousTarget &&
      currentTarget?.conversationId !== input.targetConversationId
    )
      throw new RuntimeServiceError("归还目标已变化，请确认原目标或新目标。", 409);
    const handoff = input.handoff
      ? this.options.freezeHumanHandoff?.(agentId, input.previousTarget ? input.targetConversationId : undefined)
      : undefined;
    if (input.targetConversationId && handoff?.conversationId !== input.targetConversationId)
      throw new RuntimeServiceError("原归还目标已不可用。", 409);
    const next: BrowserHumanSession = {
      ...session,
      revision: session.revision + 1,
      phase: "closing",
      handoff: handoff ? { ...handoff, ...(handoff.conversationId && details ? { details } : {}) } : undefined,
      returnInputKey: returnInputKey(handoff?.conversationId),
      receipt: undefined,
      request: { ...session.request, id: input.requestId, kind: "close", expectedRevision: input.expectedRevision },
      error: undefined,
    };
    if (input.handoff && !next.handoff) throw new RuntimeServiceError("当前服务不支持交给 Agent。", 503);
    this.saveHuman(next);
    return this.runHuman(next, false);
  }
  inspectHumanSession(agentId: string, sessionId: string): Promise<BrowserHumanSession> {
    this.writable();
    const session = this.options.store.browsers.humanSession(sessionId);
    if (!session || session.agentId !== agentId) throw new RuntimeServiceError("手动浏览记录不存在。", 404);
    if (session.phase !== "unknown") return Promise.resolve(session);
    this.freeFlight(agentId);
    if (!this.currentHumanHost(session.request))
      throw new RuntimeServiceError("原手动浏览宿主不可用，不能替换或重放。", 409);
    return this.runHuman(session, true);
  }
  private currentHumanHost(request: BrowserHumanRequest): boolean {
    return (
      this.hostOnline &&
      this.providers.available &&
      this.providers.host?.instanceId === request.hostInstanceId &&
      request.runtimeInstanceId === this.options.instanceId &&
      !!this.providers.host.human
    );
  }
  private runHuman(session: BrowserHumanSession, inspect: boolean): Promise<BrowserHumanSession> {
    const flight = (async () => {
      let receipt: BrowserHumanReceipt | undefined;
      try {
        const result = await timeout(
          Promise.resolve().then(() =>
            this.currentHumanHost(session.request) && !this.sealed
              ? this.providers.host!.human!(structuredClone(session.request), inspect)
              : undefined,
          ),
          "手动浏览回执待核对。",
        );
        if (
          result &&
          this.currentHumanHost(session.request) &&
          !this.sealed &&
          ["applied", "not-applied", "unknown"].includes(result.state) &&
          Object.keys(result).every((key) => key === "state" || Object.hasOwn(session.request, key)) &&
          Object.keys(session.request).every(
            (key) => result[key as keyof BrowserHumanReceipt] === session.request[key as keyof BrowserHumanRequest],
          )
        )
          receipt = result;
      } catch {
        /* Only native IO is uncertain; persistence errors propagate. */
      }
      const current = this.options.store.browsers.humanSession(session.id)!;
      const phase =
        receipt?.state === "applied"
          ? session.request.kind === "open"
            ? "human"
            : "closed"
          : receipt?.state === "not-applied"
            ? session.request.kind === "open"
              ? "closed"
              : "human"
            : "unknown";
      const next: BrowserHumanSession = {
        ...current,
        revision: current.revision + 1,
        phase,
        receipt,
        error: phase === "unknown" ? "手动浏览结果未确认；保留原身份，不会重放。" : undefined,
      };
      this.saveHuman(next);
      if (next.phase === "closed" && next.handoff && receipt?.state === "applied") this.options.humanReady?.();
      return next;
    })();
    this.humanFlights.set(session.agentId, flight);
    void flight
      .finally(() => {
        if (this.humanFlights.get(session.agentId) === flight) this.humanFlights.delete(session.agentId);
      })
      .catch(() => undefined);
    return flight;
  }
  private saveHuman(session: BrowserHumanSession): void {
    this.options.write(() => this.options.store.browsers.saveHumanSession(session, session.revision - 1));
  }
  private closeHumanProof(hostInstanceId: string): void {
    for (const session of this.options.store.browsers.humanSessions())
      if (session.phase !== "closed" && session.request.hostInstanceId === hostInstanceId)
        this.saveHuman({
          ...session,
          revision: session.revision + 1,
          phase: "closed",
          error: undefined,
          stopProof: { hostInstanceId, runtimeInstanceId: this.options.instanceId },
        });
  }
  continuation(id: string): BrowserContinuation {
    const intent = this.options.store.browsers.continuation(id);
    if (!intent) throw new RuntimeServiceError("浏览器继续记录不存在。", 404);
    return intent;
  }
  isSuppressed(intent: BrowserContinuation): boolean {
    const source = this.options.store.execution(intent.owner.executionId);
    const target = this.options.store.execution(intent.executionId);
    return (
      intent.state === "suppressed-cancelled" ||
      (!!intent.group && !target && !!this.options.store.groups.member(intent.group.memberId)?.departedAt) ||
      this.options.store.browsers.cancelled(intent.owner.executionId) ||
      source?.status === "cancelled" ||
      (!!target && this.options.store.browsers.cancelled(target.id))
    );
  }
  get continuationCoordinatorOpen(): boolean {
    return !this.sealed;
  }
  get acceptsContinuations(): boolean {
    return !this.sealed && this.providers.available && this.hostOnline;
  }
  completeTakeover(
    agentId: string,
    takeoverId: string,
    input: { requestId: string; expectedRevision: number; details?: BrowserReturnDetails },
  ): Promise<BrowserSnapshot> {
    this.options.assertWritable();
    this.agent(agentId);
    if (
      this.sealed ||
      !validId(input.requestId) ||
      !validId(takeoverId) ||
      !Number.isSafeInteger(input.expectedRevision)
    )
      throw new RuntimeServiceError("浏览器完成参数无效或服务已封闭。", this.sealed ? 503 : 400);
    const details = normalizeReturnDetails(input.details);
    const returnInputKey = fingerprint([details?.note, details?.position]);
    const ledger = this.options.store.browsers;
    const alias = ledger.finishRequest(input.requestId);
    if (
      alias &&
      (alias.agentId !== agentId ||
        alias.takeoverId !== takeoverId ||
        alias.expectedRevision !== input.expectedRevision ||
        (alias.returnInputKey !== undefined && alias.returnInputKey !== returnInputKey))
    )
      throw new RuntimeServiceError("完成请求身份已用于不同内容。", 409);
    let intent = ledger.forTakeover(takeoverId);
    if (intent && intent.agentId !== agentId) throw new RuntimeServiceError("接管记录不属于该 Agent。", 409);
    const state = ledger.state(agentId);
    if (alias) {
      if (intent?.state === "await-host" && state?.takeoverId === takeoverId && stopped(state))
        return Promise.resolve(this.completeStopped(state, intent));
      return Promise.resolve({ ...this.snapshot(agentId), continuation: this.continuation(alias.intentId) });
    }
    if (intent && !(intent.state === "await-host" && state?.takeoverId === takeoverId && stopped(state))) {
      this.options.write(() =>
        ledger.aliasFinish({
          id: input.requestId,
          intentId: intent!.id,
          takeoverId,
          agentId,
          expectedRevision: input.expectedRevision,
          returnInputKey,
        }),
      );
      return Promise.resolve({ ...this.snapshot(agentId), continuation: intent });
    }
    if (
      !state ||
      state.revision !== input.expectedRevision ||
      state.takeoverId !== takeoverId ||
      !state.owner ||
      !(state.phase === "human" || (state.phase === "fenced" && stopped(state)))
    )
      throw new RuntimeServiceError("人工接管状态已变化，请核对后再完成。", 409);
    if (this.options.store.groups.workerConversation(state.owner.conversationId))
      throw new RuntimeServiceError("群 worker 尚无同设备浏览器继续协调。", 409);
    this.freeFlight(agentId);
    if (!intent) {
      const member = this.options.store.groups.conversation(state.owner.conversationId);
      let group: BrowserContinuation["group"];
      if (member) {
        const source = this.options.store.groups.deliveryForExecution(state.owner.executionId);
        if (!source || source.groupId !== member.groupId || source.memberId !== member.id || member.agentId !== agentId)
          throw new RuntimeServiceError("原群投递来源不匹配。", 409);
        const root = this.options.store.groups.browserRootDelivery(source);
        group = {
          groupId: member.groupId,
          memberId: member.id,
          deliveryId: randomUUID(),
          sourceDeliveryId: source.id,
          rootDeliveryId: root.id,
          triggerMessageId: source.triggerMessageId,
          cutoffSequence: this.options.store.groups.messages(member.groupId).at(-1)?.sequence ?? 0,
        };
      }
      intent = {
        id: randomUUID(),
        takeoverId,
        agentId,
        owner: state.owner,
        executionId: randomUUID(),
        createdAt: new Date().toISOString(),
        state: "await-host",
        ...(details ? { details } : {}),
        ...(group ? { group } : {}),
      };
    }
    const candidate = intent;
    if (stopped(state)) {
      return Promise.resolve(
        this.completeStopped(state, candidate, {
          id: input.requestId,
          intentId: candidate.id,
          takeoverId,
          agentId,
          expectedRevision: input.expectedRevision,
          returnInputKey,
        }),
      );
    }
    this.writable();
    if (state.hostInstanceId !== this.providers.host!.instanceId)
      throw new RuntimeServiceError("宿主实例已变化，缺少旧宿主停止证明。", 409);
    const request: BrowserControlRequest = {
      id: randomUUID(),
      kind: "finish",
      agentId,
      owner: state.owner,
      hostInstanceId: state.hostInstanceId!,
      runtimeInstanceId: state.runtimeInstanceId!,
      generation: state.generation,
    };
    const operation: BrowserOperation = { request, expectedRevision: state.revision, state: "pending" };
    this.options.write(() =>
      ledger.atomic(() => {
        ledger.createContinuation({ ...candidate, hostActionId: request.id });
        ledger.aliasFinish({
          id: input.requestId,
          intentId: candidate.id,
          takeoverId,
          agentId,
          expectedRevision: input.expectedRevision,
          returnInputKey,
        });
        ledger.save(
          {
            ...state,
            revision: state.revision + 1,
            phase: "fencing",
            actionId: request.id,
            continuationId: candidate.id,
          },
          state.revision,
          operation,
        );
      }),
    );
    return this.run(agentId, async () => this.finish(operation, await this.observe(request, false), false));
  }
  private completeStopped(
    state: BrowserState,
    intent: BrowserContinuation,
    alias?: BrowserFinishRequest,
  ): BrowserSnapshot {
    if (!stopped(state)) throw new RuntimeServiceError("缺少宿主停止证明。", 409);
    const ledger = this.options.store.browsers;
    const ready: BrowserContinuation = {
      ...intent,
      proof: { kind: "host-stopped", ...state.stopProof! },
      state: this.isSuppressed(intent) ? "suppressed-cancelled" : "pending",
      error: undefined,
    };
    this.options.write(() =>
      ledger.atomic(() => {
        if (!ledger.continuation(intent.id)) ledger.createContinuation(intent);
        if (alias) ledger.aliasFinish(alias);
        ledger.saveContinuation(ready);
        this.reviewLease(state, alias?.id ?? intent.id);
        ledger.save(
          {
            agentId: state.agentId,
            revision: state.revision + 1,
            phase: "idle",
            hostInstanceId: state.hostInstanceId,
            runtimeInstanceId: state.runtimeInstanceId,
            stopProof: state.stopProof,
            continuationId: intent.id,
            actionId: state.actionId,
          },
          state.revision,
        );
      }),
    );
    this.options.continuationReady?.();
    return { ...this.snapshot(state.agentId), continuation: this.continuation(intent.id) };
  }
  requestTakeover(agentId: string, owner: BrowserOwner, id: string, reason: string): BrowserTakeoverRequest {
    this.writable();
    const ledger = this.options.store.browsers;
    const state = ledger.state(agentId);
    if (
      !validId(id) ||
      !reason.trim() ||
      reason.length > 1000 ||
      !state?.owner ||
      state.owner.executionId !== owner.executionId ||
      state.owner.conversationId !== owner.conversationId ||
      state.owner.attempt !== owner.attempt ||
      state.owner.leaseId !== owner.leaseId ||
      state.hostInstanceId !== this.providers.host?.instanceId ||
      !this.options.activeOwner(agentId, owner) ||
      ledger.cancelled(owner.executionId, owner.attempt)
    )
      throw new RuntimeServiceError("接管请求必须来自当前浏览器执行。", 409);
    const old = ledger.takeoverRequest(owner.leaseId);
    if (old) {
      if (old.id !== id || old.reason !== reason)
        throw new BrowserTakeoverRequestConflict("原浏览器执行已登记接管请求，请使用原 requestId 核对。", 409);
      return old;
    }
    if (ledger.commandIntent(owner.executionId, owner.attempt, id))
      throw new BrowserTakeoverRequestConflict("原 requestId 已用于网页操作。", 409);
    this.freeFlight(agentId);
    if (state.phase !== "leased" || !state.generation)
      throw new RuntimeServiceError("当前浏览器占用不可申请接管。", 409);
    const request: BrowserTakeoverRequest = { id, agentId, owner: state.owner, reason, state: "pending" };
    this.persistTakeover(request);
    return request;
  }
  private persistTakeover(request: BrowserTakeoverRequest, mutate: () => void = () => {}) {
    const write = () =>
      this.options.store.browsers.atomic(() => {
        mutate();
        return this.options.store.saveBrowserTakeoverRequest(request);
      });
    if (this.options.publishTakeover) this.options.publishTakeover(write);
    else this.options.write(write);
  }
  takeOver(
    agentId: string,
    input: { id: string; expectedRevision: number; expectedLeaseId: string; cancelRequestId?: string },
  ): Promise<BrowserSnapshot> {
    this.writable();
    this.agent(agentId);
    if (input.cancelRequestId) return this.withdrawTakeover(agentId, input);
    const old = this.options.store.browsers.operation(input.id);
    if (old) {
      if (
        old.request.agentId !== agentId ||
        old.request.kind !== "takeover" ||
        old.expectedRevision !== input.expectedRevision ||
        old.request.owner.leaseId !== input.expectedLeaseId
      )
        throw new RuntimeServiceError("浏览器请求身份已存在但内容不同。", 409);
      return Promise.resolve({ ...this.snapshot(agentId), operation: old });
    }
    this.freeFlight(agentId);
    if (!validId(input.id) || !validId(input.expectedLeaseId) || !Number.isSafeInteger(input.expectedRevision))
      throw new RuntimeServiceError("浏览器接管参数无效。", 400);
    const state = this.options.store.browsers.state(agentId);
    if (
      !state ||
      state.revision !== input.expectedRevision ||
      !state.owner ||
      state.owner.leaseId !== input.expectedLeaseId ||
      !["leased", "fenced"].includes(state.phase) ||
      !state.generation ||
      stopped(state) ||
      state.runtimeInstanceId !== this.options.instanceId ||
      state.hostInstanceId !== this.providers.host!.instanceId
    )
      throw new RuntimeServiceError("浏览器占用已变化，请重新读取并核对。", 409);
    const previous = state.actionId ? this.options.store.browsers.operation(state.actionId) : undefined;
    if (state.phase === "fenced" && (!previous || ["pending", "unknown"].includes(previous.state)))
      throw new RuntimeServiceError("原浏览器控制结果尚未确认，请先核对原操作，不能更换身份重发。", 409);
    const request: BrowserControlRequest = {
      id: input.id,
      kind: "takeover",
      agentId,
      owner: state.owner,
      hostInstanceId: state.hostInstanceId,
      runtimeInstanceId: state.runtimeInstanceId!,
      generation: state.generation,
    };
    return this.begin(state, request, "fencing");
  }
  private async withdrawTakeover(
    agentId: string,
    input: { expectedRevision: number; expectedLeaseId: string; cancelRequestId?: string },
  ): Promise<BrowserSnapshot> {
    const ledger = this.options.store.browsers;
    const request = ledger.takeoverRequest(input.expectedLeaseId);
    const state = ledger.state(agentId);
    if (!request || request.id !== input.cancelRequestId || request.agentId !== agentId)
      throw new RuntimeServiceError("原接管请求不存在。", 404);
    if (request.state === "cancelled") return this.snapshot(agentId);
    if (
      !state ||
      state.owner?.leaseId !== input.expectedLeaseId ||
      state.revision !== input.expectedRevision ||
      (request.state === "pending" ? !!state.takeoverId : !state.takeoverId || state.phase !== "human") ||
      (!stopped(state) && state.hostInstanceId !== this.providers.host?.instanceId)
    )
      throw new RuntimeServiceError("接管请求或浏览器宿主已变化。", 409);
    this.freeFlight(agentId);
    const { executionId, attempt } = request.owner;
    this.persistTakeover({ ...request, state: "cancelled" }, () => ledger.cancel(executionId, attempt));
    await this.cancelExecution(executionId, attempt);
    return this.snapshot(agentId);
  }
  /** Explicit POST performs only inspect: neither control kind is ever resent here. */
  reconcile(agentId: string, id: string): Promise<BrowserSnapshot> {
    this.options.assertWritable();
    if (this.sealed) throw new RuntimeServiceError("服务已封闭。", 503);
    this.agent(agentId);
    this.freeFlight(agentId);
    const operation = this.operation(id),
      state = this.options.store.browsers.state(agentId);
    if (operation.request.agentId !== agentId || !state || state.actionId !== id)
      throw new RuntimeServiceError("控制记录不属于当前浏览器状态。", 409);
    if (operation.request.kind === "finish" && stopped(state))
      return Promise.resolve(this.completeStopped(state, this.continuation(state.continuationId!)));
    if (this.providers.host && operation.request.hostInstanceId !== this.providers.host.instanceId)
      throw new RuntimeServiceError("浏览器宿主实例已变化，不能以新实例确认旧操作。", 409);
    this.writable();
    return this.run(agentId, async () => {
      const receipt = await this.observe(operation.request, true);
      return this.finish(operation, receipt, true);
    });
  }
  /** Native completion never clears a takeover's origin or makes a human-owned page available. */
  executionEnded(executionId: string, attempt: number, preserveTakeover = true): Promise<void> {
    if (
      preserveTakeover &&
      !this.options.store.browsers.cancelled(executionId, attempt) &&
      this.options.store.browsers
        .pendingTakeoverRequests()
        .some(({ owner }) => owner.executionId === executionId && owner.attempt === attempt)
    )
      return Promise.resolve();
    return this.cancelExecution(executionId, attempt).catch(() => {
      const state = this.options.store.browsers
        .states()
        .find((value) => value.owner?.executionId === executionId && value.owner.attempt === attempt);
      if (state && state.phase !== "human" && !this.sealed) {
        try {
          this.save(
            {
              ...state,
              revision: state.revision + 1,
              phase: "fenced",
              error: "原生执行已结束，但网页自动操作收尾尚未确认，请核对。",
            },
            state.revision,
          );
        } catch {
          console.error("Browser cleanup persistence failed; runtime write boundary retains the fault.");
        }
      }
    });
  }
  cancelExecution(executionId: string, attempt: number): Promise<void> {
    const key = `${executionId}:${attempt}`,
      previous = this.settlements.get(key);
    if (previous) return previous;
    const pending = this.options.store.browsers
      .pendingTakeoverRequests()
      .find(({ owner }) => owner.executionId === executionId && owner.attempt === attempt);
    if (pending) this.persistTakeover({ ...pending, state: "cancelled" });
    const work = this.settleExecution(executionId, attempt).finally(() => {
      if (this.settlements.get(key) === work) this.settlements.delete(key);
    });
    this.settlements.set(key, work);
    return work;
  }
  private async settleExecution(executionId: string, attempt: number): Promise<void> {
    let state = this.options.store.browsers
      .states()
      .find((value) => value.owner?.executionId === executionId && value.owner.attempt === attempt);
    if (!state || this.sealed) return;
    const flight = this.flights.get(state.agentId);
    if (flight) await flight;
    if (this.sealed) return;
    state = this.options.store.browsers.state(state.agentId);
    if (
      !state?.owner ||
      state.owner.executionId !== executionId ||
      state.owner.attempt !== attempt ||
      state.phase === "human" ||
      stopped(state)
    )
      return;
    if (!this.providers.host || this.providers.host.instanceId !== state.hostInstanceId)
      throw new RuntimeServiceError("浏览器旧占用尚无收尾证明。", 503);
    let previous = state.actionId ? this.options.store.browsers.operation(state.actionId) : undefined;
    if (!state.generation || previous?.state === "pending" || previous?.state === "unknown") {
      if (previous) await this.reconcile(state.agentId, previous.request.id);
      state = this.options.store.browsers.state(state.agentId)!;
      const proof = state.actionId ? this.options.store.browsers.operation(state.actionId) : undefined;
      if (!state.generation || !proof || proof.state !== "applied")
        throw new RuntimeServiceError("浏览器占用结果未确认，不能视为已经封门。", 503);
      previous = proof;
    }
    const review = this.options.store.browsers.unresolvedCommands(state.agentId).length > 0;
    if (review && state.phase === "fenced" && previous?.request.kind === "park" && previous.state === "applied") return;
    if (!["leased", "fenced"].includes(state.phase)) return;
    const request: BrowserControlRequest = {
      id: randomUUID(),
      kind: review ? "park" : "release",
      agentId: state.agentId,
      owner: state.owner!,
      hostInstanceId: state.hostInstanceId!,
      runtimeInstanceId: state.runtimeInstanceId!,
      generation: state.generation,
    };
    const result = await this.begin(state, request, "fencing");
    if (result.operation?.state !== "applied") throw new RuntimeServiceError("浏览器自动操作停止尚未确认。", 503);
  }
  /** Reconcile only the original lease/provider. Unknown transitions never restore a leased phase. */
  commandTabTransition(request: BrowserCommandRequest, nextGeneration?: string): boolean {
    this.writable();
    const state = this.options.store.browsers.state(request.agentId);
    if (
      !browserCommandChangesTab(request.command) ||
      (nextGeneration !== undefined && !validId(nextGeneration)) ||
      !state ||
      !["leased", "fenced"].includes(state.phase) ||
      state.hostInstanceId !== request.hostInstanceId ||
      state.runtimeInstanceId !== request.runtimeInstanceId ||
      !this.providers.available ||
      this.providers.host?.instanceId !== request.hostInstanceId ||
      !state.owner ||
      ["leaseId", "executionId", "conversationId", "attempt"].some(
        (key) => state.owner![key as keyof BrowserOwner] !== request.owner[key as keyof BrowserOwner],
      ) ||
      !this.options.activeOwner(request.agentId, request.owner) ||
      this.options.store.browsers.cancelled(request.owner.executionId, request.owner.attempt)
    )
      return false;
    if (state.generation !== request.generation)
      return nextGeneration !== undefined && state.generation === nextGeneration;
    this.save(
      {
        ...state,
        revision: state.revision + 1,
        ...(nextGeneration
          ? { generation: nextGeneration }
          : { phase: "fenced" as const, error: "浏览器标签切换结果未确认，请人工核对。" }),
      },
      state.revision,
    );
    return true;
  }
  assertCommandScope(request: BrowserCommandRequest): void {
    this.writable();
    const state = this.options.store.browsers.state(request.agentId);
    if (
      !state ||
      state.phase !== "leased" ||
      state.generation !== request.generation ||
      state.hostInstanceId !== request.hostInstanceId ||
      state.runtimeInstanceId !== request.runtimeInstanceId ||
      !state.owner ||
      ["leaseId", "executionId", "conversationId", "attempt"].some(
        (key) => state.owner![key as keyof BrowserOwner] !== request.owner[key as keyof BrowserOwner],
      ) ||
      !this.options.activeOwner(request.agentId, request.owner) ||
      this.options.store.browsers.cancelled(request.owner.executionId, request.owner.attempt)
    )
      throw new RuntimeServiceError("浏览器操作不属于当前活动租约。", 409);
    if (this.options.store.browsers.unresolvedCommands(request.agentId).length)
      throw new RuntimeServiceError("网页操作仍待人工核对，自动操作保持关闭。", 409);
    if (this.options.store.browsers.takeoverRequest(request.owner.leaseId)?.state === "pending")
      throw new RuntimeServiceError("接管请求已登记，自动操作保持关闭。", 409);
  }
  review(agentId: string): BrowserReviewSummary {
    const values = this.options.store.browsers.unresolvedCommands(agentId),
      state = this.options.store.browsers.state(agentId);
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          agentId,
          state?.revision ?? 0,
          values
            .map((value) => [
              value.executionId,
              value.attempt,
              value.requestId,
              value.leaseId,
              value.generation,
              value.hash,
              value.state,
            ])
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        ]),
      )
      .digest("hex");
    const liveOwner =
      !!state?.owner && state.hostInstanceId === this.providers.host?.instanceId && this.hostOnline && !stopped(state);
    return {
      fingerprint,
      records: values.map(({ requestId, executionId, attempt, kind, state }) => ({
        requestId,
        executionId,
        attempt,
        kind,
        state,
      })),
      canAcknowledge: values.length > 0 && !liveOwner,
    };
  }
  confirmReview(agentId: string, input: { requestId: string; fingerprint: string }): BrowserReviewConfirmation {
    this.options.assertWritable();
    this.agent(agentId);
    if (!validId(input.requestId) || !/^[a-f0-9]{64}$/.test(input.fingerprint))
      throw new RuntimeServiceError("人工核对确认参数无效。", 400);
    const old = this.options.store.browsers.reviewConfirmation(input.requestId);
    if (old) {
      if (old.agentId !== agentId || old.fingerprint !== input.fingerprint)
        throw new RuntimeServiceError("确认身份已用于不同待核对集合。", 409);
      return old;
    }
    const confirmed = this.options.write(() =>
      this.options.store.browsers.atomic(() => {
        const review = this.review(agentId);
        if (!review.canAcknowledge || review.fingerprint !== input.fingerprint) return undefined;
        const records = this.options.store.browsers.unresolvedCommands(agentId),
          state = this.options.store.browsers.state(agentId);
        for (const value of records) {
          this.options.store.browsers.saveCommandIntent({ ...value, reviewResolved: true });
          if (
            state &&
            stopped(state) &&
            state.hostInstanceId === value.hostInstanceId &&
            state.runtimeInstanceId === value.runtimeInstanceId &&
            state.generation === value.generation
          )
            this.options.store.browsers.resolveLeaseReview(value, input.requestId);
        }
        const result: BrowserReviewConfirmation = {
          requestId: input.requestId,
          agentId,
          fingerprint: input.fingerprint,
          state: "applied",
        };
        this.options.store.browsers.saveReviewConfirmation(result);
        return result;
      }),
    );
    if (!confirmed) throw new RuntimeServiceError("待核对集合或网页状态已变化，请重新读取比较后再确认。", 409);
    return confirmed;
  }
  reviewReceipt(id: string): BrowserReviewConfirmation {
    const value = this.options.store.browsers.reviewConfirmation(id);
    if (!value) throw new RuntimeServiceError("人工核对确认记录不存在。", 404);
    return value;
  }
  private reviewLease(state: BrowserState, proofId: string): void {
    if (state.owner && state.generation && state.hostInstanceId && state.runtimeInstanceId)
      this.options.store.browsers.resolveLeaseReview(
        {
          agentId: state.agentId,
          leaseId: state.owner.leaseId,
          generation: state.generation,
          hostInstanceId: state.hostInstanceId,
          runtimeInstanceId: state.runtimeInstanceId,
        },
        proofId,
      );
  }
  seal(): void {
    this.sealed = true;
  }
  /** Trusted transport notification only; never registered as a public HTTP endpoint. */
  hostDisconnected(instanceId: string): void {
    if (instanceId !== this.providers.host?.instanceId) return;
    this.hostOnline = false;
    for (const session of this.options.store.browsers.humanSessions())
      if (session.phase !== "closed" && session.request.hostInstanceId === instanceId)
        this.saveHuman({
          ...session,
          revision: session.revision + 1,
          phase: "unknown",
          error: "手动浏览宿主已断开，请核对原状态。",
        });
    for (const state of this.options.store.browsers.states())
      if (state.hostInstanceId === instanceId && !stopped(state)) {
        const operation = state.actionId ? this.options.store.browsers.operation(state.actionId) : undefined;
        const unknown =
          operation?.state === "pending"
            ? { ...operation, state: "unknown" as const, error: "浏览器宿主已断开，原操作结果需要核对。" }
            : undefined;
        this.save(
          { ...state, revision: state.revision + 1, phase: "fenced", error: "浏览器宿主已断开，旧租约不会恢复。" },
          state.revision,
          unknown,
        );
      }
  }
  async close(): Promise<void> {
    this.seal();
    // A pending explicit detach owns its proof writes. Wait before reading final state or closing storage.
    const detach = this.providers.pendingDetach;
    if (detach) await Promise.allSettled([detach]);
    // A rejected detach is still rejected to its caller; this stop independently verifies the original host below.
    const results = await Promise.allSettled([...this.flights.values(), ...this.humanFlights.values()]);
    const errors = results
      .filter((value): value is PromiseRejectedResult => value.status === "rejected")
      .map((value) => value.reason);
    const host =
      this.hostOnline || this.providers.host?.canCloseDisconnected === true ? this.providers.host : undefined;
    const owned = this.options.store.browsers.states().filter((state) => state.hostInstanceId && !stopped(state));
    for (const session of this.options.store.browsers.humanSessions())
      if (session.phase !== "closed" && session.phase !== "unknown")
        this.saveHuman({
          ...session,
          revision: session.revision + 1,
          phase: "unknown",
          error: "手动浏览宿主停止尚待确认。",
        });
    for (const state of owned)
      if (state.phase !== "fenced")
        this.save(
          { ...state, revision: state.revision + 1, phase: "fenced", error: "浏览器已封闭，宿主停止尚待确认。" },
          state.revision,
        );
    if (owned.some((state) => !host || state.hostInstanceId !== host.instanceId))
      errors.push(new Error("旧浏览器宿主资源尚无停止证明，不能以缺失或不同宿主宣称已停止。"));
    if (
      this.options.store.browsers
        .humanSessions()
        .some((session) => session.phase !== "closed" && (!host || session.request.hostInstanceId !== host.instanceId))
    )
      errors.push(new Error("手动浏览宿主尚无停止证明。"));
    try {
      if (host) {
        const identity = host.instanceId;
        await timeout(
          Promise.resolve().then(() => host.close()),
          "浏览器宿主停止未能确认。",
        );
        if (host.instanceId !== identity) throw new Error("Browser host changed during close");
        this.closeHumanProof(identity);
        for (const state of this.options.store.browsers.states())
          if (state.hostInstanceId === identity && !stopped(state))
            this.save(
              {
                ...state,
                revision: state.revision + 1,
                stopProof: { hostInstanceId: identity, runtimeInstanceId: this.options.instanceId },
              },
              state.revision,
            );
      }
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) throw new AggregateError(errors, "浏览器停止失败，旧租约保持封闭。");
    this.unsubscribeHost?.();
    this.unsubscribeHost = undefined;
  }
  private begin(
    state: BrowserState,
    request: BrowserControlRequest,
    phase: BrowserState["phase"],
  ): Promise<BrowserSnapshot> {
    const operation: BrowserOperation = { request, expectedRevision: state.revision, state: "pending" };
    this.save(
      {
        ...state,
        revision: state.revision + 1,
        phase,
        owner: request.owner,
        hostInstanceId: request.hostInstanceId,
        runtimeInstanceId: request.runtimeInstanceId,
        actionId: request.id,
        ...(request.kind === "takeover" ? { takeoverId: request.id } : {}),
        error: undefined,
        stopProof: undefined,
      },
      state.revision,
      operation,
    );
    return this.run(state.agentId, async () => this.finish(operation, await this.observe(request, false), false));
  }
  private async observe(request: BrowserControlRequest, inspect: boolean): Promise<BrowserControlReceipt | undefined> {
    try {
      const host = this.providers.host!;
      if (!this.hostOnline || host.instanceId !== request.hostInstanceId) return undefined;
      const response = await timeout(
        Promise.resolve().then(() => {
          if (!this.hostOnline) return undefined;
          if (this.sealed) return inspect ? undefined : { ...request, state: "not-applied" as const };
          const wire = structuredClone(request);
          return inspect
            ? host.inspect(wire)
            : request.kind === "grant"
              ? host.grant(wire)
              : request.kind === "finish"
                ? host.finish(wire)
                : host.fence(wire);
        }),
        "浏览器控制回执暂未确认。",
      );
      if (!response) return undefined;
      if (!this.hostOnline || host.instanceId !== request.hostInstanceId || !validReceipt(request, response))
        return undefined;
      return response;
    } catch {
      return undefined;
    } // Only host IO is uncertain; SQLite failures are never swallowed here.
  }
  private finish(
    operation: BrowserOperation,
    receipt: BrowserControlReceipt | undefined,
    inspect: boolean,
  ): BrowserSnapshot {
    if (!this.hostOnline || this.providers.host?.instanceId !== operation.request.hostInstanceId) receipt = undefined;
    const state = this.options.store.browsers.state(operation.request.agentId)!;
    if (
      operation.request.kind === "grant" &&
      receipt?.state === "applied" &&
      state.generation === receipt.generation &&
      !inspect
    )
      receipt = undefined;
    if (state.actionId !== operation.request.id) throw new Error("Browser control state changed during operation");
    if (operation.request.kind === "finish") {
      const ledger = this.options.store.browsers;
      const intent = this.continuation(state.continuationId!);
      const applied = receipt?.state === "applied" && !this.sealed;
      const nextIntent: BrowserContinuation = {
        ...intent,
        state: applied ? (this.isSuppressed(intent) ? "suppressed-cancelled" : "pending") : "await-host",
        ...(applied ? { proof: { kind: "host-finish", actionId: operation.request.id } } : {}),
        error: applied ? undefined : "人工完成结果尚待核对，不会重复提交。",
      };
      const finished: BrowserOperation = {
        ...operation,
        state: receipt?.state ?? "unknown",
        ...(receipt ? { receipt } : {}),
      };
      this.options.write(() =>
        ledger.atomic(() => {
          ledger.saveContinuation(nextIntent);
          if (applied) this.reviewLease(state, operation.request.id);
          ledger.save(
            applied
              ? {
                  agentId: state.agentId,
                  revision: state.revision + 1,
                  phase: "idle",
                  hostInstanceId: state.hostInstanceId,
                  runtimeInstanceId: state.runtimeInstanceId,
                  actionId: operation.request.id,
                  continuationId: intent.id,
                }
              : { ...state, revision: state.revision + 1, phase: "fenced", error: nextIntent.error },
            state.revision,
            finished,
          );
        }),
      );
      if (applied) this.options.continuationReady?.();
      return this.snapshot(state.agentId);
    }
    const applied = receipt?.state === "applied",
      rejected = receipt?.state === "not-applied";
    let phase: BrowserState["phase"] = "fenced";
    if (applied && operation.request.kind === "takeover" && !this.sealed) phase = "human";
    if ((applied && operation.request.kind === "release") || (rejected && operation.request.kind === "grant"))
      phase = "idle";
    if (
      applied &&
      operation.request.kind === "grant" &&
      !inspect &&
      !this.sealed &&
      operation.request.runtimeInstanceId === this.options.instanceId &&
      this.options.activeOwner(operation.request.agentId, operation.request.owner)
    )
      phase = "leased";
    const finished: BrowserOperation = {
      ...operation,
      state: receipt?.state ?? "unknown",
      ...(receipt ? { receipt } : {}),
      error:
        phase === "fenced"
          ? operation.request.kind === "park" && applied
            ? "自动网页操作已暂停，请人工接管核对未知结果。"
            : "浏览器控制结果或旧租约需要核对；不会自动重放。"
          : undefined,
    };
    const next: BrowserState =
      phase === "idle"
        ? {
            agentId: state.agentId,
            revision: state.revision + 1,
            phase,
            actionId: operation.request.id,
            hostInstanceId: state.hostInstanceId,
            runtimeInstanceId: state.runtimeInstanceId,
          }
        : {
            ...state,
            revision: state.revision + 1,
            phase,
            generation: receipt?.generation ?? state.generation,
            ...(rejected && operation.request.kind === "takeover" ? { takeoverId: undefined } : {}),
            error: finished.error,
          };
    // An inspect is a proof, never a new dispatch; repeated identical proofs need no mutation.
    if (inspect && JSON.stringify(operation) === JSON.stringify(finished) && state.phase === phase)
      return this.snapshot(state.agentId);
    const pending = state.owner && this.options.store.browsers.takeoverRequest(state.owner.leaseId);
    if (phase === "human" && pending?.state === "pending")
      this.persistTakeover({ ...pending, state: "accepted" }, () =>
        this.options.store.browsers.save(next, state.revision, finished),
      );
    else this.save(next, state.revision, finished);
    return this.snapshot(state.agentId);
  }
  private run(agentId: string, work: () => Promise<BrowserSnapshot>): Promise<BrowserSnapshot> {
    const flight = Promise.resolve().then(work);
    this.flights.set(agentId, flight);
    void flight
      .finally(() => {
        if (this.flights.get(agentId) === flight) this.flights.delete(agentId);
      })
      .catch(() => undefined);
    return flight;
  }
  private save(state: BrowserState, revision: number, operation?: BrowserOperation): void {
    this.options.write(() => this.options.store.browsers.save(state, revision, operation));
  }
  private freeFlight(agentId: string): void {
    if (this.flights.has(agentId) || this.humanFlights.has(agentId))
      throw new RuntimeServiceError("浏览器控制仍在收尾，请读取原记录。", 409);
  }
  private agent(agentId: string): void {
    if (!this.options.store.agents().some((agent) => agent.id === agentId))
      throw new RuntimeServiceError("Agent 不存在。", 404);
  }
  private writable(): void {
    this.options.assertWritable();
    if (this.sealed || !this.hostOnline || !this.providers.available)
      throw new RuntimeServiceError("同设备桌面浏览器宿主不可用。", 503);
  }
}
function validReceipt(request: BrowserControlRequest, receipt: BrowserControlReceipt): boolean {
  if (!receipt || typeof receipt !== "object" || !["applied", "not-applied", "unknown"].includes(receipt.state))
    return false;
  if (
    Object.keys(receipt).some(
      (key) =>
        !["id", "kind", "agentId", "owner", "hostInstanceId", "runtimeInstanceId", "generation", "state"].includes(key),
    )
  )
    return false;
  if (
    !receipt.owner ||
    Object.keys(receipt.owner).some((key) => !["leaseId", "executionId", "conversationId", "attempt"].includes(key))
  )
    return false;
  for (const key of ["id", "kind", "agentId", "hostInstanceId", "runtimeInstanceId"] as const)
    if (receipt[key] !== request[key]) return false;
  if (
    !receipt.owner ||
    Object.keys(request.owner).some(
      (key) => receipt.owner[key as keyof BrowserOwner] !== request.owner[key as keyof BrowserOwner],
    )
  )
    return false;
  if (request.generation !== undefined && receipt.generation !== request.generation) return false;
  return receipt.generation === undefined
    ? !(request.kind === "grant" && receipt.state === "applied")
    : validId(receipt.generation);
}
async function timeout<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new RuntimeServiceError(message, 503)), 5000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function stopped(state: BrowserState): boolean {
  return !!state.stopProof && state.stopProof.hostInstanceId === state.hostInstanceId;
}

function normalizeReturnDetails(value: BrowserReturnDetails | undefined): BrowserReturnDetails | undefined {
  if (value === undefined) return;
  if (!isBrowserReturnDetails(value)) throw new RuntimeServiceError("归还位置或备注无效。", 400);
  const note = value.note?.trim();
  if (note || value.position)
    return { ...(note ? { note } : {}), ...(value.position ? { position: value.position } : {}) };
}
const fingerprint = (value: readonly unknown[]) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
