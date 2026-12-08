import type { PathReference } from "../path-references/paths";
import {
  sameInitialExecutionPreferences,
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
  archiveReselection?: boolean;
  cwd?: string;
  defaultCwd: string;
  preferencesRevision: number;
  text: string;
  initialExecutionPreferences?: ExecutionPreferences;
  candidateExecutionPreferences?: ExecutionPreferences;
  busy: boolean;
  picking: boolean;
  pending?: ConversationStartInput;
  receipt?: Extract<ConversationStartReceipt, { state: "accepted" }>;
  error?: string;
}
type ConfirmedStart = Pick<Extract<ConversationStartReceipt, { state: "accepted" }>, "conversation" | "execution">;
interface State {
  drafts: ReadonlyMap<string, QuickDraft>;
  confirmed: ReadonlyMap<string, ConfirmedStart>;
  messages: ReadonlyMap<string, string>;
  references: ReadonlyMap<string, readonly PathReference[]>;
  archived: readonly { instanceId: string; draft: QuickDraft }[];
}
const initialState = (): State => ({
  drafts: new Map(),
  confirmed: new Map(),
  messages: new Map(),
  references: new Map(),
  archived: [],
});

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
    >,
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
      "key" | "agentId" | "projectId" | "cwd" | "defaultCwd" | "preferencesRevision" | "sourceConversationId"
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
        if (project && existing.defaultCwd !== project.cwd) this.put({ ...existing, defaultCwd: project.cwd });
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
    if (!draft || draft.busy || draft.pending || draft.picking) return false;
    if (
      (draft.agentId !== draft.initialAgentId ||
        draft.text.trim() ||
        draft.cwd ||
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
      (d.busy || d.pending || (d.sourceConversationId && !d.archiveReselection && !reselectArchived))
    )
      return;
    this.put({
      ...d,
      ...patch,
      ...(reselectArchived && d.sourceConversationId && patch.agentId ? { archiveReselection: true } : {}),
    });
  }
  restoreProjectDirectory(key: string) {
    const draft = this.state.drafts.get(key);
    if (
      draft?.projectId &&
      !draft.sourceConversationId &&
      draft.cwd &&
      !draft.picking &&
      !intentBlocked(draft.busy, draft.pending, draft.receipt)
    )
      this.put({ ...draft, cwd: undefined, error: undefined });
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
        this.put({ ...current, cwd: undefined, defaultCwd: value.defaultCwd, preferencesRevision: value.revision });
    } catch (error) {
      const current = currentDraft();
      if (current) this.put({ ...current, error: errorMessage(error, "无法读取默认目录，请重试。") });
    }
  }
  messageDraft(instanceId: string, conversationId: string) {
    const source = instanceId === this.instance ? this.state : this.scopes.get(instanceId);
    return {
      text: source?.messages.get(conversationId) ?? "",
      references: source?.references.get(conversationId) ?? [],
      revision: this.messageRevisions.get(instanceId)?.get(conversationId) ?? 0,
    };
  }
  private editSourceDraft(
    instanceId: string,
    conversationId: string,
    text: string,
    references: readonly PathReference[],
  ) {
    const source = instanceId === this.instance ? this.state : this.scopes.get(instanceId);
    if (!source) return false;
    const revisions = this.messageRevisions.get(instanceId) ?? new Map<string, number>();
    revisions.set(conversationId, (revisions.get(conversationId) ?? 0) + 1);
    this.messageRevisions.set(instanceId, revisions);
    const patch = {
      messages: new Map(source.messages).set(conversationId, text),
      references: new Map(source.references).set(conversationId, references),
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
  clearSourceMessage(instanceId: string, conversationId: string, revision?: number) {
    if (revision !== undefined && this.messageDraft(instanceId, conversationId).revision !== revision) return false;
    return this.editSourceDraft(instanceId, conversationId, "", []);
  }
  setMessage(conversationId: string, text: string) {
    if (this.instance) this.setSourceMessage(this.instance, conversationId, text);
    else this.update({ messages: new Map(this.state.messages).set(conversationId, text) });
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
      !sameInitialExecutionPreferences(expected.initialExecutionPreferences, receipt.intent.initialExecutionPreferences)
    ) {
      this.put({ ...d, busy: false, error: "回执与原首消息意图不符，请核对原记录；不会重发。" });
      return;
    }
    const text = d.text === expected.input ? "" : d.text;
    this.setMessage(receipt.conversation.id, text);
    this.update({
      drafts: retainDraft(this.state.drafts, d.key, {
        ...d,
        text,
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
      text: d.text === d.pending.input ? "" : d.text,
    };
    this.update({ drafts: archiveDraft(this.state.drafts, archived.key, archived, key, next) });
  }
  async submit(key: string, engine?: string) {
    const d = this.state.drafts.get(key);
    if (!this.ready || !d || intentBlocked(d.busy, d.pending, d.receipt) || d.picking || !d.text.trim() || !d.agentId)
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
    const input: ConversationStartInput = {
      id: d.id,
      conversationId: d.conversationId,
      executionId: d.executionId,
      agentId: d.agentId,
      input: d.text,
      ...(d.initialExecutionPreferences === undefined
        ? {}
        : { initialExecutionPreferences: { ...d.initialExecutionPreferences } }),
      ...(d.projectId ? { projectId: d.projectId } : {}),
      ...(d.cwd ? { cwd: d.cwd } : d.projectId ? {} : { preferencesRevision: d.preferencesRevision }),
    };
    const generation = this.generation;
    this.put({ ...d, pending: input, busy: true, error: undefined });
    try {
      const receipt = await this.bridge.startConversation(input);
      if (generation === this.generation) this.accept(key, receipt);
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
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
      this.put({ ...current, picking: false, ...(cwd ? { cwd } : {}) });
    } catch (error) {
      if (generation !== this.generation) return;
      const current = this.state.drafts.get(key)!;
      this.put({ ...current, picking: false, error: errorMessage(error, "无法选择工作目录") });
    }
  }
}
export type QuickCreated = (conversation: Conversation) => void;
