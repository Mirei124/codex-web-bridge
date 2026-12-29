import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import type {
  NativeManagementReceipt,
  NativeManagementState,
  NativeSessionCacheTarget,
  NativeSessionInputs,
} from "@cwb/runtime-core";
import { CodexNativeWriterBusy } from "@cwb/codex-runtime";
import type { RuntimeService } from "../service.js";
import { RuntimeServiceError } from "../service-errors.js";

const conflict = (message: string) => new RuntimeServiceError(message, 409);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const authority = ({ associationId, source }: NativeSessionCacheTarget) =>
  digest([associationId, source.deviceId, source.engine, source.environmentId]);
type Request = NativeSessionInputs["manage"];
type Intent = { action: Request["change"]["type"]; targetHash: string; revision: number };
type Stored = { receipt: NativeManagementReceipt; intent?: Intent };

export class NativeSessionManagement {
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly runtime: RuntimeService,
    private readonly write: <T>(work: () => T) => T,
  ) {}

  async state(target: NativeSessionCacheTarget): Promise<NativeManagementState> {
    const link = this.runtime.nativeSessions.read(target.source, target.associationId);
    const { session } = await this.runtime.nativeHistory.readAssociated(target);
    const current = this.runtime.nativeSessions.read(target.source, target.associationId);
    if (current.revision !== link.revision) throw conflict("原生关联已改变，请重新读取。");
    const archived =
      link.engine === "codex"
        ? session.archived
        : this.runtime.store.nativeSessions.archiveScope(link.id) === "workbench";
    const title = session.title;
    const directoryReady = await realpath(link.cwd)
      .then(async (path) => path === link.cwd && (await stat(path)).isDirectory())
      .catch(() => false);
    return {
      associationId: link.id,
      source: target.source,
      title,
      cwd: link.cwd,
      revision: link.revision,
      nativeId: link.nativeId,
      archived,
      directoryReady,
      archiveScope: link.engine === "codex" ? "native" : "workbench",
      proof: digest([authority(target), link.revision, title, archived, directoryReady]),
    };
  }

  manage(input: Request): NativeManagementReceipt {
    const { requestId, change } = input;
    const ledger = this.runtime.store.nativeSessions;
    const key = authority(input);
    const fingerprint = digest([
      key,
      input.expectedRevision,
      input.proof,
      change.type,
      change.type === "rename" ? change.title : null,
      input.acknowledgeRisk === true,
    ]);
    const previous = ledger.transportReceipt(requestId);
    if (previous) {
      if (previous.scope !== key || previous.fingerprint !== fingerprint || previous.kind !== "management")
        throw conflict("原生请求 ID 已用于另一操作。");
      return this.stored(requestId, previous.response).receipt;
    }
    this.runtime.nativeSessions.read(input.source, input.associationId);
    const intent: Intent = {
      action: change.type,
      revision: input.expectedRevision,
      targetHash: digest(change.type === "rename" ? change.title : change.type === "archive"),
    };
    let submitted = false;
    this.write(() =>
      ledger.atomic(() => {
        ledger.reserveTransportReceipt(requestId, key, fingerprint, "management");
        ledger.saveTransportReceipt(requestId, JSON.stringify({ receipt: { state: "accepted", requestId }, intent }));
      }),
    );
    const run = async (signal: AbortSignal) => {
      const before = await this.state(input);
      if (before.revision !== input.expectedRevision || before.proof !== input.proof)
        throw conflict("原生会话名称或归档状态已变化，请重新核对。");
      if (change.type === "rename" && before.archived) throw conflict("请先恢复归档会话，再修改名称。");
      if (this.matches(before, intent))
        return this.save(requestId, { state: "confirmed", requestId, revision: before.revision });

      const verify = async () => {
        if (signal.aborted) throw conflict("原生服务正在停止，请重新核对。");
        if ((await this.state(input)).proof !== before.proof) throw conflict("原生会话已变化，请重新核对。");
        const occupancy = await this.runtime.nativeHistory.occupancy(input);
        if (occupancy === "occupied") throw conflict("原生会话由其他进程占用，请等待原会话释放。");
        if (occupancy === "uncertain" && change.type === "rename" && input.acknowledgeRisk !== true)
          throw conflict("无法确定是否有外部写入者。请确认本次改名风险。");
      };
      if (before.archiveScope === "workbench" && change.type !== "rename") {
        await verify();
        submitted = true;
        this.write(() =>
          ledger.updateArchive(input.associationId, change.type === "archive" ? "workbench" : undefined),
        );
      } else {
        await this.runtime.nativeHistory.manage(input, change, async () => {
          await verify();
          submitted = true;
        });
      }
      const after = await this.state(input);
      if (!this.matches(after, intent)) return this.save(requestId, { state: "unknown", requestId }, intent);
      await this.runtime.nativeSessionCache.refresh(input);
      this.confirm(input, requestId, intent);
    };
    let execution: Promise<void>;
    try {
      execution = this.runtime.nativeExecution.exclusiveIdle(input, run, true);
    } catch (error) {
      const result = {
        state: "failed",
        requestId,
        message: error instanceof RuntimeServiceError ? error.message : "无法启动原生会话管理。",
      } as const;
      this.save(requestId, result);
      return result;
    }
    this.pending.set(
      requestId,
      execution
        .catch((error: unknown) => {
          if (error instanceof CodexNativeWriterBusy)
            return this.save(requestId, { state: "failed", requestId, message: error.message });
          if (submitted) return this.save(requestId, { state: "unknown", requestId }, intent);
          this.save(requestId, {
            state: "failed",
            requestId,
            message: error instanceof RuntimeServiceError ? error.message : "无法核实原生会话管理操作。",
          });
        })
        .catch(() => {})
        .finally(() => this.pending.delete(requestId)),
    );
    return { state: "accepted", requestId };
  }

  async receipt(target: NativeSessionCacheTarget & { requestId: string }): Promise<NativeManagementReceipt | null> {
    this.runtime.nativeSessions.read(target.source, target.associationId);
    const ledger = this.runtime.store.nativeSessions;
    const entry = ledger.transportReceipt(target.requestId);
    if (!entry || entry.kind !== "management" || entry.scope !== authority(target)) return null;
    const { requestId } = target;
    const stored = this.stored(requestId, entry.response);
    if (this.pending.has(requestId) || !stored.intent) return stored.receipt;
    const state = await this.state(target).catch(() => undefined);
    if (!state || state.revision !== stored.intent.revision || !this.matches(state, stored.intent))
      return { state: "unknown", requestId };
    await this.runtime.nativeSessionCache.refresh(target);
    return this.confirm(target, requestId, stored.intent);
  }

  async drained() {
    await Promise.allSettled(this.pending.values());
  }

  private confirm(target: NativeSessionCacheTarget, requestId: string, intent: Intent): NativeManagementReceipt {
    const ledger = this.runtime.store.nativeSessions;
    return this.write(() =>
      ledger.atomic(() => {
        const prior = this.stored(requestId, ledger.transportReceipt(requestId)?.response ?? null).receipt;
        if (prior.state === "confirmed") return prior;
        if (!ledger.reviseManagement(target.source, target.associationId, intent.revision))
          return { state: "unknown", requestId };
        const receipt = { state: "confirmed", requestId, revision: intent.revision + 1 } as const;
        ledger.saveTransportReceipt(requestId, JSON.stringify({ receipt }));
        return receipt;
      }),
    );
  }

  private matches(state: NativeManagementState, intent: Intent) {
    return digest(intent.action === "rename" ? state.title : state.archived) === intent.targetHash;
  }

  private stored(requestId: string, data: string | null): Stored {
    return data ? (JSON.parse(data) as Stored) : { receipt: { state: "unknown", requestId } };
  }

  private save(requestId: string, receipt: NativeManagementReceipt, intent?: Intent) {
    this.write(() =>
      this.runtime.store.nativeSessions.saveTransportReceipt(requestId, JSON.stringify({ receipt, intent })),
    );
  }
}
