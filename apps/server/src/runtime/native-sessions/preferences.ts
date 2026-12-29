import { createHash } from "node:crypto";
import { CodexNativeWriterBusy, type CodexNativeUpdate, type CodexNativeUpdateResult } from "@cwb/codex-runtime";
import {
  nativeCodexApproval,
  nativePreferenceName,
  nativeReasoningEffort,
  type NativeCodexSettings,
  type NativeModelPreferences,
  type NativeSessionCacheTarget,
  type NativeSessionPreferenceSnapshot,
} from "@cwb/runtime-core";
import type { NativeSessionLedger } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import type { NativeExecutionControl } from "./control.js";
import type { NativeConfiguration, NativeHistoryService } from "./history.js";
import type { NativeSessionService } from "./service.js";

type Update = NativeSessionCacheTarget & {
  requestId: string;
  revision: number;
  change: CodexNativeUpdate;
  confirmDangerous?: true;
};
type Receipt = CodexNativeUpdateResult | { state: "read-only" };
type RefreshView = NativeSessionPreferenceSnapshot & {
  revision: number;
  defaultsStatus: "confirmed" | "unconfirmed" | "unavailable";
};
export class NativeEndpointChanged extends RuntimeServiceError {
  constructor() {
    super("原生接口来源已改变或无法核实，请手动刷新配置并核对后继续。", 409);
  }
}

const conflict = (message: string) => new RuntimeServiceError(message, 409);
const invalid = (message: string) => new RuntimeServiceError(message, 400);

export class NativeSessionPreferences {
  private readonly refreshes = new Map<string, symbol>();
  private readonly updates = new Map<string, { fingerprint: string; result: Promise<Receipt> }>();

  constructor(
    private readonly options: {
      links: NativeSessionService;
      history: NativeHistoryService;
      control: NativeExecutionControl;
      ledger: NativeSessionLedger;
      write<T>(operation: () => T): T;
      assertWritable(): void;
    },
  ) {}

  read(target: NativeSessionCacheTarget): RefreshView {
    const link = this.options.links.read(target.source, target.associationId);
    const stored = this.options.ledger.preferences(link.id);
    return {
      defaults: stored?.defaults,
      session: stored?.session,
      revision: link.revision,
      defaultsStatus: stored?.defaults ? "confirmed" : "unconfirmed",
    };
  }

  async inspectRefresh(target: NativeSessionCacheTarget) {
    const link = this.options.links.read(target.source, target.associationId);
    const records = await this.options.history.readAssociated(target);
    const current = await this.options.history.readDefaults(target.source, link.cwd, records.session.provider);
    const previous = this.options.ledger.preferences(link.id)?.endpointFingerprint;
    if (previous && !current.endpointFingerprint) throw new NativeEndpointChanged();
    if (this.options.links.read(target.source, target.associationId).revision !== link.revision)
      throw conflict("原生关联已改变，请重新核对。");
    const { endpointFingerprint, ...defaults } = current;
    return {
      revision: link.revision,
      changedSource: !!endpointFingerprint && previous !== endpointFingerprint,
      fingerprint: refreshFingerprint(link.id, link.revision, current),
      defaults,
    };
  }

  async verifySource(target: NativeSessionCacheTarget) {
    const link = this.options.links.read(target.source, target.associationId);
    const records = await this.options.history.readAssociated(target);
    const current = await this.options.history.readDefaults(target.source, link.cwd, records.session.provider);
    const previous = this.options.ledger.preferences(link.id)?.endpointFingerprint;
    if (!previous && current.endpointFingerprint) throw new NativeEndpointChanged();
    this.assertEndpoint(previous, current.endpointFingerprint);
    if (this.options.links.read(target.source, target.associationId).revision !== link.revision)
      throw conflict("原生关联已改变，请重新核对。");
  }

  async refresh(target: NativeSessionCacheTarget, expectedCandidate?: string): Promise<RefreshView> {
    this.options.assertWritable();
    const link = this.options.links.read(target.source, target.associationId);
    const latest = Symbol();
    this.refreshes.set(link.id, latest);
    try {
      const records = await this.options.history.readAssociated(target);
      const current = await this.options.history
        .readDefaults(target.source, link.cwd, records.session.provider)
        .catch(() => undefined);
      const { endpointFingerprint, ...defaults } = current ?? {};
      if (
        expectedCandidate !== undefined &&
        (!current || expectedCandidate !== refreshFingerprint(link.id, link.revision, current))
      )
        throw conflict("原生配置在确认前已改变，请重新刷新。");
      if (
        this.options.links.read(target.source, target.associationId).revision !== link.revision ||
        this.refreshes.get(link.id) !== latest
      )
        throw conflict("原生关联或偏好读取已改变，请重新核对。");
      this.options.assertWritable();
      const stored = this.options.ledger.preferences(link.id);
      this.save(link.id, {
        defaults: current ? defaults : stored?.defaults,
        session: records.nativePreferences,
        endpointFingerprint: endpointFingerprint ?? stored?.endpointFingerprint,
      });
      const result = this.read(target);
      return current && (!stored?.endpointFingerprint || endpointFingerprint)
        ? result
        : { ...result, defaultsStatus: "unavailable" };
    } finally {
      if (this.refreshes.get(link.id) === latest) this.refreshes.delete(link.id);
    }
  }

