import { randomId } from "../../random-id";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import {
  knowledgeFolder,
  isKnowledgePins,
  knowledgePinFilterKeys,
  type KnowledgePinFilters,
  sameKnowledgePins,
  isKnowledgeHistoryRead,
  type KnowledgeHistoryRequest,
  type KnowledgeDocument,
  type KnowledgeList,
  type KnowledgePins,
  type KnowledgePinUpdate,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type KnowledgeBridge = Pick<
  DesktopBridge,
  | "knowledgeHistory"
  | "knowledgeList"
  | "knowledgeDocument"
  | "saveKnowledgeDocument"
  | "createKnowledgeDocument"
  | "pinKnowledgeDocument"
>;
const knownRejection = (error: unknown) =>
  !!error &&
  typeof error === "object" &&
  "statusCode" in error &&
  typeof error.statusCode === "number" &&
  error.statusCode >= 400 &&
  error.statusCode < 500;
/** The client has recorded a write whose outcome must be verified at its original source. */
export class KnowledgeHistoryOutcomeUnknown extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause, "原操作结果未知，请只读核对。"), { cause });
  }
}
export interface KnowledgeDraft {
  submitted?: { text: string; expectedHash?: string };
  id: string;
  base?: KnowledgeDocument;
  pins?: KnowledgePins;
  text: string;
  latest?: KnowledgeDocument;
  mode: "read" | "edit" | "preview" | "split";
  saving: boolean;
  error?: string;
  notice?: string;
}
type HistoryCheck = { source: "history" | "trash"; action: "move" | "delete" | "restore" | "purge" | "clear" };

