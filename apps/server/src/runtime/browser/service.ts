import { randomUUID } from "node:crypto";
import type {
  BrowserControlReceipt,
  BrowserControlRequest,
  BrowserHostPort,
  BrowserOperation,
  BrowserOwner,
  BrowserSnapshot,
  BrowserState,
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
}
const validId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
/** IDs correlate proofs; none are bearer capabilities. Host authorization is trusted injection only. */
export class BrowserService {
  private sealed = false;
  private hostOnline = true;
  private readonly flights = new Map<string, Promise<BrowserSnapshot>>();
  constructor(private readonly options: Options) {
    if (options.host && !validId(options.host.instanceId)) throw new Error("Invalid trusted browser host identity");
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
  }
  list(): BrowserSnapshot[] {
    return this.options.store.agents().map((agent) => this.snapshot(agent.id));
  }
  snapshot(agentId: string): BrowserSnapshot {
    this.agent(agentId);
    const state = this.options.store.browsers.state(agentId) ?? { agentId, revision: 0, phase: "idle" as const };
    const operation = state.actionId ? this.options.store.browsers.operation(state.actionId) : undefined;
    const unavailable =
      !!state.hostInstanceId &&
      !stopped(state) &&
      (!this.hostOnline || state.hostInstanceId !== this.options.host?.instanceId);
    return {
      available: !!this.options.host && this.hostOnline && !this.sealed,
      state: unavailable
        ? { ...state, phase: "fenced", error: "浏览器宿主不可用或实例已变化，旧租约不会恢复。" }
        : state,
      ...(operation ? { operation } : {}),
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
    if (
      !validId(owner.leaseId) ||
      !validId(owner.executionId) ||
      !validId(owner.conversationId) ||
      !Number.isInteger(owner.attempt) ||
      owner.attempt < 1 ||
      !this.options.activeOwner(agentId, owner)
    )
      throw new RuntimeServiceError("浏览器占用必须来自当前实际执行的 Agent 回合。", 409);
    if (this.options.store.groups.workerConversation(owner.conversationId))
      throw new RuntimeServiceError("群 worker 尚无同设备桌面浏览器宿主。", 409);
    const state = this.snapshot(agentId).state;
    const freshAfterStop = stopped(state) && !state.takeoverId && state.owner?.leaseId !== owner.leaseId;
    if (state.takeoverId || (state.phase !== "idle" && !freshAfterStop))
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
      hostInstanceId: this.options.host!.instanceId,
      runtimeInstanceId: this.options.instanceId,
    };
    return this.begin(state, request, "claiming");
  }
  takeOver(
    agentId: string,
    input: { id: string; expectedRevision: number; expectedLeaseId: string },
  ): Promise<BrowserSnapshot> {
    this.writable();
    this.agent(agentId);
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
      state.hostInstanceId !== this.options.host!.instanceId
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
  /** Explicit POST performs only inspect: neither control kind is ever resent here. */
  reconcile(agentId: string, id: string): Promise<BrowserSnapshot> {
    this.writable();
    this.agent(agentId);
    this.freeFlight(agentId);
    const operation = this.operation(id),
      state = this.options.store.browsers.state(agentId);
    if (operation.request.agentId !== agentId || !state || state.actionId !== id)
      throw new RuntimeServiceError("控制记录不属于当前浏览器状态。", 409);
    if (operation.request.hostInstanceId !== this.options.host!.instanceId)
      throw new RuntimeServiceError("浏览器宿主实例已变化，不能以新实例确认旧操作。", 409);
    return this.run(agentId, async () => {
      const receipt = await this.observe(operation.request, true);
      return this.finish(operation, receipt, true);
    });
  }
  /** Native completion never clears a takeover's origin or makes a human-owned page available. */
  async executionEnded(executionId: string, attempt: number): Promise<void> {
    const state = this.options.store.browsers
      .states()
      .find((value) => value.owner?.executionId === executionId && value.owner.attempt === attempt);
    if (!state || state.phase !== "leased" || this.sealed) return;
    if (this.flights.has(state.agentId)) return;
    if (!this.options.host || this.options.host.instanceId !== state.hostInstanceId) {
      this.save(
        { ...state, revision: state.revision + 1, phase: "fenced", error: "执行已结束，但浏览器宿主状态尚未确认。" },
        state.revision,
      );
      return;
    }
    const request: BrowserControlRequest = {
      id: randomUUID(),
      kind: "release",
      agentId: state.agentId,
      owner: state.owner!,
      hostInstanceId: state.hostInstanceId!,
      runtimeInstanceId: state.runtimeInstanceId!,
      generation: state.generation,
    };
    await this.begin(state, request, "fencing");
  }
  seal(): void {
    this.sealed = true;
  }
  /** Trusted transport notification only; never registered as a public HTTP endpoint. */
  hostDisconnected(instanceId: string): void {
    if (instanceId !== this.options.host?.instanceId) return;
    this.hostOnline = false;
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
    const results = await Promise.allSettled([...this.flights.values()]);
    const errors = results
      .filter((value): value is PromiseRejectedResult => value.status === "rejected")
      .map((value) => value.reason);
    const host = this.hostOnline ? this.options.host : undefined;
    const owned = this.options.store.browsers.states().filter((state) => state.hostInstanceId && !stopped(state));
    for (const state of owned)
      if (state.phase !== "fenced")
        this.save(
          { ...state, revision: state.revision + 1, phase: "fenced", error: "浏览器已封闭，宿主停止尚待确认。" },
          state.revision,
        );
    if (owned.some((state) => !host || state.hostInstanceId !== host.instanceId))
      errors.push(new Error("旧浏览器宿主资源尚无停止证明，不能以缺失或不同宿主宣称已停止。"));
    try {
      if (host) {
        const identity = host.instanceId;
        await timeout(
          Promise.resolve().then(() => host.close()),
          "浏览器宿主停止未能确认。",
        );
        if (host.instanceId !== identity) throw new Error("Browser host changed during close");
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
      const host = this.options.host!;
      if (!this.hostOnline || host.instanceId !== request.hostInstanceId) return undefined;
      const response = await timeout(
        Promise.resolve().then(() => {
          if (!this.hostOnline) return undefined;
          if (this.sealed) return inspect ? undefined : { ...request, state: "not-applied" as const };
          const wire = structuredClone(request);
          return inspect ? host.inspect(wire) : request.kind === "grant" ? host.grant(wire) : host.fence(wire);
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
    if (!this.hostOnline || this.options.host?.instanceId !== operation.request.hostInstanceId) receipt = undefined;
    const state = this.options.store.browsers.state(operation.request.agentId)!;
    if (
      operation.request.kind === "grant" &&
      receipt?.state === "applied" &&
      state.generation === receipt.generation &&
      !inspect
    )
      receipt = undefined;
    if (state.actionId !== operation.request.id) throw new Error("Browser control state changed during operation");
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
      error: phase === "fenced" ? "浏览器控制结果或旧租约需要核对；不会自动重放。" : undefined,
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
            error: finished.error,
          };
    // An inspect is a proof, never a new dispatch; repeated identical proofs need no mutation.
    if (inspect && JSON.stringify(operation) === JSON.stringify(finished) && state.phase === phase)
      return this.snapshot(state.agentId);
    this.save(next, state.revision, finished);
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
    if (this.flights.has(agentId)) throw new RuntimeServiceError("浏览器控制仍在收尾，请读取原记录。", 409);
  }
  private agent(agentId: string): void {
    if (!this.options.store.agents().some((agent) => agent.id === agentId))
      throw new RuntimeServiceError("Agent 不存在。", 404);
  }
  private writable(): void {
    this.options.assertWritable();
    if (this.sealed || !this.hostOnline || !this.options.host)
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
