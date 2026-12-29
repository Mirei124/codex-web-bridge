import {
  nativeAssociationAttachmentKey,
  nativeAttachmentScope,
  nativePathSearch,
  nativeReferenceText,
  parseNativeImage,
} from "./attachments.js";
import { createHash, randomUUID } from "node:crypto";
import {
  nativeSessionProtocol,
  sameNativeSessionIdentity,
  type NativeCommandWireResult,
  type NativeSessionCacheTarget,
  type NativeSessionIdentity,
  type NativeSessionRequest,
  type NativeSessionResponse,
  type NativeSessionSource,
  type NativeWireBatch,
  type NativeWireEvent,
  type NativeWireReceipt,
} from "@cwb/runtime-core";
import { displayRecords, nativeCacheVersion } from "./cache.js";
import { selectRuntimeDirectory } from "../directories.js";
import type { RuntimeService } from "../service.js";
import { RuntimeServiceError } from "../service-errors.js";
import {
  displayNativeActivity,
  displayNativeCache,
  displayNativeState,
  nativePending,
  nativeWireEvent,
} from "./transport-projection.js";

const conflict = (message: string) => new RuntimeServiceError(message, 409);
const missing = (message: string) => new RuntimeServiceError(message, 404);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const scope = ({ engine, environmentId, deviceId }: NativeSessionSource) => digest([deviceId, engine, environmentId]);
const associationKey = ({ associationId, source }: NativeSessionCacheTarget) => digest([associationId, scope(source)]);
const leaseMs = 90_000;

type Journal = {
  sequence: number;
  size: number;
  entries: { sequence: number; requestId?: string; event: NativeWireEvent; size: number }[];
};
type Lease = {
  target: string;
  associationId: string;
  expires: number;
  journal: Journal;
  close(): void;
};
const journal = (): Journal => ({ sequence: 0, size: 0, entries: [] });
function append(log: Journal, event: NativeWireEvent, requestId?: string) {
  const size = JSON.stringify(event).length;
  log.entries.push({ sequence: ++log.sequence, requestId, event, size });
  log.size += size;
  while (log.entries.length > 200 || log.size > 256_000) log.size -= log.entries.shift()!.size;
}
function batch(log: Journal, after: number): NativeWireBatch {
  const oldest = log.entries[0]?.sequence ?? log.sequence + 1;
  const gap = after < oldest - 1 || after > log.sequence;
  return {
    sequence: log.sequence,
    gap,
    events: gap ? [] : log.entries.filter((entry) => entry.sequence > after).map(({ size: _, ...entry }) => entry),
  };
}
/** Every application opening has a bounded lease. An expired or replaced lease cannot revive a watcher. */
export class NativeSessionTransport {
  private readonly choices = new Map<string, { cwd: string; expires: number }>();
  private readonly discoveries = new Map<
    string,
    { source: NativeSessionSource; nativeId: string; cwd: string; expires: number }
  >();
  private readonly leases = new Map<string, Lease>();
  private readonly firstEvents = new Map<string, { engine: "codex" | "claude"; journal: Journal; expires: number }>();
  private readonly confirmations = new Map<string, { target: string; historyVersion: string; expires: number }>();
  private readonly linkOperations = new Map<string, Promise<unknown>>();
  private readonly pending = new Map<string, Promise<void>>();
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  constructor(private readonly service: RuntimeService) {}

  identity(): NativeSessionIdentity {
    return {
      version: nativeSessionProtocol,
      deviceId: this.service.nativeSessions.deviceId,
      instanceId: this.service.instanceId,
    };
  }

  assertTarget(identity: NativeSessionIdentity) {
    if (!sameNativeSessionIdentity(identity, this.identity()))
      throw conflict("原生会话执行设备或实例已改变，请重新核对。");
  }

  async execute(request: NativeSessionRequest): Promise<NativeSessionResponse> {
    this.assertTarget(request.target);
    if (this.closed) throw conflict("原生会话服务正在关闭。");
    const value = await this.dispatch(request);
    return { operation: request.operation, identity: this.identity(), value } as NativeSessionResponse;
  }