export interface KnowledgeState {
  listing?: KnowledgeList;
  query: string;
  searchDraft: string;
  offset: number;
  folder: string;
  pinFilters?: KnowledgePinFilters;
  match?: { id: string; query: string };
  selectedId?: string;
  drafts: ReadonlyMap<string, KnowledgeDraft>;
  unknownHistory: ReadonlyMap<string, HistoryCheck>;
  loadingList: boolean;
  loadingDocument: boolean;
  error?: string;
  documentError?: string;
}
/** Page-independent draft ownership; readonly responses are generation-fenced, saves keep their fixed IDs. */
export class KnowledgeClient {
  private state: KnowledgeState = {
    query: "",
    searchDraft: "",
    offset: 0,
    folder: "",
    drafts: new Map(),
    unknownHistory: new Map(),
    loadingList: false,
    loadingDocument: false,
  };
  private listeners = new Set<() => void>();
  private active = false;
  private beforeSearch?: { id?: string; offset: number };
  private listGeneration = 0;
  private lifecycle = 0;
  private loads = new Map<string, number>();
  private trashKeys = new Set<string>();
  private trashRevision = 0;
  constructor(private readonly bridge: KnowledgeBridge) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  start = () => {
    this.active = true;
    const lifecycle = ++this.lifecycle;
    void this.refresh("background");
    return () => {
      if (lifecycle !== this.lifecycle) return;
      this.active = false;
      this.lifecycle++;
      this.listGeneration++;
      this.set({ loadingList: false, loadingDocument: false });
    };
  };
  async refresh(mode: "manual" | "background" = "manual") {
    if (!this.active) return;
    await Promise.all([
      this.refreshList(),
      this.state.selectedId &&
      (this.state.drafts.get(this.state.selectedId)?.base || this.state.drafts.get(this.state.selectedId)?.submitted)
        ? this.load(this.state.selectedId, mode)
        : Promise.resolve(),
    ]);
  }
  setSearchDraft(text: string) {
    this.set({ searchDraft: text });
    if (!text && this.state.query) this.search();
  }
  search() {
    const query = this.state.searchDraft.trim();
    if (!query) {
      if (!this.state.query) return;
      const prior = this.beforeSearch;
      this.beforeSearch = undefined;
      this.set({ searchDraft: "", query: "", offset: prior?.offset ?? 0, match: undefined, listing: undefined });
      this.selectFolderDocument(prior?.id);
    } else {
      if (!this.state.query) this.beforeSearch = { id: this.state.selectedId, offset: this.state.offset };
      this.set({ query, offset: 0, match: undefined, listing: undefined });
    }
    void this.refreshList();
  }
  clearSearch() {
    this.set({ searchDraft: "" });
    this.search();
  }
  filterPins(pinFilters?: KnowledgePinFilters) {
    if (this.beforeSearch) this.beforeSearch = { ...this.beforeSearch, offset: 0 };
    const filtered = pinFilters && knowledgePinFilterKeys.some((key) => pinFilters[key] !== undefined);
    this.set({ pinFilters: filtered ? pinFilters : undefined, offset: 0, match: undefined, listing: undefined });
    void this.refreshList();
  }
  openFolder(folder: string) {
    this.beforeSearch = undefined;
    this.set({
      folder,
      pinFilters: undefined,
      query: "",
      searchDraft: "",
      offset: 0,
      match: undefined,
      listing: undefined,
    });
    this.selectFolderDocument(
      knowledgeFolder(this.state.selectedId ?? "") === folder ? this.state.selectedId : undefined,
    );
    void this.refreshList();
  }
  private selectFolderDocument(id?: string) {
    if (id) this.select(id);
    else this.set({ selectedId: undefined, loadingDocument: false, documentError: undefined });
  }
  page(offset: number) {
    this.set({ offset: Math.max(0, offset) });
    void this.refreshList();
  }
  select(id: string, query?: string) {
    this.set({
      selectedId: id,
      match: query ? { id, query } : undefined,
      loadingDocument: false,
      documentError: undefined,
    });
    const draft = this.state.drafts.get(id);
    if (query && draft) this.put({ ...draft, mode: "read" });
    if (!this.state.drafts.has(id) || this.state.drafts.get(id)?.base || this.state.drafts.get(id)?.submitted)
      void this.load(id);
  }
  createDraft() {
    const id = this.state.folder ? `${this.state.folder}/${randomId()}` : randomId();
    this.put({ id, text: "# 新文档\n\n", mode: "edit", saving: false });
    this.set({ selectedId: id, match: undefined, loadingDocument: false, documentError: undefined });
  }
  edit(text: string) {
    const draft = this.selected();
    if (draft) this.put({ ...draft, text, notice: undefined, error: undefined });
  }
  mode(mode: KnowledgeDraft["mode"]) {
    const draft = this.selected();
    if (draft) this.put({ ...draft, mode });
  }
  useLatest(keepDraft: boolean) {
    const draft = this.selected();
    if (draft?.latest)
      this.put({
        ...draft,
        base: draft.latest,
        text: keepDraft ? draft.text : draft.latest.text,
        latest: undefined,
        submitted: undefined,
        error: undefined,
        notice: undefined,
      });
  }
  async history(input: KnowledgeHistoryRequest) {
    const lifecycle = this.lifecycle;
    const editing = !isKnowledgeHistoryRead(input) && "key" in input;
    const key = "key" in input ? input.key : undefined;
    const unknownAtStart = this.state.unknownHistory;
    const wasInTrash = !!key && this.trashKeys.has(key);
    const trashRead = input.action === "trash" ? ++this.trashRevision : undefined;
    if (editing && key && unknownAtStart.has(key)) throw Error("上次操作结果未确认，请先读取版本或回收站核对。");
    let result;
    try {
      result = await this.bridge.knowledgeHistory(input);
    } catch (error) {
      if (
        editing &&
        key &&
        !knownRejection(error) &&
        !(error && typeof error === "object" && "beforeDispatch" in error && error.beforeDispatch)
      ) {
        const unknownHistory = new Map(this.state.unknownHistory);
        unknownHistory.set(key, {
          source:
            input.action === "delete" || input.action === "purge" || (input.action === "restore" && wasInTrash)
              ? "trash"
              : "history",
          action: input.action,
        });
        this.set({ unknownHistory });
        throw new KnowledgeHistoryOutcomeUnknown(error);
      }
      throw error;
    }
    // Only a successful read started after the particular unknown write can clear its lock.
    if (input.action === "history" && Array.isArray(result.history)) {
      const pending = unknownAtStart.get(input.key);
      if (pending?.source === "history" && this.state.unknownHistory.get(input.key) === pending) {
        const unknownHistory = new Map(this.state.unknownHistory);
        unknownHistory.delete(input.key);
        this.set({ unknownHistory });
        const selected = this.selected();
        if (selected?.base?.historyKey === input.key) await this.load(selected.id);
      }
    }
    if (input.action === "trash" && Array.isArray(result.trash)) {
      if (trashRead === this.trashRevision) this.trashKeys = new Set(result.trash.map(({ key }) => key));
      const unknownHistory = new Map(this.state.unknownHistory);
      for (const [key, pending] of unknownAtStart)
        if (pending.source === "trash" && unknownHistory.get(key) === pending) unknownHistory.delete(key);
      if (unknownHistory.size !== this.state.unknownHistory.size) this.set({ unknownHistory });
    }
    if (editing && key) {
      if (input.action === "delete") {
        ++this.trashRevision;
        this.trashKeys.add(key);
      } else if (input.action === "purge" || result.document) {
        ++this.trashRevision;
        this.trashKeys.delete(key);
      }
    }
    if (!isKnowledgeHistoryRead(input) && this.active && lifecycle === this.lifecycle) {
      const document = result.document;
      const previous =
        "key" in input
          ? [...this.state.drafts.values()].find((draft) => draft.base?.historyKey === input.key)
          : undefined;
      if (input.action === "delete" || document) {
        const drafts = new Map(this.state.drafts);
        if (previous?.base && previous.text === previous.base.text && !previous.submitted) drafts.delete(previous.id);
        const existing = document && drafts.get(document.id);
        if (document && !existing)
          drafts.set(document.id, {
            id: document.id,
            base: document,
            text: document.text,
            saving: false,
            mode: "read",
          });
        if (document) {
          this.openFolder(knowledgeFolder(document.id));
          this.set({ drafts, selectedId: document.id, documentError: undefined });
          if (existing) void this.load(document.id);
        } else this.set({ drafts, selectedId: undefined, documentError: undefined });
      }
      await this.refresh("background");
    }
    return result;
  }
  async savePins(input: KnowledgePinUpdate) {
    const { id, ...pins } = await this.bridge.pinKnowledgeDocument(input);
    if (
      id !== input.id ||
      !isKnowledgePins(pins) ||
      !sameKnowledgePins(pins, input) ||
      ![input.expectedRevision, input.expectedRevision + 1].includes(pins.revision)
    )
      throw Error("固定关系回执不一致，请重新读取。");
    this.rememberPins(id, pins);
    if (this.state.selectedId === id) await this.load(id);
    return pins;
  }
  async readPins(id: string) {
    const document = await this.bridge.knowledgeDocument(id);
    if (document.id !== id || !isKnowledgePins(document.pins)) throw Error("无法读取该文档的固定关系。");
    return this.rememberPins(id, document.pins);
  }
  private rememberPins(id: string, pins: KnowledgePins) {
    const draft = this.state.drafts.get(id);
    const current = draft?.pins ?? draft?.base?.pins;
    if (current && current.revision >= pins.revision) return current;
    if (draft) this.put({ ...draft, pins });
    return pins;
  }
  async reconcile() {
    const id = this.state.selectedId;
    if (id) await this.load(id, "after-save");
  }
  abandonUnknown() {
    const draft = this.selected();
    if (!draft?.submitted || draft.saving) return;
    const drafts = new Map(this.state.drafts);
    drafts.delete(draft.id);
    this.set({ drafts, selectedId: undefined, documentError: undefined, loadingDocument: false });
    this.loads.set(draft.id, (this.loads.get(draft.id) ?? 0) + 1);
  }
  async save(): Promise<void> {
    const draft = this.selected();
    if (!draft || draft.saving || draft.submitted || draft.latest || (draft.base && draft.text === draft.base.text))
      return;
    const { id, text } = draft;
    this.loads.set(id, (this.loads.get(id) ?? 0) + 1);
    this.set({ loadingDocument: false });
    this.put({ ...draft, saving: true, error: undefined, notice: undefined });
    try {
      const result = draft.base
        ? await this.bridge.saveKnowledgeDocument({ id, expectedHash: draft.base.hash, text })
        : await this.bridge.createKnowledgeDocument({ id, text });
      if (result.id !== id || result.text !== text) throw Error("保存回执与提交正文不一致，请只读核对。");
      this.loads.set(id, (this.loads.get(id) ?? 0) + 1);
      if (this.state.selectedId === id) this.set({ loadingDocument: false });
      const current = this.state.drafts.get(id)!;
      this.put({
        ...current,
        base: result,
        saving: false,
        latest: undefined,
        submitted: undefined,
        notice: current.text === text ? "已保存" : "已保存提交时的内容，当前还有未保存修改。",
      });
      if (this.active) void this.refreshList();
    } catch (error) {
      const current = this.state.drafts.get(id)!;
      this.put({
        ...current,
        saving: false,
        submitted: knownRejection(error)
          ? undefined
          : { text, ...(draft.base ? { expectedHash: draft.base.hash } : {}) },
        error: errorMessage(error, "保存未确认，请重新读取核对。"),
      });
      // Read and compare after conflicts/lost acknowledgement. Never generate another creation ID or auto-save.
      await this.load(id, "after-save");
    }
  }
  private selected() {
    return this.state.selectedId ? this.state.drafts.get(this.state.selectedId) : undefined;
  }
  private async refreshList() {
    if (!this.active) return;
    const generation = ++this.listGeneration;
    const { query, offset, folder, pinFilters } = this.state;
    this.set({ loadingList: true });
    try {
      const listing = await this.bridge.knowledgeList({
        query,
        offset,
        limit: 20,
        ...(pinFilters ?? (!query ? { folder } : {})),
      });
      if (!this.active || generation !== this.listGeneration) return;
      if (pinFilters && knowledgePinFilterKeys.some((key) => pinFilters[key] !== listing.pinFilters?.[key]))
        throw Error("执行设备未确认知识库筛选，请检查服务版本。");
      this.set({ listing, loadingList: false, error: undefined });
      if (!query && !this.state.selectedId && listing.documents[0]) this.select(listing.documents[0].id);
    } catch (error) {
      if (this.active && generation === this.listGeneration)
        this.set({ loadingList: false, error: errorMessage(error, "无法读取知识库") });
    }
  }
  private async load(id: string, mode: "manual" | "background" | "after-save" = "manual") {
    const afterSave = mode === "after-save";
    if (!this.active && !afterSave) return;
    const historyKey = this.state.drafts.get(id)?.base?.historyKey;
    const deletePending = historyKey ? this.state.unknownHistory.get(historyKey)?.action === "delete" : undefined;
    const generation = (this.loads.get(id) ?? 0) + 1;
    this.loads.set(id, generation);
    const lifecycle = this.lifecycle;
    if (this.state.selectedId === id) this.set({ loadingDocument: true });
    try {
      const document = await this.bridge.knowledgeDocument(id);
      if (generation !== this.loads.get(id)) return;
      if (!afterSave && (!this.active || lifecycle !== this.lifecycle || this.state.selectedId !== id)) return;
      if (this.state.selectedId === id) this.set({ documentError: undefined });
      if (document.pins) this.rememberPins(id, document.pins);
      const draft = this.state.drafts.get(id);
      if (draft?.saving) return;
      const cleared = afterSave ? {} : { error: undefined };
      if (!draft) this.put({ id, base: document, text: document.text, mode: "read", saving: false });
      else if (draft.submitted) {
        if (document.text === draft.submitted.text)
          this.put({
            ...draft,
            base: document,
            submitted: undefined,
            latest: undefined,
            error: undefined,
            notice: draft.text === document.text ? "已读取并确认原提交内容" : "已确认原提交，当前还有未保存修改。",
          });
        else
          this.put({
            ...draft,
            latest: document,
            error: undefined,
            notice: "原提交结果仍待核对。请比较当前文件后明确选择，未重新发送。",
          });
      } else if (draft.text === document.text)
        this.put({
          ...draft,
          base: document,
          latest: undefined,
          error: undefined,
          notice: afterSave ? "已读取并确认保存内容" : draft.notice,
        });
      else if (document.hash === draft.base?.hash)
        this.put({ ...draft, ...cleared, base: document, latest: undefined });
      else if (draft.base && draft.text === draft.base.text)
        this.put({ ...draft, ...cleared, base: document, text: document.text, latest: undefined });
      else this.put({ ...draft, ...cleared, latest: document });
    } catch (error) {
      if (generation !== this.loads.get(id) || (!afterSave && (!this.active || lifecycle !== this.lifecycle))) return;
      if (mode === "background" && this.state.selectedId !== id) return;
      const draft = this.state.drafts.get(id);
      if (
        mode === "background" &&
        historyKey &&
        draft?.base?.historyKey === historyKey &&
        (deletePending || this.state.unknownHistory.get(historyKey)?.action === "delete") &&
        error &&
        typeof error === "object" &&
        "statusCode" in error &&
        error.statusCode === 404
      )
        return;
      if (draft) this.put({ ...draft, error: draft.error ?? errorMessage(error, "无法读取文档") });
      else if (this.state.selectedId === id) this.set({ documentError: errorMessage(error, "无法读取文档") });
    } finally {
      if (generation === this.loads.get(id) && this.state.selectedId === id) this.set({ loadingDocument: false });
    }
  }
  private put(draft: KnowledgeDraft) {
    const drafts = new Map(this.state.drafts);
    drafts.set(draft.id, draft);
    this.set({ drafts });
  }
  private set(patch: Partial<KnowledgeState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
