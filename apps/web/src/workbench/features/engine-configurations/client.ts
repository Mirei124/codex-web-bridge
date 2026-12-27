import { IntentStore, knownIntentRejection, intentBlocked, casRevision, inspectIntent } from "../../store/intent-store";
import { randomId } from "../../random-id";
import type { DesktopBridge, DesktopState } from "@cwb/desktop-contracts";
import type {
  EngineConfigurationSummary,
  EngineConfigurationInput,
  EngineConfigurationUpdate,
  EngineImportPreview,
  EngineImportReceipt,
  RemoteMutation,
  NativeConfigurationDefaults,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type Engine = "codex" | "claude";
export type EngineConfigurationsBridge = Pick<
  DesktopBridge,
  | "engineConfigurations"
  | "engineDiagnostics"
  | "createEngineConfiguration"
  | "updateEngineConfiguration"
  | "deleteEngineConfiguration"
  | "chooseNativeEngineFile"
  | "previewCodexImport"
  | "previewClaudeImport"
  | "confirmCodexImport"
  | "confirmClaudeImport"
  | "previewChatgptAuthImport"
  | "confirmChatgptAuthImport"
  | "engineImportReceipt"
>;
export interface Draft {
  engine: Engine;
  id: string;
  revision?: number;
  name: string;
  model: string;
  baseUrl: string;
  effort: string;
  auth: "keep" | "api-key" | "bearer" | "none";
  key: string;
}
export const fresh = (engine: Engine = "codex"): Draft => ({
  engine,
  id: randomId(),
  name: "",
  model: "",
  baseUrl: "",
  effort: "",
  auth: "api-key",
  key: "",
});
export const edit = (v: EngineConfigurationSummary): Draft => ({
  engine: v.engine,
  id: v.id,
  revision: v.revision,
  name: v.name,
  model: v.model,
  baseUrl: "",
  effort: v.reasoningEffort ?? "",
  auth: "keep",
  key: "",
});
export const knownRejection = knownIntentRejection;
interface AuthImport {
  id: string;
  revision: number;
  path?: string;
  preview?: EngineImportPreview;
  unknown?: boolean;
  originInstanceId?: string;
}
interface PreviewSource {
  deviceLabel: string;
  configPath: string;
  authPath?: string;
}
interface State {
  profiles: EngineConfigurationSummary[];
  profileRead: "unread" | "loading" | "ready" | "failed";
  profileReadError?: string;
  drafts: Record<string, Draft>;
  draft: Draft;
  copyAgentId?: string;
  detailId?: string | null;
  tab: "manual" | "import";
  busy: boolean;
  error?: string;
  notice?: string;
  latest?: EngineConfigurationSummary;
  confirmDelete: boolean;
  uncertain?: EngineConfigurationInput | EngineConfigurationUpdate;
  writeOriginInstanceId?: string;
  unknownDelete?: { id: string; engine: Engine };
  unknownChecked: boolean;
  importEngine: Engine;
  importPaths: Partial<Record<Engine, string>>;
  authPath?: string;
  preview?: EngineImportPreview;
  previewSource?: PreviewSource & { previewId: string };
  authImport?: AuthImport;
  importUnknown: boolean;
  importOriginInstanceId?: string;
  receipt?: EngineImportReceipt;
}
/** Drafts, original writes and confirmation proofs remain owned here after the view unmounts. */
export class EngineConfigurationsClient extends IntentStore<State> {
  protected state: State = {
    profiles: [],
    profileRead: "unread",
    drafts: {},
    draft: fresh(),
    tab: "manual",
    busy: false,
    confirmDelete: false,
    unknownChecked: false,
    importEngine: "codex",
    importPaths: {},
    importUnknown: false,
  };
  sourceGeneration = 0;
  private sourceInstance?: string;
  private readonly modelRequests = new Map<string, string>();
  private sourceReady = true;
  connectSource(state: DesktopState) {
    const changed = !!state.instanceId && state.instanceId !== this.sourceInstance;
    const ready = state.status === "ready" && !!state.instanceId;
    if (changed || (!ready && this.sourceReady)) {
      this.sourceGeneration++;
      if (changed) {
        this.sourceInstance = state.instanceId;
        this.deletedIds.clear();
        this.draftVersion++;
      }
      this.reads++;
      this.update({
        unknownChecked: false,
        ...(this.state.profileRead === "loading" ? { profileRead: "unread" } : {}),
        importPaths: {},
        authPath: undefined,
        ...(!this.state.importUnknown
          ? { preview: undefined, previewSource: undefined, importOriginInstanceId: undefined }
          : {}),
        ...(this.state.authImport && !this.state.authImport.unknown
          ? {
              authImport: changed
                ? undefined
                : { id: this.state.authImport.id, revision: this.state.authImport.revision },
            }
          : {}),
        ...(changed
          ? {
              profiles: [],
              profileRead: "unread",
              profileReadError: undefined,
              copyAgentId: undefined,
              detailId: undefined,
              latest: undefined,
              ...(!this.locked() ? { draft: fresh(this.state.draft.engine), drafts: {} } : {}),
            }
          : {}),
        ...(changed && this.locked()
          ? {
              notice: `原未确认操作仍属于实例 ${this.state.importOriginInstanceId ?? this.state.authImport?.originInstanceId ?? this.state.writeOriginInstanceId ?? "先前实例"}；不会在当前实例重新提交。`,
            }
          : {}),
      });
    }
    this.sourceReady = ready;
  }
  assertSourceGeneration(generation: number) {
    if (!this.sourceReady || generation !== this.sourceGeneration)
      throw Object.assign(Error("执行设备已变化，请重新选择来源后预览。"), { statusCode: 409 });
  }
  modelRequestKey(configurationId: string) {
    return JSON.stringify([this.sourceInstance, configurationId]);
  }
  pendingModelRequest(key: string) {
    return this.modelRequests.get(key);
  }
  rememberModelRequest(key: string, requestId?: string) {
    if (requestId) this.modelRequests.set(key, requestId);
    else this.modelRequests.delete(key);
  }
  private reads = 0;
  private draftVersion = 0;
  private deletedIds = new Set<string>();
  private withoutDraft(id?: string) {
    const drafts = { ...this.state.drafts };
    if (id) delete drafts[id];
    return drafts;
  }
  onChanged: () => void = () => {};
  constructor(readonly bridge: EngineConfigurationsBridge) {
    super();
  }
  patch<K extends keyof State>(key: K, value: State[K] | ((current: State[K]) => State[K])) {
    this.update({
      [key]: typeof value === "function" ? (value as (current: State[K]) => State[K])(this.state[key]) : value,
    });
    if (key === "draft") this.draftVersion++;
  }
  applyNativeDefaults(value: NativeConfigurationDefaults) {
    if (this.locked()) return;
    this.update({
      importPaths: {
        codex: this.state.importPaths.codex ?? value.codexConfig,
        claude: this.state.importPaths.claude ?? value.claudeConfig,
      },
      authPath: this.state.authPath ?? value.codexAuth,
      ...(this.state.authImport && this.state.authImport.path === undefined
        ? { authImport: { ...this.state.authImport, path: value.codexAuth } }
        : {}),
    });
  }
  setNativePreview(preview: EngineImportPreview, source: PreviewSource) {
    this.update({ preview, previewSource: { previewId: preview.id, ...source } });
  }
  cancelNativePreview() {
    if (this.state.busy || this.state.importUnknown) return;
    this.update({ preview: undefined, previewSource: undefined, error: undefined });
  }
  change(field: keyof Draft, value: string) {
    this.patch("draft", (v) => ({ ...v, [field]: value }));
    this.update({ notice: undefined });
  }
  select(profile?: EngineConfigurationSummary, copyAgentId?: string) {
    if (this.state.busy || this.locked()) return;
    this.update({ copyAgentId, detailId: null });
    const { draft, drafts } = this.state;
    if (profile?.id === draft.id || (!profile && draft.revision === undefined)) return;
    this.update({
      drafts: { ...drafts, [draft.id]: draft },
      draft: profile
        ? (drafts[profile.id] ?? edit(profile))
        : (Object.values(drafts).find((v) => v.revision === undefined) ?? fresh()),
      latest: undefined,
      error: undefined,
      notice: undefined,
      confirmDelete: false,
    });
    this.draftVersion++;
  }
  chooseEngine(engine: Engine) {
    if (this.state.busy || this.locked() || engine === this.state.draft.engine) return;
    const { draft, drafts } = this.state;
    this.update({
      drafts: { ...drafts, [draft.id]: draft },
      draft: Object.values(drafts).find((v) => v.revision === undefined && v.engine === engine) ?? fresh(engine),
      error: undefined,
      notice: undefined,
    });
    this.draftVersion++;
  }
  locked() {
    return !!(
      this.state.uncertain ||
      this.state.unknownDelete ||
      this.state.authImport?.unknown ||
      this.state.importUnknown
    );
  }
  canOpenImport() {
    return !this.state.busy && !this.locked();
  }
  openImport() {
    if (!this.canOpenImport()) return false;
    this.patch("tab", "import");
    return true;
  }
  async refresh() {
    const ticket = ++this.reads,
      generation = this.sourceGeneration;
    this.update({ profileRead: "loading", profileReadError: undefined });
    try {
      const incoming = await this.bridge.engineConfigurations();
      this.assertSourceGeneration(generation);
      const values = incoming
        .filter((value) => !this.deletedIds.has(value.id))
        .map((value) => {
          const previous = this.state.profiles.find((item) => item.id === value.id);
          return previous && previous.revision > value.revision ? previous : value;
        });
      if (ticket === this.reads) {
        const current = this.state.draft,
          latest = values.find((v) => v.id === current.id);
        this.update({
          profiles: values,
          profileRead: "ready",
          profileReadError: undefined,
          ...(current.revision !== undefined && latest && latest.revision > current.revision ? { latest } : {}),
        });
      }
      return values;
    } catch (failure) {
      if (ticket === this.reads && generation === this.sourceGeneration)
        this.update({ profileRead: "failed", profileReadError: errorMessage(failure, "无法读取引擎配置") });
      throw failure;
    }
  }

  async operation(action: () => Promise<void>) {
    if (this.state.busy) return;
    this.update({ busy: true, error: undefined, notice: undefined });
    try {
      await action();
    } catch (error) {
      this.update({ error: errorMessage(error, "操作结果未确认，请只读核对。") });
    } finally {
      this.update({ busy: false });
    }
  }
  async save(copyAgentId?: string, reviewedAgentIds?: readonly string[], onSaved?: () => void) {
    if (intentBlocked(this.state.busy, this.locked()) || this.state.latest) return;
    const submitted = { ...this.state.draft },
      version = this.draftVersion,
      generation = this.sourceGeneration,
      originInstanceId = this.sourceInstance,
      profile = this.state.profiles.find((v) => v.id === submitted.id),
      chatgpt = profile?.authentication === "chatgpt";
    if (
      copyAgentId &&
      (submitted.revision === undefined || !profile?.boundAgents?.some((agent) => agent.id === copyAgentId))
    )
      return;
    const reviewed = reviewedAgentIds ?? profile?.boundAgents?.map((agent) => agent.id);
    const scope = copyAgentId
      ? { kind: "copy" as const, agentId: copyAgentId, id: randomId() }
      : reviewed === undefined
        ? undefined
        : { kind: "shared" as const, agentIds: reviewed };
    const authentication =
      chatgpt || submitted.auth === "keep"
        ? undefined
        : submitted.auth === "none"
          ? { kind: "none" as const }
          : { kind: submitted.auth as "api-key" | "bearer", key: submitted.key };
    const payload: EngineConfigurationInput | EngineConfigurationUpdate =
      submitted.revision === undefined
        ? {
            id: submitted.id,
            engine: submitted.engine,
            name: submitted.name,
            model: submitted.model,
            baseUrl: submitted.baseUrl,
            ...(submitted.engine === "codex" ? { reasoningEffort: submitted.effort || undefined } : {}),
            authentication: authentication!,
          }
        : {
            id: submitted.id,
            engine: submitted.engine,
            ...casRevision(submitted.revision),
            name: submitted.name,
            model: submitted.model,
            baseUrl: chatgpt ? undefined : submitted.baseUrl || undefined,
            ...(submitted.engine === "codex" ? { reasoningEffort: submitted.effort || undefined } : {}),
            authentication,
            ...(scope ? { scope } : {}),
          };
    await this.operation(async () => {
      let result: EngineConfigurationSummary;
      try {
        result =
          "expectedRevision" in payload
            ? await this.bridge.updateEngineConfiguration(payload)
            : await this.bridge.createEngineConfiguration(payload);
        if (generation !== this.sourceGeneration)
          throw Error("原实例保存已返回，当前执行设备已变化；请核对原实例记录，不会写入当前编辑。");
        if (
          result.id !== (scope?.kind === "copy" ? scope.id : submitted.id) ||
          result.engine !== submitted.engine ||
          (scope?.kind === "copy" && (result.boundAgents?.length !== 1 || result.boundAgents[0]?.id !== scope.agentId))
        )
          throw Error("保存回执与原配置身份不一致。");
      } catch (error) {
        if (generation !== this.sourceGeneration || !knownRejection(error))
          this.update({ uncertain: payload, writeOriginInstanceId: originInstanceId, unknownChecked: false });
        else if ((error as { statusCode?: number }).statusCode === 409) {
          const values = await this.refresh();
          this.update({ latest: values.find((v) => v.id === submitted.id) });
        }
        throw error;
      }
      this.reads++;
      const previous = this.state.profiles.find((value) => value.id === result.id);
      this.update({
        profiles: [
          ...this.state.profiles.filter((value) => value.id !== result.id),
          previous && previous.revision > result.revision ? previous : result,
        ],
      });
      // Engine drafts allow typing during a save; merge only edits made after submission.
      const current = this.state.draft,
        base = edit(result);
      let saved = base;
      if (current.id === submitted.id && this.draftVersion !== version) {
        saved = { ...base };
        for (const field of ["name", "model", "baseUrl", "effort", "auth", "key"] as const)
          if (current[field] !== submitted[field]) Object.assign(saved, { [field]: current[field] });
      }
      if (current.id === submitted.id && current.key !== submitted.key) saved.auth = current.auth;
      if (current.id === submitted.id)
        this.update({
          draft: saved,
          latest: undefined,
          ...(scope?.kind === "copy" ? { drafts: this.withoutDraft(submitted.id), copyAgentId: undefined } : {}),
        });
      else this.update({ drafts: { ...this.state.drafts, [submitted.id]: base } });
      this.update({
        uncertain: undefined,
        notice:
          scope?.kind === "copy"
            ? "副本已保存并仅绑定所选 Agent，原配置保持不变。"
            : this.draftVersion === version
              ? undefined
              : "已保存提交时的配置，当前还有未保存修改。",
      });
      if (scope?.kind !== "copy" && this.draftVersion === version) onSaved?.();
      this.onChanged();
      await this.refresh();
    });
  }
  async remove() {
    if (intentBlocked(this.state.busy, this.locked())) return;
    const target = { id: this.state.draft.id, engine: this.state.draft.engine },
      generation = this.sourceGeneration,
      originInstanceId = this.sourceInstance;
    await this.operation(async () => {
      try {
        await this.bridge.deleteEngineConfiguration(target);
        if (generation !== this.sourceGeneration)
          throw Error("原实例删除已返回，当前执行设备已变化；请核对原实例记录，不会修改当前列表。");
      } catch (error) {
        if (generation !== this.sourceGeneration || !knownRejection(error))
          this.update({ unknownDelete: target, writeOriginInstanceId: originInstanceId, unknownChecked: false });
        throw error;
      }
      this.deletedIds.add(target.id);
      this.reads++;
      this.update({
        drafts: this.withoutDraft(target.id),
        profiles: this.state.profiles.filter((value) => value.id !== target.id),
        draft: fresh(target.engine),
        confirmDelete: false,
        notice: "配置已删除。",
      });
      this.onChanged();
      await this.refresh();
    });
  }
  async checkUnknown() {
    if (!this.state.uncertain && !this.state.unknownDelete) return;
    const generation = this.sourceGeneration;
    await this.operation(async () => {
      const values = await this.refresh();
      this.assertSourceGeneration(generation);
      const submitted = this.state.uncertain;
      if (submitted && "scope" in submitted && submitted.scope?.kind === "copy") {
        if (this.sourceInstance !== this.state.writeOriginInstanceId)
          throw Error("请回到原执行设备核对副本配置及 Agent 绑定。");
        const { id, agentId } = submitted.scope;
        const copy = values.find((profile) => profile.id === id);
        this.update({
          unknownChecked: true,
          notice: !copy
            ? "当前公开列表未找到原副本，本次核对未重发保存。"
            : copy.boundAgents?.some((agent) => agent.id === agentId)
              ? "已找到原副本，目标 Agent 当前绑定该副本。"
              : "已找到原副本，目标 Agent 当前未绑定该副本。可到 Agent 连接配置核对并重新选择。",
        });
        return;
      }
      this.update({
        unknownChecked: true,
        notice: `已读取当前实例 ${this.sourceInstance ?? "未标识"} 的公开列表；原操作属于 ${this.state.writeOriginInstanceId ?? "原执行设备"}。当前列表不能证明原实例的私密保存/删除结果，仅可明确放弃此编辑，不会撤销或重发。`,
      });
    });
  }
  finishUnknown() {
    if (!this.state.unknownChecked || this.state.busy) return;
    const id = this.state.uncertain?.id ?? this.state.unknownDelete?.id,
      current = this.state.profiles.find((v) => v.id === id);
    this.update({
      uncertain: undefined,
      unknownDelete: undefined,
      unknownChecked: false,
      confirmDelete: false,
      latest: undefined,
      drafts: this.withoutDraft(id),
      draft: current ? edit(current) : fresh(this.state.draft.engine),
      notice: "已结束本次未确认编辑；不代表原操作已撤销或未执行，请以当前配置为准。",
    });
    this.draftVersion++;
  }
  async confirmImport(auth = false) {
    if (this.state.busy) return;
    if (auth ? this.state.authImport?.unknown : this.state.importUnknown) {
      await this.checkImport(auth);
      return;
    }
    const intent = auth ? this.state.authImport : undefined,
      preview = auth ? intent?.preview : this.state.preview,
      engine = auth ? "codex" : this.state.importEngine;
    if (!preview?.supported) return;
    const generation = this.sourceGeneration,
      originInstanceId = this.sourceInstance;
    if (auth) this.update({ authImport: { ...intent!, originInstanceId } });
    else this.update({ importOriginInstanceId: originInstanceId });
    await this.operation(async () => {
      try {
        const value = auth
          ? await this.bridge.confirmChatgptAuthImport({ id: intent!.id, previewId: preview.id })
          : engine === "claude"
            ? await this.bridge.confirmClaudeImport(preview.id)
            : await this.bridge.confirmCodexImport(preview.id);
        if (generation !== this.sourceGeneration)
          throw Error("原导入已发送后执行设备发生变化，请回原设备核对确认记录；不会重发。");
        if (value.engine !== engine || (auth && value.id !== intent!.id)) throw Error("导入回执身份不一致。");
        await this.acceptImport(value, auth, generation);
      } catch (error) {
        const rejected = generation === this.sourceGeneration && knownRejection(error);
        if (auth)
          this.update({
            authImport: {
              ...intent!,
              originInstanceId,
              unknown: !rejected,
              ...(rejected ? { preview: undefined } : {}),
            },
          });
        else
          this.update({
            importUnknown: !rejected,
            importOriginInstanceId: originInstanceId,
            ...(!rejected ? { preview } : {}),
          });
        throw error;
      }
    });
  }
  private async acceptImport(value: EngineConfigurationSummary, auth: boolean, generation = this.sourceGeneration) {
    this.assertSourceGeneration(generation);
    try {
      await this.refresh();
    } catch (error) {
      this.assertSourceGeneration(generation);
      this.update({ error: errorMessage(error, "原导入已确认，暂时无法刷新当前配置列表。") });
    }
    this.assertSourceGeneration(generation);
    if (auth) this.update({ authImport: undefined });
    else
      this.update({
        preview: undefined,
        previewSource: undefined,
        importUnknown: false,
        tab: "manual",
        drafts: { ...this.state.drafts, [this.state.draft.id]: this.state.draft },
      });
    this.onChanged();
    const current = this.state.profiles.find((v) => v.id === value.id);
    if (auth) {
      const draft = this.state.draft;
      if (draft.id === value.id && current) {
        if (current.revision <= value.revision)
          this.update({ draft: { ...draft, revision: value.revision }, latest: undefined });
        else this.update({ latest: current });
      }
    } else if (current) this.update({ draft: edit(current), latest: undefined });
    this.update({
      notice: auth
        ? "已更新此配置的登录信息，后续新执行使用新凭据。待核对执行请先核对状态，不会自动重放。"
        : "已导入为应用独立配置。请在 Agent 配置中显式选择。",
    });
  }
  async checkImport(auth = false) {
    const intent = auth ? this.state.authImport : undefined,
      previewId = auth ? intent?.preview?.id : this.state.preview?.id;
    if (!previewId) return;
    const engine = auth ? "codex" : this.state.importEngine,
      generation = this.sourceGeneration;
    const origin = auth ? intent?.originInstanceId : this.state.importOriginInstanceId;
    await this.operation(async () => {
      this.assertSourceGeneration(generation);
      this.update({
        notice: `正在只读查询实例 ${this.sourceInstance ?? "当前执行设备"}；原确认属于 ${origin ?? "原执行设备"}，不会重新提交。`,
      });
      const receipt = await inspectIntent(
        {
          engine: engine as Engine,
          previewId,
          ...(auth ? { configurationId: intent!.id } : {}),
        },
        (original) => this.bridge.engineImportReceipt(original),
      );
      this.assertSourceGeneration(generation);
      if (
        receipt.engine !== engine ||
        receipt.previewId !== previewId ||
        (auth && receipt.configurationId !== intent!.id)
      )
        throw Error("原确认回执身份不一致。");
      this.update({ receipt });
      if (receipt.state === "not_found") {
        this.update({
          notice: `当前查询实例 ${this.sourceInstance ?? "当前执行设备"} 未查到原确认记录（原实例 ${origin ?? "原执行设备"}），不能认定未提交；不会重发。`,
        });
        return;
      }
      if (receipt.state === "deleted") {
        this.deletedIds.add(receipt.reference.id);
        this.reads++;
        this.update({
          drafts: this.withoutDraft(receipt.reference.id),
          profiles: this.state.profiles.filter((profile) => profile.id !== receipt.reference.id),
          ...(this.state.draft.id === receipt.reference.id
            ? { draft: fresh(receipt.engine), latest: undefined, confirmDelete: false }
            : {}),
          authImport: auth ? undefined : this.state.authImport,
          preview: auth ? this.state.preview : undefined,
          previewSource: auth ? this.state.previewSource : undefined,
          importUnknown: false,
          notice: "原导入已确认，配置已删除；不会重新导入。",
        });
        await this.refresh();
        return;
      }
      await this.acceptImport(receipt.configuration, auth, generation);
    });
  }
  abandonConfirmation() {
    if (this.state.busy) return;
    const auth = this.state.authImport,
      missing = auth && !this.state.profiles.some((profile) => profile.id === auth.id);
    this.update({
      authImport: undefined,
      preview: undefined,
      previewSource: undefined,
      importUnknown: false,
      ...(missing ? { draft: fresh() } : {}),
      notice: "已放弃此编辑，不撤销原提交；后续可继续只读核对原操作。",
    });
  }
  restoreConfirmation(operation: RemoteMutation) {
    if (intentBlocked(this.state.busy, this.locked()) || !operation.engineImport) return;
    const info = operation.engineImport,
      preview: EngineImportPreview = {
        id: info.previewId,
        supported: true,
        authentication: "unsupported",
        issues: [],
        exclusions: [],
      };
    if (info.configurationId) {
      const profile = this.state.profiles.find((value) => value.id === info.configurationId);
      const draft = profile
        ? edit(profile)
        : { ...fresh(), id: info.configurationId, name: "待核对登录配置", auth: "keep" as const };
      this.update({
        tab: "manual",
        drafts: { ...this.state.drafts, [this.state.draft.id]: this.state.draft },
        draft,
        authImport: { id: info.configurationId, revision: 0, preview, unknown: true },
      });
    } else
      this.update({ tab: "import", importEngine: info.engine, preview, previewSource: undefined, importUnknown: true });
  }
}