  releaseAssociation(associationId: string) {
    for (const [watchId, entry] of this.leases) if (entry.associationId === associationId) this.removeLease(watchId);
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    for (const id of this.leases.keys()) this.removeLease(id);
    this.firstEvents.clear();
    this.choices.clear();
    this.discoveries.clear();
    this.confirmations.clear();
  }

  async drained() {
    await Promise.allSettled(this.pending.values());
  }

  private async dispatch(request: NativeSessionRequest) {
    const runtime = this.service;
    switch (request.operation) {
      case "selectDirectory": {
        const chosen = await selectRuntimeDirectory(request.input.path);
        return { directoryId: this.remember(this.choices, { cwd: chosen.path }, 96), cwd: chosen.path };
      }
      case "discover": {
        const { directoryId, ...criteria } = request.input;
        const page = await runtime.nativeHistory.list({
          ...criteria,
          ...(directoryId ? { cwd: this.directory(directoryId) } : {}),
        });
        const entries = page.entries
          .filter((entry) => !entry.associationId || !runtime.store.nativeSessions.archiveScope(entry.associationId))
          .map((entry) => ({
            ...entry,
            discoveryId: this.remember(
              this.discoveries,
              { source: page.source, cwd: entry.cwd, nativeId: entry.nativeId },
              1024,
            ),
          }));
        return { ...page, entries };
      }
      case "preview": {
        const { discoveryId, before } = request.input;
        const discovered = this.discover(discoveryId);
        return runtime.nativeHistory.preview({ ...discovered, ...(before ? { before } : {}) });
      }
      case "associations":
        return { entries: runtime.nativeSessions.list(request.input.source) };
      case "directory": {
        const ledger = runtime.store.nativeSessions;
        const links = runtime.nativeSessions
          .list(request.input.source)
          .filter((link) => Boolean(ledger.archiveScope(link.id)) === Boolean(request.input.archived));
        return { entries: ledger.directory(links, request.input.includeActivity) };
      }
      case "unlinkState": {
        const { source, associationId } = request.input;
        const { revision, queue, pending } = runtime.nativeExecution.activity(request.input);
        return {
          source,
          associationId,
          revision,
          queuedRequestIds: queue.filter(({ state }) => state === "queued").map(({ requestId }) => requestId),
          active: pending.length > 0 || queue.some(({ state }) => state === "active"),
        };
      }
      case "managementState":
        return runtime.nativeManagement.state(request.input);
      case "manage":
        return runtime.nativeManagement.manage(request.input);
      case "managementReceipt":
        return runtime.nativeManagement.receipt(request.input);
      case "offlineAssociations":
        throw missing("只可通过已登记设备读取离线目录。");
      case "associate": {
        const { requestId, discoveryId, projectId } = request.input;
        const fingerprint = digest(request.input);
        const previous = this.checkReceipt(requestId, fingerprint, "associate");
        const receipt = previous && runtime.nativeSessions.receipt(requestId);
        if (receipt) return receipt;
        const discovered = this.discover(discoveryId);
        this.reserve(requestId, scope(discovered.source), fingerprint, "associate");
        return this.mutateLink(requestId, () =>
          runtime.nativeHistory.associate({ ...discovered, requestId, projectId }),
        );
      }
      case "move":
      case "remove": {
        const { requestId, source } = request.input;
        const fingerprint = digest(request.input);
        const previous = this.checkReceipt(requestId, fingerprint, request.operation);
        const receipt = previous && runtime.nativeSessions.receipt(requestId);
        if (receipt) return receipt;
        this.reserve(requestId, scope(source), fingerprint, request.operation);
        return this.mutateLink(requestId, () =>
          request.operation === "move"
            ? runtime.nativeSessions.move(request.input)
            : runtime.nativeSessions.remove(request.input),
        );
      }
      case "associationReceipt": {
        const { source, requestId } = request.input;
        const previous = runtime.store.nativeSessions.transportReceipt(requestId);
        if (!previous || previous.scope !== scope(source) || !["associate", "move", "remove"].includes(previous.kind))
          return null;
        return runtime.nativeSessions.receipt(requestId) ?? null;
      }
      case "history":
        return displayNativeCache(runtime.nativeSessionCache.read(request.input));
      case "refreshHistory":
        return displayNativeCache(await runtime.nativeSessionCache.refresh(request.input));
      case "open":
        return this.open(request.input);
      case "watch": {
        const entry = this.lease(request.input);
        entry.expires = Date.now() + leaseMs;
        const events = batch(entry.journal, request.input.after);
        return request.input.includeActivity
          ? { ...events, activity: displayNativeActivity(runtime.nativeExecution.activity(request.input)) }
          : events;
      }
      case "close": {
        const entry = this.leases.get(request.input.watchId);
        if (entry && entry.target !== associationKey(request.input)) throw missing("原生会话订阅不存在。");
        this.removeLease(request.input.watchId);
        return { accepted: true };
      }
      case "historyImages": {
        const { associationId, version } = request.input;
        const current = runtime.nativeSessionCache.read(request.input);
        if (current.state !== "ready" || current.cache?.version !== version)
          throw conflict("原生历史已变化或不可用，请重新读取后再查看图片。");
        const entries = current.cache.turns.flatMap(({ items }, turn) =>
          items.flatMap((message, item) =>
            message.kind === "user" && message.embeddedImages?.length
              ? [{ turn, item, count: message.embeddedImages.length }]
              : [],
          ),
        );
        return { associationId, version, entries };
      }
      case "historyImage": {
        const { associationId, version, turn, item, image } = request.input;
        const unavailable = () => conflict("原生历史已变化或不可用，请重新读取后再查看图片。");
        const current = runtime.nativeSessionCache.read(request.input);
        if (current.state !== "ready" || current.cache?.version !== version) throw unavailable();
        const selected = current.cache.turns[turn]?.items[item];
        if (!selected || selected.kind !== "user" || !selected.embeddedImages?.[image])
          throw missing("该历史消息没有可查看的内嵌图片。");
        let picture: string | undefined;
        const records = await runtime.nativeHistory.readAssociated(request.input, {
          turn,
          item,
          image,
          receive: (dataUrl) => {
            picture = dataUrl;
          },
        });
        if (nativeCacheVersion(displayRecords(records)) !== version) throw unavailable();
        const latest = runtime.nativeSessionCache.read(request.input);
        if (latest.state !== "ready" || latest.cache?.version !== version) throw unavailable();
        if (!picture) throw missing("该历史消息没有可查看的内嵌图片。");
        const data = picture.slice(picture.indexOf(",") + 1);
        const { mimeType } = parseNativeImage(data);
        if (!picture.startsWith(`data:${mimeType};base64,`))
          throw new RuntimeServiceError("内嵌图片格式与原生记录不一致。", 415);
        return { associationId, version, turn, item, image, mimeType, data };
      }
      case "traceTiming": {
        const current = runtime.nativeSessionCache.read(request.input);
        if (current.cache?.version !== request.input.version) throw conflict("原生轨迹已经变化，请重读当前历史。");
        return {
          associationId: request.input.associationId,
          version: request.input.version,
          entries: current.cache.traceTimes ?? [],
        };
      }
      case "workspaceRead": {
        const { associationId, source, read } = request.input;
        return runtime.workspaces.nativeRead(
          associationId,
          async () => {
            const readEnvironment = async (cwd?: string) => {
              const current = await runtime.nativeHistory.executionEnvironment(source.engine, false, cwd);
              if (current.source.environmentId !== source.environmentId || current.source.deviceId !== source.deviceId)
                throw conflict("原生来源已变化，请重新核对。");
              return current;
            };
            let link;
            try {
              link = runtime.nativeSessions.read(source, associationId);
            } catch (error) {
              if (error instanceof RuntimeServiceError && error.statusCode === 404) await readEnvironment();
              throw error;
            }
            const current = await readEnvironment(link.cwd);
            runtime.nativeSessions.checkIndex(source, associationId, current.indexFingerprint);
            return {
              id: link.id,
              cwd: link.cwd,
              fingerprint: [source.deviceId, source.engine, source.environmentId, request.target.instanceId],
            };
          },
          read,
        );
      }
      case "searchPaths":
      case "uploadImage": {
        const { input } = request;
        const directory =
          "directoryId" in input
            ? { cwd: this.directory(input.directoryId), key: JSON.stringify([input.engine, this.identity().deviceId]) }
            : {
                cwd: runtime.nativeSessions.read(input.source, input.associationId).cwd,
                key: nativeAssociationAttachmentKey(input),
              };
        if (request.operation === "searchPaths")
          return nativePathSearch(directory.cwd, directory.key, request.input.query);
        return runtime.nativeAttachments.upload(
          nativeAttachmentScope(directory.cwd, directory.key).scopeId,
          request.input,
        );
      }
      case "start": {
        const { directoryId, ...intent } = request.input;
        const previous = runtime.nativeExecution.lookup(intent.engine, intent.requestId);
        const fingerprint = digest(request.input);
        const key = digest(["start", intent.engine, this.identity().deviceId]);
        const stored = this.checkReceipt(intent.requestId, fingerprint, "start");
        if (stored && previous) return previous;
        const cwd = this.directory(directoryId);
        const directory =
          intent.paths || intent.imageIds?.length
            ? nativeAttachmentScope(cwd, JSON.stringify([intent.engine, this.identity().deviceId]))
            : undefined;
        const input =
          directory && intent.paths ? await nativeReferenceText(directory, intent.paths, intent.input) : intent.input;
        const images =
          directory && intent.imageIds?.length
            ? runtime.nativeAttachments.read(directory.scopeId, intent.requestId, intent.imageIds)
            : undefined;
        this.reserve(intent.requestId, key, fingerprint, "start");
        const log = this.firstEvents.get(intent.requestId)?.journal ?? journal();
        this.firstEvents.set(intent.requestId, { engine: intent.engine, journal: log, expires: Date.now() + 600_000 });
        while (this.firstEvents.size > 64) this.firstEvents.delete(this.firstEvents.keys().next().value!);
        this.sweepSoon();
        try {
          return runtime.nativeExecution.start({ ...intent, cwd, input, images }, (notice) =>
            append(log, nativeWireEvent(notice), intent.requestId),
          );
        } catch (error) {
          runtime.store.nativeSessions.forgetTransportReceipt(intent.requestId);
          this.firstEvents.delete(intent.requestId);
          throw error;
        }
      }
      case "startEvents": {
        const { requestId, engine, after } = request.input;
        const entry = this.firstEvents.get(requestId);
        if (!entry || entry.engine !== engine) return { sequence: 0, gap: true, events: [] };
        entry.expires = Date.now() + 600_000;
        return batch(entry.journal, after);
      }
      case "enqueue":
        return runtime.nativeExecution.enqueueWithPaths(request.input);
      case "state":
        return this.state(request.input);
      case "executionReceipt": {
        const { engine, requestId, association } = request.input;
        if (!association) {
          const transport = runtime.store.nativeSessions.transportReceipt(requestId);
          if (transport?.kind !== "start" || transport.scope !== digest(["start", engine, this.identity().deviceId]))
            return null;
        }
        return runtime.nativeExecution.lookup(engine, requestId, association) ?? null;
      }
      case "commandReceipt": {
        runtime.nativeSessions.read(request.input.source, request.input.associationId);
        const entry = runtime.store.nativeSessions.transportReceipt(request.input.requestId);
        if (entry?.kind === "compact" && entry.scope === associationKey(request.input))
          return this.commandResult(request.input.requestId, entry.response);
        const settings = runtime.store.nativeSessions.settingsReceipt(request.input.requestId);
        if (!settings || settings.associationId !== request.input.associationId) return null;
        return settings.result ? JSON.parse(settings.result) : { state: "unconfirmed" };
      }
      case "confirm": {
        const proof = this.confirmations.get(request.input.historyVersion);
        if (!proof || proof.expires < Date.now() || proof.target !== associationKey(request.input))
          throw conflict("原生历史核对凭据已失效，请重新读取。");
        await runtime.nativeExecution.confirm({ ...request.input, historyVersion: proof.historyVersion });
        this.confirmations.delete(request.input.historyVersion);
        return { accepted: true };
      }
      case "cancel":
        return runtime.nativeExecution.cancel(request.input);
      case "stop":
        await runtime.nativeExecution.stop(request.input);
        return { accepted: true };
      case "stopNew":
        await runtime.nativeExecution.stopNew(request.input);
        return { accepted: true };
      case "steer":
        return runtime.nativeExecution.steer(request.input);
      case "approval": {
        const pending = nativePending(request.input.requestId, runtime.nativeExecution.currentPending(request.input));
        if (pending.kind !== "approval" || !pending.approval?.decisions.includes(request.input.decision))
          throw new RuntimeServiceError("本次原生工具请求不支持该决策。", 409);
        await runtime.nativeExecution.respondApproval(request.input);
        return { accepted: true };
      }
      case "answer": {
        const pending = nativePending(request.input.requestId, runtime.nativeExecution.currentPending(request.input));
        if (pending.kind !== "questions" || !pending.questions)
          throw new RuntimeServiceError("本次原生问题没有可用的完整信息。", 409);
        await runtime.nativeExecution.respondUserInput(request.input);
        return { accepted: true };
      }
      case "describe":
        return runtime.nativeCommands.describe(request.input);
      case "resolveInput":
        return runtime.nativeCommands.resolveInput(request.input, request.input.text);
      case "command":
        if (request.input.command.type === "compact" && request.input.source.engine === "codex")
          return this.compact(request.input);
        return runtime.nativeCommands.execute(request.input);
    }
  }

