import { createHash } from "node:crypto";
import {
  browserCommandMutates,
  browserCommandChangesTab,
  browserCommandReceiptMatches,
  isBrowserCommandReceipt,
  type BrowserCommand,
  type BrowserCommandHostPort,
  type BrowserCommandIntent,
  type BrowserCommandRequest,
  type BrowserCommandReceipt,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { BrowserService } from "./service.js";
import type { BrowserMcpResult } from "./mcp-http.js";
import { RuntimeServiceError } from "../service-errors.js";
export interface BrowserToolScope {
  agentId: string;
  executionId: string;
  conversationId: string;
  attempt: number;
  leaseId: string;
  generation?: string;
  providerGeneration?: string;
  snapshotGeneration?: string;
  tabEpoch?: number;
}
interface Work {
  scope: BrowserToolScope;
  id: string;
  hash: string;
  command: BrowserCommand;
  bytes: number;
  request?: BrowserCommandRequest;
  promise?: Promise<BrowserMcpResult>;
  sent: boolean;
  cancelled: boolean;
  preflight?: BrowserMcpResult;
  queuedGeneration?: string;
  queuedTabEpoch: number;
  tabReceiptAccepted?: boolean;
  abort?: () => void;
}
const text = (value: unknown, isError = false): BrowserMcpResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});
const validId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
/** Per-Agent FIFO and write-before-send metadata. No stored intent is ever automatically redispatched. */
export class BrowserToolCommands {
  private works = new Map<string, Work>();
  private rpc = new Map<string, Work>();
  private tails = new Map<string, Promise<unknown>>();
  private bytes = 0;
  private sealed = false;
  private inspections = new Set<() => void>();
  private inspectionFlights = new Set<Promise<BrowserMcpResult>>();
  constructor(
    private readonly options: {
      store: RuntimeStorage;
      browsers: BrowserService;
      host: BrowserCommandHostPort | (() => BrowserCommandHostPort | undefined);
      check(scope: BrowserToolScope): void;
      write<T>(operation: () => T): T;
    },
  ) {}
  private host(request: BrowserCommandRequest): BrowserCommandHostPort {
    const host = typeof this.options.host === "function" ? this.options.host() : this.options.host;
    if (!host || host.instanceId !== request.hostInstanceId)
      throw new RuntimeServiceError("原浏览器命令宿主已失效，不能分派给新提供者。", 409);
    return host;
  }
  private key(scope: BrowserToolScope, id: string): string {
    return JSON.stringify([scope.agentId, scope.executionId, scope.attempt, id]);
  }
  private rpcKey(scope: BrowserToolScope, id: string | number): string {
    return JSON.stringify([scope.executionId, scope.attempt, id]);
  }
  private hash(command: BrowserCommand): string {
    return createHash("sha256")
      .update(
        JSON.stringify(
          Object.keys(command)
            .sort()
            .map((key) => [key, (command as unknown as Record<string, unknown>)[key]]),
        ),
      )
      .digest("hex");
  }
  status(scope: BrowserToolScope): BrowserMcpResult {
    this.options.check(scope);
    const snapshot = this.options.browsers.snapshot(scope.agentId);
    return text({
      available: snapshot.available,
      phase: snapshot.state.phase,
      needsHumanReview: !!snapshot.review?.records.length,
      needsSnapshot: !scope.generation || scope.snapshotGeneration !== scope.generation,
      ...(snapshot.state.error ? { message: snapshot.state.error } : {}),
    });
  }
  command(
    scope: BrowserToolScope,
    id: string,
    command: BrowserCommand,
    rpcId: string | number,
  ): Promise<BrowserMcpResult> {
    this.options.check(scope);
    if (!validId(id)) return Promise.resolve(text({ state: "not-sent", message: "requestId 无效。" }, true));
    const key = this.key(scope, id),
      hash = this.hash(command),
      prior = this.works.get(key),
      saved = this.options.store.browsers.commandIntent(scope.executionId, scope.attempt, id);
    if ((prior && prior.hash !== hash) || (saved && saved.hash !== hash))
      return Promise.resolve(
        text({ requestId: id, state: "not-sent", message: "原 requestId 已用于不同网页操作，不能替换内容。" }, true),
      );
    if (prior || saved)
      return (
        prior?.promise ??
        (prior?.preflight ? Promise.resolve(structuredClone(prior.preflight)) : this.receipt(scope, id))
      );
    const bytes = Buffer.byteLength(JSON.stringify(command));
    if (this.works.size >= 10000 || this.bytes + bytes > 32 * 1024 * 1024)
      return Promise.resolve(text({ requestId: id, state: "not-sent", message: "浏览器操作队列达到上限。" }, true));
    const rpcKey = this.rpcKey(scope, rpcId);
    if (this.rpc.has(rpcKey))
      return Promise.resolve(text({ requestId: id, state: "not-sent", message: "该 MCP 请求仍在处理中。" }, true));
    const work: Work = {
      scope,
      id,
      hash,
      command: structuredClone(command),
      bytes,
      sent: false,
      cancelled: false,
      queuedGeneration: scope.generation,
      queuedTabEpoch: scope.tabEpoch ?? 0,
    };
    this.works.set(key, work);
    this.bytes += bytes;
    this.rpc.set(rpcKey, work);
    const previous = this.tails.get(scope.agentId) ?? Promise.resolve();
    const pending = previous
      .catch(() => undefined)
      .then(() => this.perform(work))
      .then((result) => {
        if (!work.request) work.preflight = result;
        return result;
      })
      .finally(() => {
        work.promise = undefined;
        if (this.tails.get(scope.agentId) === pending) this.tails.delete(scope.agentId);
        // Keep a short-lived RPC correlation until the HTTP response has finished/closed.
      });
    work.promise = pending;
    this.tails.set(scope.agentId, pending);
    return pending;
  }
  finished(scope: BrowserToolScope, rpcId: string | number): void {
    this.rpc.delete(this.rpcKey(scope, rpcId));
  }
  lost(scope: BrowserToolScope, rpcId: string | number): void {
    const work = this.rpc.get(this.rpcKey(scope, rpcId));
    if (!work) return;
    work.cancelled = true;
    try {
      if (work.sent && browserCommandMutates(work.command)) this.mark(work, "unknown", true);
    } catch {
      console.error("Browser command disconnect persistence failed; runtime remains faulted.");
    } finally {
      work.abort?.();
    }
  }
  revoke(executionId: string): void {
    const errors: unknown[] = [];
    for (const work of this.works.values())
      if (work.scope.executionId === executionId) {
        work.cancelled = true;
        try {
          if (
            work.sent &&
            browserCommandMutates(work.command) &&
            (work.promise || [...this.rpc.values()].includes(work))
          )
            this.mark(work, "unknown", true);
        } catch (error) {
          errors.push(error);
        } finally {
          work.abort?.();
        }
      }
    if (errors.length) throw new AggregateError(errors, "浏览器取消记录尚未确认。");
  }
  seal(): void {
    this.sealed = true;
    for (const abort of this.inspections) abort();
    for (const id of new Set([...this.works.values()].map((work) => work.scope.executionId))) {
      try {
        this.revoke(id);
      } catch {
        console.error("Browser command shutdown persistence failed; runtime remains faulted.");
      }
    }
  }
  async drain(): Promise<void> {
    await Promise.allSettled([...this.tails.values(), ...this.inspectionFlights]);
  }
  release(executionId: string, attempt: number): void {
    for (const work of this.rpc.values())
      if (work.scope.executionId === executionId && work.scope.attempt === attempt) {
        work.cancelled = true;
        if (work.sent && browserCommandMutates(work.command)) this.mark(work, "unknown", true);
      }
    for (const [key, work] of this.works)
      if (work.scope.executionId === executionId && work.scope.attempt === attempt) {
        work.cancelled = true;
        this.bytes -= work.bytes;
        this.works.delete(key);
      }
    for (const [key, work] of this.rpc)
      if (work.scope.executionId === executionId && work.scope.attempt === attempt) this.rpc.delete(key);
  }
  private async perform(work: Work): Promise<BrowserMcpResult> {
    const { scope, id, command } = work;
    try {
      this.options.check(scope);
      if (work.cancelled) throw new RuntimeServiceError("该网页请求已取消，尚未发送。", 409);
      if (
        work.queuedTabEpoch !== (scope.tabEpoch ?? 0) ||
        (work.queuedGeneration && work.queuedGeneration !== scope.generation)
      )
        throw new RuntimeServiceError("排队期间浏览器标签已变化，请重新读取页面。", 409);
      if (this.options.store.browsers.unresolvedCommands(scope.agentId).length)
        throw new RuntimeServiceError("该 Agent 的网页操作仍待人工核对，请勿更换 requestId 重放。", 409);
      if (!scope.generation) {
        if (command.kind !== "snapshot")
          return text(
            {
              requestId: id,
              state: "not-sent",
              needsSnapshot: true,
              message: "先调用 snapshot 读取当前网页，再决定下一步。",
            },
            true,
          );
        const snapshot = await this.options.browsers.claim(scope.agentId, {
          leaseId: scope.leaseId,
          executionId: scope.executionId,
          conversationId: scope.conversationId,
          attempt: scope.attempt,
        });
        if (
          snapshot.state.phase !== "leased" ||
          !snapshot.state.generation ||
          snapshot.state.owner?.leaseId !== scope.leaseId
        )
          return text({ requestId: id, state: "unknown", message: "浏览器占用尚未确认，请核对状态。" }, true);
        scope.generation = snapshot.state.generation;
      }
      this.options.check(scope);
      if (work.cancelled) throw new RuntimeServiceError("该网页请求已取消，尚未发送。", 409);
      if (scope.snapshotGeneration !== scope.generation && !["snapshot", "tabs_list"].includes(command.kind))
        return text(
          {
            requestId: id,
            state: "not-sent",
            needsSnapshot: true,
            message: "新租约先读取 snapshot，不能沿用旧网页引用。",
          },
          true,
        );
      const snapshot = this.options.browsers.snapshot(scope.agentId);
      const request: BrowserCommandRequest = {
        id,
        agentId: scope.agentId,
        owner: {
          leaseId: scope.leaseId,
          executionId: scope.executionId,
          conversationId: scope.conversationId,
          attempt: scope.attempt,
        },
        generation: scope.generation,
        hostInstanceId: snapshot.state.hostInstanceId!,
        runtimeInstanceId: snapshot.state.runtimeInstanceId!,
        command,
      };
      this.options.browsers.assertCommandScope(request);
      work.request = structuredClone(request);
      const intent: BrowserCommandIntent = {
        requestId: id,
        agentId: scope.agentId,
        executionId: scope.executionId,
        conversationId: scope.conversationId,
        attempt: scope.attempt,
        leaseId: scope.leaseId,
        generation: scope.generation,
        hostInstanceId: request.hostInstanceId,
        runtimeInstanceId: request.runtimeInstanceId,
        kind: command.kind,
        hash: work.hash,
        state: "pending",
        reviewRequired: false,
        reviewResolved: false,
        createdAt: new Date().toISOString(),
      };
      this.options.write(() => this.options.store.browsers.saveCommandIntent(intent));
      // All authorization is checked again immediately before the actual IPC send.
      this.options.check(scope);
      if (work.cancelled) throw new RuntimeServiceError("网页请求已取消。", 409);
      this.options.browsers.assertCommandScope(request);
      const host = this.host(request);
      this.mark(work, "sent");
      this.options.check(scope);
      if (work.cancelled) throw new RuntimeServiceError("网页请求已取消。", 409);
      this.options.browsers.assertCommandScope(request);
      let receipt: BrowserCommandReceipt;
      const interrupted = new Promise<never>((_resolve, reject) => {
        work.abort = () => reject(Error("Browser wait cancelled; inspect only"));
      });
      work.sent = true;
      try {
        receipt = await Promise.race([host.runCommand(request), interrupted]);
      } finally {
        work.abort = undefined;
      }
      if (!isBrowserCommandReceipt(receipt) || !browserCommandReceiptMatches(request, receipt))
        throw Error("Unconfirmed browser result");
      this.acceptTabReceipt(work, receipt);
      this.mark(
        work,
        receipt.state === "pending" ? "unknown" : receipt.state,
        work.cancelled && browserCommandMutates(command),
      );
      if (receipt.state === "applied" && command.kind === "snapshot" && !work.cancelled)
        scope.snapshotGeneration = scope.generation;
      return this.result(scope, id, receipt);
    } catch (error) {
      if (work.request) {
        this.mark(work, work.sent ? "unknown" : "not-sent", work.sent && browserCommandMutates(command));
        if (work.sent && browserCommandChangesTab(command)) this.options.browsers.commandTabTransition(work.request);
      }
      const validation = error instanceof RuntimeServiceError && !work.sent;
      return text(
        {
          requestId: id,
          state: work.sent ? "unknown" : "not-sent",
          ...(work.sent && browserCommandMutates(command) ? { needsHumanReview: true } : {}),
          message: validation
            ? error.message
            : work.sent
              ? "网页操作结果未确认，请查询原 requestId，不要更换身份重放。"
              : "网页操作尚未发送，请核对当前状态。",
        },
        true,
      );
    }
  }
  private acceptTabReceipt(work: Work, receipt: BrowserCommandReceipt): void {
    if (!work.request || !browserCommandChangesTab(work.command) || work.tabReceiptAccepted) return;
    if (receipt.state === "applied" && receipt.nextGeneration && !work.cancelled) {
      if (this.options.browsers.commandTabTransition(work.request, receipt.nextGeneration)) {
        work.tabReceiptAccepted = true;
        work.scope.tabEpoch = (work.scope.tabEpoch ?? 0) + 1;
        work.scope.generation = receipt.nextGeneration;
        work.scope.snapshotGeneration = undefined;
      }
    } else if (receipt.state === "unknown" || receipt.state === "pending" || work.cancelled) {
      this.options.browsers.commandTabTransition(work.request);
    }
  }
  private mark(work: Work, state: BrowserCommandIntent["state"], review = false): void {
    const value = this.options.store.browsers.commandIntent(work.scope.executionId, work.scope.attempt, work.id);
    if (value)
      this.options.write(() =>
        this.options.store.browsers.saveCommandIntent({
          ...value,
          state,
          reviewRequired:
            value.reviewRequired || review || (state === "unknown" && browserCommandMutates(work.command)),
        }),
      );
  }
  receipt(scope: BrowserToolScope, id: string): Promise<BrowserMcpResult> {
    const work = this.inspectReceipt(scope, id);
    this.inspectionFlights.add(work);
    void work.then(
      () => this.inspectionFlights.delete(work),
      () => this.inspectionFlights.delete(work),
    );
    return work;
  }
  private async inspectReceipt(scope: BrowserToolScope, id: string): Promise<BrowserMcpResult> {
    this.options.check(scope);
    if (this.sealed) return text({ requestId: id, state: "unknown", message: "浏览器服务正在关闭。" }, true);
    const value = this.options.store.browsers.commandIntent(scope.executionId, scope.attempt, id),
      work = this.works.get(this.key(scope, id));
    if (!value) return text({ requestId: id, state: work?.promise ? "pending" : "unknown", recorded: !!work });
    if (!work?.request || !work.sent)
      return text({
        requestId: id,
        state: value.state === "sent" ? "unknown" : value.state,
        recorded: true,
        resultAvailable: false,
        needsHumanReview: value.reviewRequired && !value.reviewResolved,
      });
    let abort!: () => void;
    const interrupted = new Promise<undefined>((resolve) => {
      abort = () => resolve(undefined);
    });
    this.inspections.add(abort);
    try {
      const receipt = await Promise.race([this.host(work.request).inspectCommand(work.request), interrupted]);
      if (this.sealed || !receipt) return text({ requestId: id, state: "unknown", resultAvailable: false });
      this.options.check(scope);
      if (!isBrowserCommandReceipt(receipt) || !browserCommandReceiptMatches(work.request, receipt))
        throw Error("Invalid receipt");
      this.acceptTabReceipt(work, receipt);
      if (receipt.state !== "pending") this.mark(work, receipt.state);
      if (receipt.state === "applied" && work.command.kind === "snapshot" && !work.cancelled)
        scope.snapshotGeneration = work.request.generation;
      return this.result(scope, id, receipt);
    } catch {
      return text({
        requestId: id,
        state: value.state === "pending" || value.state === "sent" ? "unknown" : value.state,
        recorded: true,
        resultAvailable: false,
        needsHumanReview: value.reviewRequired && !value.reviewResolved,
      });
    } finally {
      this.inspections.delete(abort);
    }
  }
  private result(scope: BrowserToolScope, id: string, receipt: BrowserCommandReceipt): BrowserMcpResult {
    const review = this.options.store.browsers.unresolvedCommands(scope.agentId).length > 0;
    const detail = receipt.result;
    const output = text(
      {
        requestId: id,
        state: receipt.state,
        needsHumanReview: review,
        ...(detail?.kind === "json"
          ? { data: detail.data, ...(detail.snapshotId ? { snapshotId: detail.snapshotId } : {}) }
          : {}),
      },
      receipt.state !== "applied",
    );
    if (detail?.kind === "image") output.content.push({ type: "image", mimeType: "image/png", data: detail.data });
    return output;
  }
}
