import { createHash, randomUUID } from "node:crypto";
import type {
  DiscoveredNativeSession,
  NativeSessionAssociation,
  NativeSessionMutation,
  NativeSessionReceipt,
  NativeSessionSource,
  NativeSessionPreferenceSnapshot,
  Project,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { selectRuntimeDirectory } from "../directories.js";
import { RuntimeServiceError } from "../service-errors.js";

declare const confirmed: unique symbol;
type VerifiedSession = { readonly [confirmed]: true };

interface AssociateInput {
  requestId: string;
  source: NativeSessionSource;
  projectId: string | null;
  proof: VerifiedSession;
}

const identifier = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const invalid = (message: string) => new RuntimeServiceError(message, 400);
const conflict = (message: string) => new RuntimeServiceError(message, 409);
const sourceKey = ({ deviceId, engine, environmentId }: NativeSessionSource) => [deviceId, engine, environmentId];
const sameSource = (left: NativeSessionSource, right: NativeSessionSource) =>
  left.deviceId === right.deviceId && left.engine === right.engine && left.environmentId === right.environmentId;
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Owns the Workbench association only. Discovery and native history are separate. */
export class NativeSessionService {
  private readonly verified = new WeakMap<VerifiedSession, DiscoveredNativeSession & { indexFingerprint?: string }>();
  constructor(
    private readonly options: {
      ledger: RuntimeStorage["nativeSessions"];
      deviceId: string;
      instanceId: string;
      project(id: string): Project;
      assertWritable(): void;
      beforeRemove?(association: NativeSessionAssociation): void;
      onRemove?(id: string, association: NativeSessionAssociation | undefined, queued: string[]): void;
      beforeMove?(association: NativeSessionAssociation): void;
      write<T>(operation: () => T): T;
    },
  ) {}
  get deviceId() {
    return this.options.deviceId;
  }
  /** Internal discovery boundary. The caller must already have identified a top-level native session. */
  async confirmDiscovered(value: DiscoveredNativeSession & { indexFingerprint?: string }): Promise<VerifiedSession> {
    this.validateSource(value);
    if (value.instanceId !== this.options.instanceId) throw conflict("原生发现结果属于旧的服务实例。");
    if (value.kind !== "top-level" || !identifier(value.nativeId)) throw invalid("原生会话身份无效。");
    const descriptor = {
      deviceId: value.deviceId,
      engine: value.engine,
      environmentId: value.environmentId,
      instanceId: value.instanceId,
      nativeId: value.nativeId,
      cwd: value.cwd,
      kind: "top-level" as const,
      indexFingerprint: value.indexFingerprint,
    };
    const directory = await selectRuntimeDirectory(descriptor.cwd);
    if (directory.path !== descriptor.cwd) throw conflict("原生会话目录与核实的目录不一致。");
    const proof = Object.freeze({}) as VerifiedSession;
    this.verified.set(proof, descriptor);
    return proof;
  }
  list(source?: NativeSessionSource): NativeSessionAssociation[] {
    if (source !== undefined) this.validateSource(source);
    return this.options.ledger.list(this.deviceId, source);
  }
  isArchived(associationId: string) {
    return Boolean(this.options.ledger.archiveScope(associationId));
  }
  read(source: NativeSessionSource, id: string): NativeSessionAssociation {
    this.validateSource(source);
    if (!identifier(id)) throw invalid("原生关联 ID 无效。");
    const value = this.options.ledger.get(source, id);
    if (!value) throw new RuntimeServiceError("当前来源的原生会话关联不存在。", 404);
    return value;
  }
  checkIndex(source: NativeSessionSource, associationId: string, fingerprint?: string, bind = false): void {
    const link = this.read(source, associationId);
    if (link.engine !== "codex") return;
    const stored = this.options.ledger.indexFingerprint(associationId);
    if (
      (stored && stored !== fingerprint) ||
      (bind &&
        fingerprint &&
        !stored &&
        !this.options.write(() => this.options.ledger.bindIndex(associationId, fingerprint)))
    )
      throw conflict("原生 Codex 索引来源已变化，请恢复原配置后重新读取。");
  }
  receipt(requestId: string): NativeSessionReceipt | undefined {
    if (!identifier(requestId)) throw invalid("原生关联请求 ID 无效。");
    const value = this.options.ledger.receipt(requestId);
    if (!value) return;
    const { requestHash: _, ...receipt } = value;
    return receipt;
  }
  associate(
    { requestId, source, projectId, proof }: AssociateInput,
    preferences?: NativeSessionPreferenceSnapshot,
  ): NativeSessionReceipt {
    this.validateSource(source);
    if (projectId !== null && !identifier(projectId)) throw invalid("原生关联的项目 ID 无效。");
    const descriptor = this.verified.get(proof);
    if (!descriptor || !sameSource(source, descriptor)) throw conflict("原生会话必须来自本次服务核实的执行来源。");
    const { nativeId, cwd } = descriptor;
    const hash = fingerprint(["associate", sourceKey(source), nativeId, cwd, projectId]);
    return this.mutate(requestId, "associate", hash, () => {
      const existing = this.options.ledger.find(source, nativeId);
      if (existing) {
        if (cwd !== existing.cwd) throw conflict("已有原生关联的工作目录不一致。");
        this.checkIndex(source, existing.id, descriptor.indexFingerprint, true);
        return existing;
      }
      this.validateProject(projectId);
      const association: NativeSessionAssociation = {
        deviceId: descriptor.deviceId,
        engine: descriptor.engine,
        environmentId: descriptor.environmentId,
        id: randomUUID(),
        nativeId,
        cwd,
        projectId,
        revision: 0,
      };
      this.options.write(() => {
        this.options.ledger.insert(association);
        if (descriptor.indexFingerprint) this.options.ledger.bindIndex(association.id, descriptor.indexFingerprint);
        if (preferences) this.options.ledger.savePreferences(association.id, preferences);
      });
      return association;
    });
  }
  move(input: NativeSessionMutation & { projectId: string | null }): NativeSessionReceipt {
    const { requestId, source, associationId, expectedRevision, projectId } = input;
    this.validateTarget(input);
    if (projectId !== null && !identifier(projectId)) throw invalid("原生关联的项目 ID 无效。");
    const hash = fingerprint(["move", sourceKey(source), associationId, expectedRevision, projectId]);
    return this.mutate(requestId, "move", hash, () => {
      const current = this.expected(input);
      this.options.beforeMove?.(current);
      this.validateProject(projectId);
      if (current.projectId === projectId) return current;
      if (!this.options.write(() => this.options.ledger.move(source, associationId, expectedRevision, projectId)))
        throw conflict("原生关联已改变，请重新读取。");
      return { ...current, revision: current.revision + 1 };
    });
  }
  remove(input: NativeSessionMutation & { queuedRequestIds?: string[] }): NativeSessionReceipt {
    const { requestId, source, associationId, expectedRevision } = input;
    this.validateTarget(input);
    const hash = fingerprint([
      "remove",
      sourceKey(source),
      associationId,
      expectedRevision,
      ...(input.queuedRequestIds ? [input.queuedRequestIds] : []),
    ]);
    let removed: NativeSessionAssociation | undefined;
    let queued: string[] = [];
    const receipt = this.mutate(requestId, "remove", hash, () => {
      const current = this.expected(input);
      this.options.beforeRemove?.(current);
      const active = this.options.ledger.executionQueue(associationId);
      if (active.some(({ state }) => state === "active"))
        throw conflict("原生会话仍有本机回合，请先停止或等待本轮结束。");
      queued = active.filter(({ state }) => state === "queued").map(({ requestId }) => requestId);
      if (JSON.stringify([...queued].sort()) !== JSON.stringify([...(input.queuedRequestIds ?? [])].sort()))
        throw conflict("未发消息已改变，请重新核对后再解除关联。");
      if (!this.options.write(() => this.options.ledger.remove(source, associationId, expectedRevision)))
        throw conflict("原生关联已改变，请重新读取。");
      removed = current;
      return current;
    });
    this.options.onRemove?.(associationId, removed, queued);
    return receipt;
  }
  private validateSource(source: NativeSessionSource) {
    if (!source || (source.engine !== "codex" && source.engine !== "claude") || !identifier(source.environmentId))
      throw invalid("原生会话来源无效。");
    if (source.deviceId !== this.deviceId) throw conflict("原生会话属于其他设备。");
  }
  private validateTarget({ source, associationId, expectedRevision }: NativeSessionMutation) {
    this.validateSource(source);
    if (!identifier(associationId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw invalid("原生关联身份或修订无效。");
  }
  private expected({ source, associationId, expectedRevision }: NativeSessionMutation) {
    const current = this.read(source, associationId);
    if (current.revision !== expectedRevision) throw conflict("原生关联已改变，请重新读取。");
    return current;
  }
  private validateProject(projectId: string | null) {
    if (projectId === null) return;
    if (this.options.project(projectId).archived) throw conflict("不能将原生会话关联到已归档的项目。");
  }
  private mutate(
    requestId: string,
    kind: NativeSessionReceipt["kind"],
    requestHash: string,
    apply: () => Pick<NativeSessionAssociation, "id" | "revision">,
  ): NativeSessionReceipt {
    if (!identifier(requestId)) throw invalid("原生关联请求 ID 无效。");
    const ledger = this.options.ledger;
    return ledger.atomic(() => {
      const original = ledger.receipt(requestId);
      if (original) {
        const { requestHash: previous, ...receipt } = original;
        if (kind !== receipt.kind || requestHash !== previous)
          throw conflict("原生关联请求 ID 已用于其他操作，请核对原回执。");
        return receipt;
      }
      this.options.assertWritable();
      const association = apply();
      const receipt = { requestId, kind, associationId: association.id, revision: association.revision };
      this.options.write(() => ledger.saveReceipt({ ...receipt, requestHash }));
      return receipt;
    });
  }
}