  private discover(id: string) {
    const item = this.discoveries.get(id);
    if (!item || item.expires < Date.now()) throw conflict("原生发现结果已过期，请重新查询。");
    return { nativeId: item.nativeId, source: item.source, cwd: item.cwd };
  }

  private directory(id: string) {
    const item = this.choices.get(id);
    if (!item || item.expires < Date.now()) throw conflict("执行目录选择已过期，请重新选择。");
    return item.cwd;
  }

  private checkReceipt(id: string, fingerprint: string, kind: string) {
    const stored = this.service.store.nativeSessions.transportReceipt(id);
    if (stored && (stored.fingerprint !== fingerprint || stored.kind !== kind))
      throw conflict("原生请求 ID 已用于另一操作。");
    return stored;
  }

  private reserve(id: string, scope: string, fingerprint: string, kind: string) {
    if (!this.checkReceipt(id, fingerprint, kind))
      this.service.store.nativeSessions.reserveTransportReceipt(id, scope, fingerprint, kind);
  }

  private async mutateLink<T>(id: string, operation: () => T | Promise<T>): Promise<T> {
    const existing = this.linkOperations.get(id);
    if (existing) return existing as Promise<T>;
    const request = Promise.resolve()
      .then(operation)
      .catch((error: unknown) => {
        if (!this.service.nativeSessions.receipt(id)) this.service.store.nativeSessions.forgetTransportReceipt(id);
        throw error;
      })
      .finally(() => this.linkOperations.delete(id));
    this.linkOperations.set(id, request);
    return request;
  }

