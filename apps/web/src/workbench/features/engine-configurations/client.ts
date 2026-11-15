import { randomId } from "../../random-id";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type {
  EngineConfigurationSummary,
  EngineConfigurationInput,
  EngineConfigurationUpdate,
  EngineImportPreview,
  EngineImportReceipt,
  RemoteMutation,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type Engine = "codex" | "claude";
export type EngineConfigurationsBridge = Pick<
  DesktopBridge,
  | "engineConfigurations"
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
  auth: "keep" | "api-key" | "none";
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
export const knownRejection = (e: unknown) =>
  !!e &&
  typeof e === "object" &&
  "statusCode" in e &&
  typeof e.statusCode === "number" &&
  e.statusCode >= 400 &&
  e.statusCode < 500;
interface AuthImport {
  id: string;
  revision: number;
  path?: string;
  preview?: EngineImportPreview;
  unknown?: boolean;
}
interface State {
  profiles: EngineConfigurationSummary[];
  drafts: Record<string, Draft>;
  draft: Draft;
  tab: "manual" | "import";
  busy: boolean;
  error?: string;
  notice?: string;
  latest?: EngineConfigurationSummary;
  confirmDelete: boolean;
  uncertain?: EngineConfigurationInput | EngineConfigurationUpdate;
  unknownDelete?: { id: string; engine: Engine };
  unknownChecked: boolean;
  importEngine: Engine;
  importPaths: Partial<Record<Engine, string>>;
  authPath?: string;
  preview?: EngineImportPreview;
  authImport?: AuthImport;
  importUnknown: boolean;
  receipt?: EngineImportReceipt;
}
/** Drafts, original writes and confirmation proofs remain owned here after the view unmounts. */
export class EngineConfigurationsClient {
  private state: State = {
    profiles: [],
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
  private listeners = new Set<() => void>();
  private reads = 0;
  private draftVersion = 0;
  private deletedIds = new Set<string>();
  private withoutDraft(id?: string) {
    const drafts = { ...this.state.drafts };
    if (id) delete drafts[id];
    return drafts;
  }
  onChanged: () => void = () => {};
  constructor(readonly bridge: EngineConfigurationsBridge) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  patch<K extends keyof State>(key: K, value: State[K] | ((current: State[K]) => State[K])) {
    this.update({
      [key]: typeof value === "function" ? (value as (current: State[K]) => State[K])(this.state[key]) : value,
    });
    if (key === "draft") this.draftVersion++;
  }
  change(field: keyof Draft, value: string) {
    this.patch("draft", (v) => ({ ...v, [field]: value }));
    this.update({ notice: undefined });
  }
  select(profile?: EngineConfigurationSummary) {
    if (this.state.busy || this.locked()) return;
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
  async refresh() {
    const ticket = ++this.reads;
    const incoming = await this.bridge.engineConfigurations();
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
        ...(current.revision !== undefined && latest && latest.revision > current.revision ? { latest } : {}),
      });
    }
    return values;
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
  async save() {
    if (this.locked() || this.state.busy || this.state.latest) return;
    const submitted = { ...this.state.draft },
      version = this.draftVersion,
      chatgpt = this.state.profiles.find((v) => v.id === submitted.id)?.authentication === "chatgpt";
    const authentication =
      chatgpt || submitted.auth === "keep"
        ? undefined
        : submitted.auth === "none"
          ? { kind: "none" as const }
          : { kind: "api-key" as const, key: submitted.key };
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
            expectedRevision: submitted.revision,
            name: submitted.name,
            model: submitted.model,
            baseUrl: chatgpt ? undefined : submitted.baseUrl || undefined,
            ...(submitted.engine === "codex" ? { reasoningEffort: submitted.effort || undefined } : {}),
            authentication,
          };
    await this.operation(async () => {
      let result: EngineConfigurationSummary;
      try {
        result =
          "expectedRevision" in payload
            ? await this.bridge.updateEngineConfiguration(payload)
            : await this.bridge.createEngineConfiguration(payload);
        if (result.id !== submitted.id || result.engine !== submitted.engine)
          throw Error("保存回执与原配置身份不一致。");
      } catch (error) {
        if (!knownRejection(error)) this.update({ uncertain: payload, unknownChecked: false });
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
      const current = this.state.draft,
        base = edit(result);
      let saved = base;
      if (current.id === submitted.id && this.draftVersion !== version) {
        saved = { ...base };
        for (const field of ["name", "model", "baseUrl", "effort", "auth", "key"] as const)
          if (current[field] !== submitted[field]) Object.assign(saved, { [field]: current[field] });
      }
      if (current.id === submitted.id && current.key !== submitted.key) saved.auth = current.auth;
      if (current.id === submitted.id) this.update({ draft: saved, latest: undefined });
      else this.update({ drafts: { ...this.state.drafts, [submitted.id]: base } });
      this.update({
        uncertain: undefined,
        notice:
          this.draftVersion === version ? "已保存，下一轮执行使用新配置。" : "已保存提交时的配置，当前还有未保存修改。",
      });
      this.onChanged();
      await this.refresh();
    });
  }
  async remove() {
    if (this.locked() || this.state.busy) return;
    const target = { id: this.state.draft.id, engine: this.state.draft.engine };
    await this.operation(async () => {
      try {
        await this.bridge.deleteEngineConfiguration(target);
      } catch (error) {
        if (!knownRejection(error)) this.update({ unknownDelete: target, unknownChecked: false });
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
    await this.operation(async () => {
      await this.refresh();
      this.update({
        unknownChecked: true,
        notice: "已读取当前公开列表。私密保存结果不能由摘要推定，请人工核对后结束本次编辑。",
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
    await this.operation(async () => {
      try {
        const value = auth
          ? await this.bridge.confirmChatgptAuthImport({ id: intent!.id, previewId: preview.id })
          : engine === "claude"
            ? await this.bridge.confirmClaudeImport(preview.id)
            : await this.bridge.confirmCodexImport(preview.id);
        if (value.engine !== engine || (auth && value.id !== intent!.id)) throw Error("导入回执身份不一致。");
        await this.acceptImport(value, auth);
      } catch (error) {
        if (auth)
          this.update({
            authImport: {
              ...intent!,
              unknown: !knownRejection(error),
              ...(knownRejection(error) ? { preview: undefined } : {}),
            },
          });
        else this.update({ importUnknown: !knownRejection(error), ...(!knownRejection(error) ? { preview } : {}) });
        throw error;
      }
    });
  }
  private async acceptImport(value: EngineConfigurationSummary, auth: boolean) {
    if (auth) this.update({ authImport: undefined });
    else
      this.update({
        preview: undefined,
        importUnknown: false,
        tab: "manual",
        drafts: { ...this.state.drafts, [this.state.draft.id]: this.state.draft },
      });
    this.onChanged();
    try {
      await this.refresh();
    } catch (error) {
      this.update({ error: errorMessage(error, "原导入已确认，暂时无法刷新当前配置列表。") });
    }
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
    const engine = auth ? "codex" : this.state.importEngine;
    await this.operation(async () => {
      const receipt = await this.bridge.engineImportReceipt({
        engine,
        previewId,
        ...(auth ? { configurationId: intent!.id } : {}),
      });
      if (
        receipt.engine !== engine ||
        receipt.previewId !== previewId ||
        (auth && receipt.configurationId !== intent!.id)
      )
        throw Error("原确认回执身份不一致。");
      this.update({ receipt });
      if (receipt.state === "not_found") {
        this.update({ notice: "未查到原确认记录，不能据此认定未提交；请稍后只读核对。" });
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
          importUnknown: false,
          notice: "原导入已确认，配置已删除；不会重新导入。",
        });
        await this.refresh();
        return;
      }
      await this.acceptImport(receipt.configuration, auth);
    });
  }
  abandonConfirmation() {
    if (this.state.busy) return;
    const auth = this.state.authImport,
      missing = auth && !this.state.profiles.some((profile) => profile.id === auth.id);
    this.update({
      authImport: undefined,
      preview: undefined,
      importUnknown: false,
      ...(missing ? { draft: fresh() } : {}),
      notice: "已放弃此编辑，不撤销原提交；后续可继续只读核对原操作。",
    });
  }
  restoreConfirmation(operation: RemoteMutation) {
    if (this.locked() || this.state.busy || !operation.engineImport) return;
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
    } else this.update({ tab: "import", importEngine: info.engine, preview, importUnknown: true });
  }
}