  select(
    target: NativeSessionCacheTarget,
    session: NativeCodexSettings | undefined,
    current: NativeConfiguration | undefined,
    requested?: NativeModelPreferences,
  ) {
    const link = this.options.links.read(target.source, target.associationId);
    const stored = this.options.ledger.preferences(link.id);
    if (!stored?.endpointFingerprint && current?.endpointFingerprint) throw new NativeEndpointChanged();
    this.assertEndpoint(stored?.endpointFingerprint, current?.endpointFingerprint);
    const { endpointFingerprint, ...readDefaults } = current ?? {};
    const defaults = stored ? stored.defaults : current ? readDefaults : undefined;
    if (!stored || session)
      this.save(link.id, {
        defaults,
        session,
        endpointFingerprint: stored ? stored.endpointFingerprint : endpointFingerprint,
      });
    return selectNativePreferences(defaults, session, requested);
  }

  assertEndpoint(expected: string | undefined, actual: string | undefined) {
    if (expected !== undefined && expected !== actual) throw new NativeEndpointChanged();
  }

  observe(target: NativeSessionCacheTarget, native: NativeCodexSettings | undefined) {
    if (!native) return;
    const link = this.options.links.read(target.source, target.associationId);
    const previous = this.options.ledger.preferences(link.id);
    this.save(link.id, { ...previous, session: native });
  }

  updateCodex(input: Update) {
    const link = this.options.links.read(input.source, input.associationId);
    if (link.engine !== "codex" || !/^[a-zA-Z0-9_-]{1,100}$/.test(input.requestId))
      throw invalid("原生 Codex 偏好操作目标无效。");
    const change = validateCodexChange(input.change);
    if (change.sandbox === "dangerFullAccess" && input.confirmDangerous !== true)
      throw invalid("启用 Codex 完全访问需要为本次修改单独确认。");
    const signature = createHash("sha256")
      .update(JSON.stringify([link.id, input.revision, change]))
      .digest("hex");
    const prior = this.updates.get(input.requestId);
    if (prior) {
      if (prior.fingerprint !== signature) throw conflict("原生偏好操作 ID 已用于其他请求。");
      return prior.result;
    }
    const stored = this.options.ledger.settingsReceipt(input.requestId);
    if (stored) {
      if (stored.fingerprint !== signature) throw conflict("原生偏好操作 ID 已用于其他请求。");
      return Promise.resolve<Receipt>(stored.result ? JSON.parse(stored.result) : { state: "unconfirmed" });
    }
    const verify = async () => {
      this.options.assertWritable();
      if (this.options.links.read(input.source, input.associationId).revision !== input.revision)
        throw conflict("原生关联已改变，请重新读取。");
    };
    const result = this.options.control
      .exclusiveIdle(input, async (): Promise<Receipt> => {
        await verify();
        this.options.write(() => this.options.ledger.reserveSettings(input.requestId, link.id, signature));
        let receipt: Receipt;
        try {
          const result = await this.options.history.updateCodexSettings(input, change, verify);
          if ("actual" in result) this.observe(input, result.actual);
          receipt = result;
        } catch (error) {
          if (error instanceof RuntimeServiceError) throw error;
          receipt = { state: error instanceof CodexNativeWriterBusy ? "read-only" : "unconfirmed" };
        }
        this.options.write(() => this.options.ledger.settleSettings(input.requestId, JSON.stringify(receipt)));
        return receipt;
      })
      .finally(() => this.updates.delete(input.requestId));
    this.updates.set(input.requestId, { fingerprint: signature, result });
    return result;
  }

  private save(id: string, snapshot: NativeSessionPreferenceSnapshot) {
    this.options.write(() => this.options.ledger.savePreferences(id, snapshot));
  }
}

function refreshFingerprint(associationId: string, revision: number, configuration: NativeConfiguration) {
  return createHash("sha256")
    .update(JSON.stringify([associationId, revision, configuration]))
    .digest("hex");
}

export function selectNativePreferences(
  defaults?: NativeModelPreferences,
  session?: NativeModelPreferences,
  requested?: NativeModelPreferences,
): NativeModelPreferences {
  const fallback =
    session?.provider && defaults?.provider && session.provider !== defaults.provider ? undefined : defaults;
  const model = requested?.model ?? session?.model ?? fallback?.model;
  const effort =
    requested?.effort ??
    (!requested?.model || requested.model === session?.model ? session?.effort : undefined) ??
    (!fallback?.model || model === fallback.model ? fallback?.effort : undefined);
  return { model, effort, provider: session?.provider ?? defaults?.provider };
}

function validateCodexChange(change: CodexNativeUpdate): CodexNativeUpdate {
  if (!change || typeof change !== "object" || Array.isArray(change)) throw invalid("原生 Codex 偏好更新无效。");
  const { model, effort, approvalPolicy, sandbox } = change;
  if (
    Object.keys(change).some((key) => !["model", "effort", "approvalPolicy", "sandbox"].includes(key)) ||
    (model === undefined && effort === undefined && approvalPolicy === undefined && sandbox === undefined) ||
    (model !== undefined && !nativePreferenceName(model)) ||
    (effort !== undefined && !nativeReasoningEffort("codex", effort)) ||
    (approvalPolicy !== undefined && !nativeCodexApproval(approvalPolicy)) ||
    (sandbox !== undefined && sandbox !== "readOnly" && sandbox !== "workspaceWrite" && sandbox !== "dangerFullAccess")
  )
    throw invalid("原生 Codex 模型、推理档位或权限模式无效。");
  return {
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(approvalPolicy !== undefined ? { approvalPolicy } : {}),
    ...(sandbox !== undefined ? { sandbox } : {}),
  };
}