  private compact(input: NativeSessionRequest<"command">["input"]): NativeCommandWireResult {
    const { requestId } = input;
    const fingerprint = digest(input);
    const key = associationKey(input);
    const prior = this.checkReceipt(requestId, fingerprint, "compact");
    if (prior) return this.commandResult(requestId, prior.response);
    this.service.nativeSessions.read(input.source, input.associationId);
    this.reserve(requestId, key, fingerprint, "compact");
    const operation = this.service.nativeCommands
      .execute(input)
      .then((result) => this.service.store.nativeSessions.saveTransportReceipt(requestId, JSON.stringify(result)))
      .catch((error: unknown) =>
        this.service.store.nativeSessions.saveTransportReceipt(
          requestId,
          JSON.stringify({
            state: "failed",
            reason:
              error instanceof RuntimeServiceError && error.statusCode < 500
                ? error.message
                : "原生压缩未获确认，请核对原会话。",
          }),
        ),
      )
      .finally(() => this.pending.delete(requestId));
    this.pending.set(requestId, operation);
    return { state: "accepted" };
  }

  private commandResult(requestId: string, response: string | null): NativeCommandWireResult {
    if (response) return JSON.parse(response);
    if (this.pending.has(requestId)) return { state: "accepted" };
    const persisted = this.service.store.nativeSessions.executionRequest(requestId);
    return persisted && !["queued", "active"].includes(persisted.state)
      ? { state: persisted.state, ...(persisted.nativeTurnId ? { nativeTurnId: persisted.nativeTurnId } : {}) }
      : { state: "unknown" };
  }

