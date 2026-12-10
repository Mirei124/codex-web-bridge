import type { AgentDocuments, DesktopBridge } from "@cwb/desktop-contracts";
import { parseAgentMemorySettings, type AgentDocument, type AgentDocumentField } from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type AgentDocumentsBridge = Pick<DesktopBridge, "agentDocuments" | "saveAgentDocument">;
export interface AgentDocumentDraft {
  baseline: AgentDocument;
  draft: string;
  latest?: AgentDocument;
  saving: boolean;
  submitted?: { text: string; expectedHash: string };
  error?: string;
  notice?: string;
}
interface State {
  documents: ReadonlyMap<string, AgentDocuments>;
  drafts: ReadonlyMap<string, AgentDocumentDraft>;
  loading: ReadonlySet<string>;
  errors: ReadonlyMap<string, string>;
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
  private state: State = { documents: new Map(), drafts: new Map(), loading: new Set(), errors: new Map() };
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
  async load(agentId: string): Promise<void> {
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
  async save(agentId: string, field: AgentDocumentField): Promise<void> {
    const initial = this.draft(agentId, field);
    if (!initial || initial.saving || initial.submitted || initial.latest || initial.draft === initial.baseline.text)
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
