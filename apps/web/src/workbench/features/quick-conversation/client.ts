import { draftImageKey, imageFileData, type DraftImage } from "../conversation-images/draft";
import { conversationImageCountLimit, sameConversationImages, validKnowledgeReferences } from "@cwb/runtime-core";
import { absoluteReference, messageWithReferences, type PathReference } from "../path-references/paths";
import {
  sameInitialExecutionPreferences,
  sameFirstConversationPathReferences,
  type WorkspaceScope,
  validExecutionPreferences,
  validConversationModelId,
  type ExecutionPreferences,
} from "@cwb/runtime-core";
import type { DesktopBridge, DesktopState, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type {
  Conversation,
  ConversationStartInput,
  ConversationStartReceipt,
  Project,
  WorkbenchPreferences,
} from "@cwb/runtime-core";
import { randomId } from "../../random-id";
import { errorMessage } from "../../client";
import {
  IntentStore,
  archiveDraft,
  inspectIntent,
  intentBlocked,
  knownIntentRejection,
  retainDraft,
} from "../../store/intent-store";
interface FirstPathReference extends PathReference {
  relative: PathReference;
  scope: WorkspaceScope;
}
interface FirstPathCandidate extends FirstPathReference {
  current(): boolean;
}
export interface QuickDraft {
  key: string;
  originKey?: string;
  id: string;
  conversationId: string;
  executionId: string;
  agentId: string;
  initialAgentId: string;
  projectId?: string;
  sourceConversationId?: string;
  memberPrivate?: true;
  archiveReselection?: boolean;
  cwd?: string;
  manualCwd?: boolean;
  defaultCwd: string;
  preferencesRevision: number;
  text: string;
  paths?: readonly FirstPathReference[];
  images?: readonly Extract<DraftImage, { kind: "upload" }>[];
  initialExecutionPreferences?: ExecutionPreferences;
  candidateExecutionPreferences?: ExecutionPreferences;
  agentOptionsRequestId?: string;
  busy: boolean;
  picking: boolean;
  pending?: ConversationStartInput;
  pendingText?: string;
  pendingPathRoot?: string;
  receipt?: Extract<ConversationStartReceipt, { state: "accepted" }>;
  error?: string;
}
type ConfirmedStart = Pick<Extract<ConversationStartReceipt, { state: "accepted" }>, "conversation" | "execution">;
interface State {
  drafts: ReadonlyMap<string, QuickDraft>;
  confirmed: ReadonlyMap<string, ConfirmedStart>;
  messages: ReadonlyMap<string, string>;
  knowledgeReferences: ReadonlyMap<string, readonly string[]>;
  references: ReadonlyMap<string, readonly PathReference[]>;
  images: ReadonlyMap<string, readonly DraftImage[]>;
  archived: readonly { instanceId: string; draft: QuickDraft }[];
}
const initialState = (): State => ({
  drafts: new Map(),
  confirmed: new Map(),
  messages: new Map(),
  references: new Map(),
  knowledgeReferences: new Map(),
  images: new Map(),
  archived: [],
});

export class RejectedWorkerFirstPathStart extends Error {}

export class QuickConversationClient extends IntentStore<State> {
  protected state = initialState();
  private scopes = new Map<string, State>();
  private instance?: string;
  private generation = 0;
  private connectionGeneration?: number;
  private ready = false;
  private messageRevisions = new Map<string, Map<string, number>>();
  private directoryIntents = new Map<string, number>();
  private nextDirectoryIntent(key: string) {
    const intent = (this.directoryIntents.get(key) ?? 0) + 1;
    this.directoryIntents.set(key, intent);
    return intent;
  }
  get isReady() {
    return this.ready;
  }
  constructor(
    readonly bridge: Pick<
      DesktopBridge,
      "startConversation" | "conversationStartReceipt" | "chooseDirectory" | "agentEngineConfiguration"
    > &
      Partial<Pick<DesktopBridge, "uploadConversationImage" | "selectPrimarySource" | "searchFirstConversationPaths">>,
  ) {
    super();
  }
  private put(draft: QuickDraft) {
    this.update({ drafts: retainDraft(this.state.drafts, draft.key, draft) });
  }
  connect(state: DesktopState, connectionGeneration?: number) {
    const generationChanged = connectionGeneration !== undefined && connectionGeneration !== this.connectionGeneration;
    if (connectionGeneration !== undefined) this.connectionGeneration = connectionGeneration;
    const ready = state.status === "ready" && !!state.instanceId;
    const changed = !!state.instanceId && state.instanceId !== this.instance;
    const readinessChanged = ready !== this.ready;
    this.ready = ready;
    if (changed || readinessChanged || generationChanged) {
      this.generation++;
      const drafts = new Map(
        [...this.state.drafts].map(([key, d]) => [
          key,
          {
            ...d,
            busy: false,
            picking: false,
            paths: undefined,
            ...(d.pending ? { error: "执行来源或连接已改变，保留原首消息待核对，不会重发。" } : {}),
          },
        ]),
      );
      if (changed) {
        if (this.instance) this.scopes.set(this.instance, { ...this.state, drafts });
        this.instance = state.instanceId;
        const restored = this.scopes.get(this.instance!) ?? initialState();
        const archived = [...this.scopes]
          .filter(([instance]) => instance !== this.instance)
          .flatMap(([instanceId, value]) =>
            [...value.drafts.values()].filter((d) => !!d.pending).map((draft) => ({ instanceId, draft })),
          );
        this.update({ ...restored, archived });
      } else this.update({ drafts });
    }
  }
  get instanceId() {
    return this.instance;
  }
  resetInitial(key: string) {
    const draft = this.state.drafts.get(key);
    if (!draft || draft.busy || draft.pending || draft.receipt) return;
    this.put({ ...draft, candidateExecutionPreferences: draft.initialExecutionPreferences, error: undefined });
  }
  markAgentOptions(key: string, id: string) {
    const draft = this.state.drafts.get(key);
    if (draft && !draft.busy && !draft.pending && !draft.receipt) this.put({ ...draft, agentOptionsRequestId: id });
  }
  finishAgentOptions(key: string, id: string, accepted: boolean) {
    const draft = this.state.drafts.get(key);
    if (!draft || draft.agentOptionsRequestId !== id) return;
    this.put({
      ...draft,
      agentOptionsRequestId: undefined,
      ...(accepted ? { initialExecutionPreferences: undefined, candidateExecutionPreferences: undefined } : {}),
    });
  }
  changeInitialCandidate(key: string, patch: Partial<ExecutionPreferences>) {
    const d = this.state.drafts.get(key);
    if (!d || d.busy || d.pending || d.receipt) return;
    this.put({
      ...d,
      candidateExecutionPreferences: {
        ...(d.candidateExecutionPreferences ?? d.initialExecutionPreferences ?? { model: null, reasoningEffort: null }),
        ...patch,
      },
      error: undefined,
    });
  }
  applyInitial(key: string, engine: string) {
    const d = this.state.drafts.get(key);
    if (!d || d.busy || d.pending || d.receipt) return;
    const value = d.candidateExecutionPreferences ??
      d.initialExecutionPreferences ?? { model: null, reasoningEffort: null };
    if (
      !validExecutionPreferences(value) ||
      (value.model !== null && !validConversationModelId(engine, value.model)) ||
      (engine === "claude" && value.reasoningEffort !== null)
    ) {
      this.put({ ...d, error: "请检查当前 Agent 的模型/推理格式。" });
      return;
    }
    this.put({
      ...d,
      initialExecutionPreferences: { ...value },
      candidateExecutionPreferences: { ...value },
      error: undefined,
    });
  }
  private createDraft(
    input: Pick<
      QuickDraft,
      | "key"
      | "agentId"
      | "projectId"
      | "cwd"
      | "defaultCwd"
      | "preferencesRevision"
      | "sourceConversationId"
      | "manualCwd"
      | "memberPrivate"
    >,
  ) {
    this.put({
      ...input,
      id: randomId(),
      conversationId: randomId(),
      executionId: randomId(),
      initialAgentId: input.agentId,
      text: "",
      busy: false,
      picking: false,
    });
    return input.key;
  }
  beginPrivateInDirectory(agentId: string, cwd: string) {
    return this.createDraft({
      key: randomId(),
      agentId,
      cwd,
      defaultCwd: cwd,
      preferencesRevision: 0,
      manualCwd: true,
      memberPrivate: true,
    });
  }
  beginInDirectory(source: Conversation, cwd: string) {
    return this.createDraft({
      key: randomId(),
      sourceConversationId: source.id,
      agentId: source.agentId,
      projectId: source.projectId,
      defaultCwd: cwd,
      cwd,
      preferencesRevision: 0,
    });
  }
  begin(key: string, agentId: string, defaults: WorkbenchPreferences, project?: Project) {
    const existing = this.state.drafts.get(key);
    if (existing && !existing.receipt) {
      if (!existing.pending && !existing.busy) {
        if (project && existing.defaultCwd !== project.cwd)
          this.put({
            ...existing,
            defaultCwd: project.cwd,
            paths: existing.cwd !== undefined ? existing.paths : undefined,
          });
        else if (
          !project &&
          existing.defaultCwd === defaults.defaultCwd &&
          existing.preferencesRevision < defaults.revision
        )
          this.put({ ...existing, preferencesRevision: defaults.revision });
      }
      return key;
    }
    return this.createDraft({
      key,
      agentId,
      projectId: project?.id,
      defaultCwd: project?.cwd ?? defaults.defaultCwd,
      preferencesRevision: defaults.revision,
    });
  }

  close(key: string, confirmDiscard: () => boolean) {
    const draft = this.state.drafts.get(key);
    if (!draft || draft.busy || draft.pending || draft.agentOptionsRequestId || draft.picking || draft.receipt)
      return false;
    if (
      (draft.agentId !== draft.initialAgentId ||
        draft.text.trim() ||
        draft.images?.length ||
        draft.paths?.length ||
        (draft.cwd !== undefined && (!draft.memberPrivate || draft.cwd !== draft.defaultCwd)) ||
        draft.initialExecutionPreferences ||
        draft.candidateExecutionPreferences) &&
      !confirmDiscard()
    )
      return false;
    const drafts = new Map(this.state.drafts);
    drafts.delete(key);
    this.update({ drafts });
    return true;
  }
  observe(snapshot: RuntimeSnapshot | undefined) {
    if (!snapshot || !this.state.confirmed.size) return;
    const confirmed = new Map(this.state.confirmed);
    for (const conversation of snapshot.conversations) confirmed.delete(conversation.id);
    if (confirmed.size !== this.state.confirmed.size) this.update({ confirmed });
  }
  change(key: string, patch: Partial<Pick<QuickDraft, "text" | "agentId">>, reselectArchived = false) {
    const d = this.state.drafts.get(key);
    if (!d) return;
    if (
      patch.agentId !== undefined &&
      (d.busy ||
        d.pending ||
        d.agentOptionsRequestId ||
        (d.sourceConversationId && !d.archiveReselection && !reselectArchived))
    )
      return;
    this.put({
      ...d,
      ...patch,
      ...(reselectArchived && d.sourceConversationId && patch.agentId ? { archiveReselection: true } : {}),
    });
  }
  changeDirectory(key: string, cwd: string) {
    const draft = this.state.drafts.get(key);
    if (!this.ready || !draft || draft.picking || intentBlocked(draft.busy, draft.pending, draft.receipt)) return;
    if (draft.cwd === cwd) return;
    this.nextDirectoryIntent(key);
    this.put({ ...draft, cwd, manualCwd: true, paths: undefined, error: undefined });
  }
  restoreProjectDirectory(key: string) {
    const draft = this.state.drafts.get(key);
    if (
      draft?.projectId &&
      !draft.sourceConversationId &&
      draft.cwd !== undefined &&
      !draft.picking &&
      !intentBlocked(draft.busy, draft.pending, draft.receipt)
    ) {
      this.nextDirectoryIntent(key);
      this.put({ ...draft, cwd: undefined, manualCwd: undefined, paths: undefined, error: undefined });
    }
  }
  async reloadDefaults(key: string, read: () => Promise<WorkbenchPreferences | undefined>) {
    const draft = this.state.drafts.get(key);
    if (
      !this.ready ||
      !draft ||
      draft.busy ||
      draft.pending ||
      draft.receipt ||
      draft.picking ||
      draft.projectId ||
      draft.sourceConversationId
    )
      return;
    const generation = this.generation,
      intent = this.nextDirectoryIntent(key);
    const currentDraft = () => {
      const current = this.state.drafts.get(key);
      return this.ready &&
        generation === this.generation &&
        this.directoryIntents.get(key) === intent &&
        current?.id === draft.id &&
        !current.busy &&
        !current.pending &&
        !current.receipt &&
        !current.picking &&
        !current.projectId
        ? current
        : undefined;
    };
    try {
      const value = await read(),
        current = currentDraft();
      if (value && current)
        this.put({
          ...current,
          cwd: undefined,
          manualCwd: undefined,
          defaultCwd: value.defaultCwd,
          paths: undefined,
          preferencesRevision: value.revision,
        });
    } catch (error) {
      const current = currentDraft();
      if (current) this.put({ ...current, error: errorMessage(error, "无法读取默认目录，请重试。") });
    }
  }
  sourceDraftCount(instanceId: string) {
    const source = instanceId === this.instance ? this.state : this.scopes.get(instanceId);
    if (!source) return 0;
    const ids = new Set([
      ...source.messages.keys(),
      ...source.references.keys(),
      ...source.images.keys(),
      ...source.knowledgeReferences.keys(),
    ]);
    const existing = [...ids].filter((id) => this.hasSourceDraft(instanceId, id)).length;
    const first = [...source.drafts.values()].filter(
      (draft) =>
        !draft.originKey && !draft.receipt && (draft.text.trim() || draft.images?.length || draft.paths?.length),
    ).length;
    return existing + first;
  }
  hasSourceDraft(instanceId: string, conversationId: string) {
    const draft = this.messageDraft(instanceId, conversationId);
    return !!(draft.text.trim() || draft.references.length || draft.images.length || draft.knowledgeReferences.length);
  }
  messageDraft(instanceId: string, conversationId: string) {
    const source = instanceId === this.instance ? this.state : this.scopes.get(instanceId);
    return {
      text: source?.messages.get(conversationId) ?? "",
      references: source?.references.get(conversationId) ?? [],
      images: source?.images.get(conversationId) ?? [],
      knowledgeReferences: source?.knowledgeReferences.get(conversationId) ?? [],
      revision: this.messageRevisions.get(instanceId)?.get(conversationId) ?? 0,
    };
  }
  private editSourceDraft(
    instanceId: string,
    conversationId: string,
    text: string,
    references: readonly PathReference[],
    images = this.messageDraft(instanceId, conversationId).images,
    knowledgeReferences = this.messageDraft(instanceId, conversationId).knowledgeReferences,
  ) {
    const source = instanceId === this.instance ? this.state : this.scopes.get(instanceId);
    if (!source) return false;
    const revisions = this.messageRevisions.get(instanceId) ?? new Map<string, number>();
    revisions.set(conversationId, (revisions.get(conversationId) ?? 0) + 1);
    this.messageRevisions.set(instanceId, revisions);
    const patch = {
      messages: new Map(source.messages).set(conversationId, text),
      references: new Map(source.references).set(conversationId, references),
      images: new Map(source.images).set(conversationId, images),
      knowledgeReferences: new Map(source.knowledgeReferences).set(conversationId, knowledgeReferences),
    };
    if (instanceId === this.instance) this.update(patch);
    else this.scopes.set(instanceId, { ...source, ...patch });
    return true;
  }
  setSourceMessage(instanceId: string, conversationId: string, text: string) {
    return this.editSourceDraft(
      instanceId,
      conversationId,
      text,
      this.messageDraft(instanceId, conversationId).references,
    );
  }
  addSourceReference(instanceId: string, conversationId: string, reference: PathReference, text?: string) {
    const draft = this.messageDraft(instanceId, conversationId);
    const references = draft.references.some((value) => value.path === reference.path)
      ? draft.references
      : [...draft.references, reference];
    return this.editSourceDraft(instanceId, conversationId, text ?? draft.text, references);
  }
  removeSourceReference(instanceId: string, conversationId: string, path: string) {
    const { text, references } = this.messageDraft(instanceId, conversationId);
    return this.editSourceDraft(
      instanceId,
      conversationId,
      text,
      references.filter((value) => value.path !== path),
    );
  }
  addKnowledgeReference(instanceId: string, conversationId: string, path: string) {
    const draft = this.messageDraft(instanceId, conversationId);
    if (draft.knowledgeReferences.includes(path)) return true;
    const next = [...draft.knowledgeReferences, path];
    return (
      validKnowledgeReferences(next) &&
      this.editSourceDraft(instanceId, conversationId, draft.text, draft.references, draft.images, next)
    );
  }
  removeKnowledgeReference(instanceId: string, conversationId: string, path: string) {
    const draft = this.messageDraft(instanceId, conversationId);
    return this.editSourceDraft(
      instanceId,
      conversationId,
      draft.text,
      draft.references,
      draft.images,
      draft.knowledgeReferences.filter((value) => value !== path),
    );
  }
  clearSourceMessage(instanceId: string, conversationId: string, revision?: number) {
    if (revision !== undefined && this.messageDraft(instanceId, conversationId).revision !== revision) return false;
    return this.editSourceDraft(instanceId, conversationId, "", [], [], []);
  }
  restoreSourceImages(
    instanceId: string,
    conversationId: string,
    revision: number,
    text: string,
    images: readonly DraftImage[],
    knowledgeReferences: readonly string[] = [],
  ) {
    if (this.messageDraft(instanceId, conversationId).revision !== revision) return false;
    return this.editSourceDraft(instanceId, conversationId, text, [], images, knowledgeReferences);
  }
  addSourceImages(instanceId: string, conversationId: string, additions: readonly DraftImage[]) {
    const { text, references, images } = this.messageDraft(instanceId, conversationId);
    const all = [...images];
    for (const image of additions) {
      if (!all.some((value) => value.kind === image.kind && draftImageKey(value) === draftImageKey(image)))
        all.push(image);
    }
    if (all.length > conversationImageCountLimit) return false;
    return this.editSourceDraft(instanceId, conversationId, text, references, all);
  }
  removeSourceImage(instanceId: string, conversationId: string, index: number, asPath = false) {
    const { text, references, images } = this.messageDraft(instanceId, conversationId);
    const image = images[index];
    if (!image) return;
    const reference = asPath && image.kind === "workspace" ? image.reference : undefined;
    const next =
      reference && !references.some((value) => value.path === reference.path) ? [...references, reference] : references;
    this.editSourceDraft(
      instanceId,
      conversationId,
      text,
      next,
      images.filter((_, i) => i !== index),
    );
  }
  moveSourceImage(instanceId: string, conversationId: string, index: number, direction: -1 | 1) {
    const { text, references, images } = this.messageDraft(instanceId, conversationId);
    const from = images[index],
      to = images[index + direction];
    if (!from || !to) return;
    const next = [...images];
    next[index] = to;
    next[index + direction] = from;
    this.editSourceDraft(instanceId, conversationId, text, references, next);
  }
  updateSourceImageUpload(instanceId: string, conversationId: string, id: string, uploaded: boolean, error?: string) {
    const source = instanceId === this.instance ? this.state : this.scopes.get(instanceId);
    const images = source?.images.get(conversationId);
    if (!source || !images?.some((image) => image.kind === "upload" && image.id === id)) return;
    const patch = {
      images: new Map(source.images).set(
        conversationId,
        images.map((image) => (image.kind === "upload" && image.id === id ? { ...image, uploaded, error } : image)),
      ),
    };
    if (instanceId === this.instance) this.update(patch);
    else this.scopes.set(instanceId, { ...source, ...patch });
  }
  setMessage(conversationId: string, text: string) {
    if (this.instance) this.setSourceMessage(this.instance, conversationId, text);
    else this.update({ messages: new Map(this.state.messages).set(conversationId, text) });
  }
  addFirstImages(key: string, additions: readonly DraftImage[]) {
    const draft = this.state.drafts.get(key);
    if (
      !draft ||
      draft.busy ||
      draft.pending ||
      draft.receipt ||
      additions.some((image) => image.kind !== "upload") ||
      (draft.images?.length ?? 0) + additions.length > conversationImageCountLimit
    )
      return false;
    this.put({ ...draft, images: [...(draft.images ?? []), ...additions.filter((image) => image.kind === "upload")] });
    return true;
  }
  removeFirstImage(key: string, index: number) {
    const draft = this.state.drafts.get(key);
    if (!draft || draft.busy || draft.pending || draft.receipt) return;
    this.put({ ...draft, images: draft.images?.filter((_, i) => i !== index) });
  }
  moveFirstImage(key: string, index: number, direction: -1 | 1) {
    const draft = this.state.drafts.get(key);
    const from = draft?.images?.[index],
      to = draft?.images?.[index + direction];
    if (!draft || draft.busy || draft.pending || draft.receipt || !from || !to) return;
    const images = [...draft.images!];
    images[index] = to;
    images[index + direction] = from;
    this.put({ ...draft, images });
  }
  private async prepareFirstImages(key: string, original: QuickDraft, generation: number) {
    let failed = false;
    const current = () =>
      generation === this.generation && this.state.drafts.get(key)?.id === original.id
        ? this.state.drafts.get(key)
        : undefined;
    for (const image of original.images ?? []) {
      if (image.uploaded) continue;
      let error: string | undefined;
      try {
        if (!this.bridge.uploadConversationImage || !image.file) throw Error("客户端图片不可用。");
        const data = await imageFileData(image.file);
        if (!current()) return;
        const receipt = await this.bridge.uploadConversationImage({
          id: image.id,
          conversationId: original.conversationId,
          data,
          firstMessage: { requestId: original.id, executionId: original.executionId },
        });
        if (receipt.id !== image.id) throw Error("首消息图片回执身份不一致。");
      } catch (failure) {
        failed = true;
        error = errorMessage(failure, "图片上传失败。");
      }
      const draft = current();
      if (!draft) return;
      this.put({
        ...draft,
        images: draft.images?.map((item) => (item.id === image.id ? { ...item, uploaded: !error, error } : item)),
      });
    }
    const draft = current();
    if (!draft) return;
    if (failed || draft.text !== original.text) {
      this.put({
        ...draft,
        busy: false,
        error: failed ? "图片未全部就绪，尚未创建会话。再次发送仅重试未完成图片。" : "草稿已有修改，尚未创建会话。",
      });
      return;
    }
    return draft;
  }
  async searchPaths(key: string, query: string, isVisible: () => boolean) {
    const draft = this.state.drafts.get(key);
    const search = this.bridge.searchFirstConversationPaths;
    const generation = this.generation;
    const directoryIntent = this.directoryIntents.get(key);
    const path = draft?.cwd ?? draft?.defaultCwd;
    if (!this.ready || !draft || !search || !path?.trim()) throw Error("请先选择工作目录。");
    const current = () => {
      const value = this.state.drafts.get(key);
      return (
        this.ready &&
        generation === this.generation &&
        directoryIntent === this.directoryIntents.get(key) &&
        value?.id === draft.id &&
        (value.cwd ?? value.defaultCwd) === path &&
        !value.pending &&
        !value.busy &&
        !value.picking
      );
    };
    let cwd = path;
    if (draft.manualCwd && this.bridge.selectPrimarySource) {
      const selection = await this.bridge.selectPrimarySource({ purpose: "cwd", path });
      if (selection.instanceId !== this.instance || selection.purpose !== "cwd") throw Error("目录选择回执不匹配。");
      cwd = selection.path;
    }
    if (!current() || !isVisible()) throw Error("路径查找已失效。");
    const { id, conversationId, executionId } = draft;
    const result = await search({ id, conversationId, executionId, cwd, query });
    if (!current() || !isVisible() || result.scope.conversationId !== conversationId) throw Error("路径查找已失效。");
    return {
      partial: result.partial,
      entries: result.entries.flatMap((relative) => {
        const entry = absoluteReference(result.scope, relative);
        return entry ? [{ ...entry, relative, scope: result.scope, current: () => current() && isVisible() }] : [];
      }),
    };
  }
  addPath(key: string, entry: FirstPathCandidate, removeSuggestion: () => string | undefined) {
    const draft = this.state.drafts.get(key);
    if (!draft || !entry.current()) return;
    const { current: _current, ...reference } = entry;
    const existing = draft.paths?.[0]?.scope.scopeId === entry.scope.scopeId ? draft.paths : undefined;
    if ((existing?.length ?? 0) >= 40 && !existing?.some(({ path }) => path === entry.path)) {
      this.put({ ...draft, error: "一条消息最多可添加 40 个路径引用。" });
      return;
    }
    const value = removeSuggestion();
    if (value !== undefined)
      this.put({
        ...draft,
        text: value,
        paths: existing?.some(({ path }) => path === entry.path) ? existing : [...(existing ?? []), reference],
        error: undefined,
      });
  }
  removePath(key: string, path: string) {
    const draft = this.state.drafts.get(key);
    if (draft && !draft.busy && !draft.pending)
      this.put({ ...draft, paths: draft.paths?.filter((entry) => entry.path !== path) });
  }
  private accept(key: string, receipt: ConversationStartReceipt) {
    const d = this.state.drafts.get(key);
    if (!d?.pending) return;
    if (receipt.state !== "accepted") {
      this.put({ ...d, busy: false, error: "尚未查到原首消息回执；不能据此认定未提交，不会重发。" });
      return;
    }
    const expected = d.pending;
    const fields: Array<keyof ConversationStartInput> = [
      "id",
      "conversationId",
      "executionId",
      "agentId",
      "projectId",
      "cwd",
      "preferencesRevision",
      "input",
    ];
    if (
      fields.some((field) => expected[field] !== receipt.intent[field]) ||
      receipt.conversation.id !== expected.conversationId ||
      receipt.conversation.agentId !== expected.agentId ||
      receipt.execution.id !== expected.executionId ||
      receipt.execution.conversationId !== expected.conversationId ||
      receipt.execution.agentId !== expected.agentId ||
      (expected.pathReferences !== undefined &&
        (receipt.execution.input !== expected.input ||
          receipt.resolved.cwd !== d.pendingPathRoot ||
          receipt.conversation.cwd !== d.pendingPathRoot)) ||
      !sameFirstConversationPathReferences(expected.pathReferences, receipt.intent.pathReferences) ||
      !sameConversationImages(expected.images, receipt.intent.images) ||
      !sameConversationImages(expected.images, receipt.execution.images) ||
      !sameInitialExecutionPreferences(expected.initialExecutionPreferences, receipt.intent.initialExecutionPreferences)
    ) {
      this.put({ ...d, busy: false, error: "回执与原首消息意图不符，请核对原记录；不会重发。" });
      return;
    }
    const text = d.text === (d.pendingText ?? expected.input) ? "" : d.text;
    this.setMessage(receipt.conversation.id, text);
    this.update({
      drafts: retainDraft(this.state.drafts, d.key, {
        ...d,
        text,
        images: undefined,
        paths: undefined,
        pendingText: undefined,
        pendingPathRoot: undefined,
        busy: false,
        pending: undefined,
        receipt,
        error: undefined,
      }),
      confirmed: new Map(this.state.confirmed).set(receipt.conversation.id, {
        conversation: receipt.conversation,
        execution: receipt.execution,
      }),
    });
  }
  abandon(key: string) {
    const d = this.state.drafts.get(key);
    if (!d?.pending || d.busy) return;
    const archived = { ...d, key: `abandoned:${d.id}`, originKey: key };
    const next = {
      ...d,
      id: randomId(),
      conversationId: randomId(),
      executionId: randomId(),
      pending: undefined,
      receipt: undefined,
      error: undefined,
      text: d.text === (d.pendingText ?? d.pending.input) ? "" : d.text,
      pendingText: undefined,
      pendingPathRoot: undefined,
      paths: undefined,
      images: undefined,
    };
    this.update({ drafts: archiveDraft(this.state.drafts, archived.key, archived, key, next) });
  }
  async submit(key: string, engine?: string) {
    let d = this.state.drafts.get(key);
    if (
      !this.ready ||
      !d ||
      intentBlocked(d.busy, d.pending, d.receipt) ||
      !!d.agentOptionsRequestId ||
      d.picking ||
      !(d.cwd ?? d.defaultCwd).trim() ||
      (!d.text.trim() && !d.images?.length && !d.paths?.length) ||
      !d.agentId
    )
      return;
    if (
      d.initialExecutionPreferences !== undefined &&
      (!validExecutionPreferences(d.initialExecutionPreferences) ||
        (engine !== undefined &&
          ((d.initialExecutionPreferences.model !== null &&
            !validConversationModelId(engine, d.initialExecutionPreferences.model)) ||
            (engine === "claude" && d.initialExecutionPreferences.reasoningEffort !== null))))
    ) {
      this.put({ ...d, error: "首发模型/推理设置不适用于当前 Agent，请重新应用候选。" });
      return;
    }
    const generation = this.generation;
    if (d.manualCwd && d.cwd !== undefined && this.bridge.selectPrimarySource) {
      const original = d;
      this.put({ ...d, busy: true, error: undefined });
      try {
        const selected = await this.bridge.selectPrimarySource({ purpose: "cwd", path: d.cwd });
        const current = this.state.drafts.get(key);
        if (generation !== this.generation || current?.id !== original.id) return;
        if (selected.instanceId !== this.instance || selected.purpose !== "cwd")
          throw Error("目录选择回执不属于当前执行设备。");
        if (current.text !== original.text) {
          this.put({ ...current, busy: false, error: "草稿已有修改，尚未创建会话。" });
          return;
        }
        d = { ...current, cwd: selected.path };
        this.put(d);
      } catch (error) {
        const current = this.state.drafts.get(key);
        if (generation === this.generation && current?.id === original.id)
          this.put({ ...current, busy: false, error: errorMessage(error, "无法核对工作目录，请检查路径后重试。") });
        return;
      }
    }
    if (d.images?.length) {
      this.put({ ...d, busy: true, error: undefined });
      d = await this.prepareFirstImages(key, d, generation);
      if (!d) return;
    }
    const input: ConversationStartInput = {
      id: d.id,
      conversationId: d.conversationId,
      executionId: d.executionId,
      agentId: d.agentId,
      input: messageWithReferences(d.text, d.paths),
      ...(d.paths?.length
        ? { pathReferences: { scopeId: d.paths[0]!.scope.scopeId, entries: d.paths.map(({ relative }) => relative) } }
        : {}),
      ...(d.images?.length ? { images: d.images.map(({ id }) => ({ kind: "upload" as const, id })) } : {}),
      ...(d.initialExecutionPreferences === undefined
        ? {}
        : { initialExecutionPreferences: { ...d.initialExecutionPreferences } }),
      ...(d.projectId ? { projectId: d.projectId } : {}),
      ...(d.cwd !== undefined ? { cwd: d.cwd } : d.projectId ? {} : { preferencesRevision: d.preferencesRevision }),
    };
    this.put({
      ...d,
      pending: input,
      pendingText: d.text,
      pendingPathRoot: d.paths?.[0]?.scope.root,
      busy: true,
      error: undefined,
    });
    try {
      const receipt = await this.bridge.startConversation(input);
      if (generation === this.generation) this.accept(key, receipt);
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      if (error instanceof RejectedWorkerFirstPathStart && input.pathReferences) {
        this.put({
          ...current,
          id: randomId(),
          conversationId: randomId(),
          executionId: randomId(),
          busy: false,
          pending: undefined,
          pendingText: undefined,
          pendingPathRoot: undefined,
          paths: undefined,
          images: current.images?.map((image) => ({ ...image, id: randomId(), uploaded: false, error: undefined })),
          error: error.message,
        });
        return;
      }
      this.put({
        ...current,
        busy: false,
        pending: knownIntentRejection(error) ? undefined : input,
        error: errorMessage(error, "首消息提交结果未知，请只读核对原请求，不会自动重发。"),
      });
    }
  }
  async check(key: string) {
    const d = this.state.drafts.get(key);
    if (!this.ready || !d?.pending || d.busy) return;
    const generation = this.generation;
    this.put({ ...d, busy: true });
    try {
      const receipt = await inspectIntent(d.pending, (original) => this.bridge.conversationStartReceipt(original.id));
      if (generation === this.generation) this.accept(key, receipt);
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({ ...current, busy: false, error: errorMessage(error, "无法核对原首消息；保持锁定，不会重发。") });
    }
  }
  async chooseDirectory(key: string) {
    const d = this.state.drafts.get(key);
    if (!this.ready || !d || d.busy || d.pending || d.picking) return;
    const generation = this.generation;
    this.nextDirectoryIntent(key);
    this.put({ ...d, picking: true });
    try {
      const cwd = await this.bridge.chooseDirectory();
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({
        ...current,
        picking: false,
        ...(cwd ? { cwd, manualCwd: undefined, paths: undefined, error: undefined } : {}),
      });
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({ ...current, picking: false, error: errorMessage(error, "无法选择工作目录") });
    }
  }
}
export type QuickCreated = (conversation: Conversation) => void;