  private async state(target: NativeSessionCacheTarget) {
    const state = await this.service.nativeExecution.read(target);
    const confirmation = state.historyVersion
      ? this.remember(
          this.confirmations,
          {
            target: associationKey(target),
            historyVersion: state.historyVersion,
          },
          256,
        )
      : undefined;
    return displayNativeState(state, confirmation);
  }

  private async open(target: NativeSessionCacheTarget) {
    if (this.leases.size >= 64) throw conflict("打开的原生会话过多，请先关闭其他窗口。");
    const id = randomUUID();
    const log = journal();
    const watcher = this.service.nativeSessionCache.open(target, (view) =>
      append(log, {
        type: "history",
        state: view.state,
        version: view.cache?.version,
      }),
    );
    let detach: (() => void) | undefined;
    try {
      detach = this.service.nativeExecution.subscribe(target, (notice) =>
        append(log, nativeWireEvent(notice), notice.executionRequestId),
      );
      this.leases.set(id, {
        target: associationKey(target),
        associationId: target.associationId,
        expires: Date.now() + leaseMs,
        journal: log,
        close: () => {
          detach?.();
          watcher.close();
        },
      });
      this.sweepSoon();
      await watcher.ready;
      const state = await this.state(target);
      if (!this.leases.has(id)) throw conflict("原生会话订阅已关闭。");
      return { watchId: id, leaseMs, state };
    } catch (error) {
      detach?.();
      watcher.close();
      this.removeLease(id);
      throw error;
    }
  }

