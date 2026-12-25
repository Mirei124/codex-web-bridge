import type { AgentDocuments, DesktopBridge } from "@cwb/desktop-contracts";
import {
  parseAgentMemorySettings,
  type AgentDocument,
  type AgentDocumentField,
  type AgentMemoryUndoInput,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type AgentDocumentsBridge = Pick<DesktopBridge, "agentDocuments" | "saveAgentDocument"> &
  Partial<Pick<DesktopBridge, "undoAgentMemory">>;
export interface AgentDocumentDraft {
  baseline: AgentDocument;
  draft: string;
  latest?: AgentDocument;
  saving: boolean;
  submitted?: { text: string; expectedHash: string };
  error?: string;
  notice?: string;
}
interface UndoState {
  id: string;
  busy?: boolean;
  unknown?: boolean;
  applied?: boolean;
  error?: string;
  notice?: string;
}
interface State {
  documents: ReadonlyMap<string, AgentDocuments>;
  drafts: ReadonlyMap<string, AgentDocumentDraft>;
  loading: ReadonlySet<string>;
  errors: ReadonlyMap<string, string>;
  undo: ReadonlyMap<string, UndoState>;
}
const knownRejection = (e: unknown) =>
  !!e &&
  typeof e === "object" &&
  "statusCode" in e &&
  typeof e.statusCode === "number" &&
  e.statusCode >= 400 &&
  e.statusCode < 500;
const fields = ["prompt", "memory", "memory-settings"] as const;
const key = (agentId: string, field: AgentDocumentField) => `${agentId}:${field}`;
/** Owns each field's drafts and original submission independently of mounted editor components. */
export class AgentDocumentsClient {
  private state: State = {
    documents: new Map(),
    drafts: new Map(),
    loading: new Set(),
    errors: new Map(),
    undo: new Map(),
  };
  private listeners = new Set<() => void>();
  private reads = new Map<string, number>();
  private versions = new Map<string, number>();
  constructor(private readonly bridge: AgentDocumentsBridge) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  private put(agentId: string, field: AgentDocumentField, value: AgentDocumentDraft) {
    const drafts = new Map(this.state.drafts);
    drafts.set(key(agentId, field), value);
    this.set({ drafts });
  }
  draft(agentId: string, field: AgentDocumentField) {
    return this.state.drafts.get(key(agentId, field));
  }
  private bump(agentId: string, field: AgentDocumentField) {
    const id = key(agentId, field);
    this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
  }
  edit(agentId: string, field: AgentDocumentField, text: string) {
    const current = this.draft(agentId, field);
    if (current) this.put(agentId, field, { ...current, draft: text, error: undefined, notice: undefined });
  }
  useLatest(agentId: string, field: AgentDocumentField, keepDraft: boolean) {
    const current = this.draft(agentId, field);
    if (!current?.latest || current.saving) return;
    this.bump(agentId, field);
    this.put(agentId, field, {
      ...current,
      baseline: current.latest,
      draft: keepDraft ? current.draft : current.latest.text,
      latest: undefined,
      submitted: undefined,
      error: undefined,
      notice: keepDraft ? "已保留草稿，请核对后保存。" : "已采用当前文件内容。",
    });
  }
  async load(agentId: string, reconcileUndo = false): Promise<void> {
    const ticket = (this.reads.get(agentId) ?? 0) + 1;
    this.reads.set(agentId, ticket);
    const captured = fields.map((field) => this.versions.get(key(agentId, field)) ?? 0),
      loading = new Set(this.state.loading);
    loading.add(agentId);
    this.set({ loading });
    try {
      const value = await this.bridge.agentDocuments(agentId);
      if (
        value.agentId !== agentId ||
        value.prompt.field !== "prompt" ||
        value.memory.field !== "memory" ||
        (value["memory-settings"] && value["memory-settings"].field !== "memory-settings")
      )
        throw Error("Agent文档响应身份不一致。");
      if (value["memory-settings"]) parseAgentMemorySettings(value["memory-settings"].text);
      if (this.reads.get(agentId) !== ticket) return;
      const previous = this.state.documents.get(agentId),
        documents = new Map(this.state.documents),
        merged = { ...value };
      fields.forEach((field, index) => {
        const current = this.draft(agentId, field),
          fresh = value[field];
        if (!fresh) return;
        if (captured[index] !== (this.versions.get(key(agentId, field)) ?? 0) || current?.saving) {
          const prior = previous?.[field];
          if (prior) merged[field] = prior;
          return;
        }
        if (!current) this.put(agentId, field, { baseline: fresh, draft: fresh.text, saving: false });
        else if (current.submitted) {
          if (fresh.text === current.submitted.text)
            this.put(agentId, field, {
              ...current,
              baseline: fresh,
              latest: undefined,
              submitted: undefined,
              error: undefined,
              notice: current.draft === fresh.text ? "已读取并确认原提交内容。" : "已确认原提交，当前还有未保存修改。",
            });
          else
            this.put(agentId, field, {
              ...current,
              latest: fresh,
              notice: "原提交仍待核对，请比较当前文件后明确选择；未重新发送。",
            });
        } else if (fresh.hash === current.baseline.hash) this.put(agentId, field, { ...current, latest: undefined });
        else if (current.draft === fresh.text || current.draft === current.baseline.text)
          this.put(agentId, field, {
            ...current,
            baseline: fresh,
            draft: fresh.text,
            latest: undefined,
            error: undefined,
          });
        else this.put(agentId, field, { ...current, latest: fresh });
      });
      documents.set(agentId, merged);
      const errors = new Map(this.state.errors);
      errors.delete(agentId);
      this.set({ documents, errors });
      const undo = this.state.undo.get(agentId);
      if (reconcileUndo && undo?.unknown && !undo.busy) {
        this.putUndo(agentId, {
          id: undo.id,
          notice: value.memoryUndo?.some(({ id }) => id === undo.id)
            ? "已读取最新记录。请核对该条记忆后再决定是否撤销。"
            : "原撤销记录不再可用，请查看当前文件。",
        });
      }
    } catch (error) {
      if (this.reads.get(agentId) === ticket) {
        const errors = new Map(this.state.errors);
        errors.set(agentId, errorMessage(error, "无法读取Agent文件，请重新读取核对。"));
        this.set({ errors });
      }
    } finally {
      if (this.reads.get(agentId) === ticket) {
        const loading = new Set(this.state.loading);
        loading.delete(agentId);
        this.set({ loading });
      }
    }
  }
  private putUndo(agentId: string, change: UndoState) {
    const undo = new Map(this.state.undo);
    undo.set(agentId, change);
    this.set({ undo });
  }
  async undoMemory(agentId: string, input: AgentMemoryUndoInput) {
    const undo = this.state.undo.get(agentId);
    const draft = this.draft(agentId, "memory");
    if (
      !this.bridge.undoAgentMemory ||
      undo?.busy ||
      undo?.unknown ||
      (undo?.applied && undo.id === input.id) ||
      !draft ||
      draft.saving ||
      draft.submitted ||
      draft.latest ||
      draft.draft !== draft.baseline.text ||
      !this.state.documents.get(agentId)?.memoryUndo?.some(({ id, key }) => id === input.id && key === input.key)
    )
      return;
    this.bump(agentId, "memory");
    this.putUndo(agentId, { id: input.id, busy: true });
    try {
      const result = await this.bridge.undoAgentMemory({ agentId, id: input.id, key: input.key });
      if (result.state !== "applied" || result.id !== input.id || result.key !== input.key)
        throw Error("记忆撤销回执身份不一致。");
      this.putUndo(agentId, { id: input.id, busy: true, applied: true, notice: "已撤销这一条记忆。" });
    } catch (error) {
      const rejected = knownRejection(error);
      this.putUndo(agentId, {
        id: input.id,
        busy: true,
        unknown: !rejected,
        error: rejected ? "无法撤销，请核对最新文件与上一版。" : "撤销结果未确认，请只读核对；不会自动重发。",
      });
    }
    await this.load(agentId);
    const latest = this.state.undo.get(agentId);
    if (latest?.id === input.id) this.putUndo(agentId, { ...latest, busy: false });
  }
  async save(agentId: string, field: AgentDocumentField): Promise<void> {
    const initial = this.draft(agentId, field);
    if (
      !initial ||
      initial.saving ||
      initial.submitted ||
      initial.latest ||
      initial.draft === initial.baseline.text ||
      (field === "memory" && this.state.undo.get(agentId)?.busy)
    )
      return;
    const submitted = { text: initial.draft, expectedHash: initial.baseline.hash };
    this.bump(agentId, field);
    this.put(agentId, field, { ...initial, saving: true, error: undefined, notice: undefined });
    try {
      const result = await this.bridge.saveAgentDocument({ agentId, field, ...submitted });
      if (result.field !== field || result.text !== submitted.text) throw Error("保存回执与原提交不一致，请只读核对。");
      this.bump(agentId, field);
      const current = this.draft(agentId, field)!;
      this.put(agentId, field, {
        ...current,
        baseline: result,
        saving: false,
        submitted: undefined,
        latest: undefined,
        error: undefined,
        notice: current.draft === submitted.text ? "已保存。" : "已保存提交时的内容，当前还有未保存修改。",
      });
      const existing = this.state.documents.get(agentId);
      if (existing) {
        const documents = new Map(this.state.documents);
        documents.set(agentId, { ...existing, [field]: result });
        this.set({ documents });
      }
    } catch (error) {
      this.bump(agentId, field);
      const current = this.draft(agentId, field)!;
      this.put(agentId, field, {
        ...current,
        saving: false,
        submitted: knownRejection(error) ? undefined : submitted,
        error: errorMessage(error, "保存结果未确认，请只读核对。"),
      });
      await this.load(agentId);
    }
  }
}