  private lease(target: NativeSessionCacheTarget & { watchId: string }) {
    const entry = this.leases.get(target.watchId);
    if (!entry || entry.expires < Date.now() || entry.target !== associationKey(target))
      throw missing("原生会话订阅已失效，请重新打开。");
    this.service.nativeSessions.read(target.source, target.associationId);
    return entry;
  }

  private removeLease(id: string) {
    this.leases.get(id)?.close();
    this.leases.delete(id);
  }

  private remember<T extends { expires: number }>(map: Map<string, T>, input: Omit<T, "expires">, limit: number) {
    const id = randomUUID();
    map.set(id, { ...input, expires: Date.now() + 300_000 } as T);
    while (map.size > limit) map.delete(map.keys().next().value!);
    this.sweepSoon();
    return id;
  }

  private sweepSoon() {
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const now = Date.now();
      for (const [id, entry] of this.leases) if (entry.expires <= now) this.removeLease(id);
      for (const map of [this.choices, this.discoveries, this.confirmations, this.firstEvents])
        for (const [id, entry] of map) if (entry.expires <= now) map.delete(id);
      if (
        this.leases.size ||
        this.choices.size ||
        this.discoveries.size ||
        this.confirmations.size ||
        this.firstEvents.size
      )
        this.sweepSoon();
    }, 15_000);
    this.timer.unref();
  }
}
