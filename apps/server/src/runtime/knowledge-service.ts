import { randomUUID } from "node:crypto";
import {
  isKnowledgeDocumentId,
  isKnowledgeFolder,
  isNewKnowledgeDocumentId,
  isKnowledgePinUpdate,
  sameKnowledgePins,
  emptyKnowledgePins,
  type KnowledgePins,
  type KnowledgePinSource,
  type Conversation,
  type KnowledgeDocument,
  type KnowledgeFileWrite,
  type KnowledgeList,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { KnowledgeHistory } from "./knowledge/history.js";
import { KnowledgeFiles, KnowledgePathOccupied } from "./knowledge-files.js";
import { contentHash, documentLimit, MarkdownConflict } from "./markdown-files.js";
import { RuntimeServiceError } from "./service-errors.js";
interface Options {
  directory: string;
  store: RuntimeStorage;
  assertWritable(): void;
  write<T>(operation: () => T): T;
}
export class KnowledgeService {
  private readonly files: KnowledgeFiles;
  private readonly history: KnowledgeHistory;
  private readonly recoveryErrors = new Map<string, string>();
  constructor(private readonly options: Options) {
    this.files = new KnowledgeFiles(options.directory);
    this.history = new KnowledgeHistory(options.store, this.files, (operation) =>
      options.write(() => options.store.knowledgeTransaction(operation)),
    );
    this.recover();
  }
  async list(query = "", offset = 0, limit = 50, folder?: string, conversationId?: string): Promise<KnowledgeList> {
    if (
      query.length > 200 ||
      (conversationId !== undefined && (folder !== undefined || !/^[A-Za-z0-9_-]{1,100}$/.test(conversationId))) ||
      (folder !== undefined && !isKnowledgeFolder(folder)) ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new RuntimeServiceError("Invalid knowledge search bounds", 400);
    this.recover();
    this.history.scanKnown();
    if (conversationId !== undefined) return this.conversationDocuments(conversationId, query, offset, limit);
    let result: KnowledgeList;
    try {
      result = await this.files.list(query, offset, limit, folder, (doc) => this.history.observe(doc, "external"));
    } catch (error) {
      throw this.fileError(error);
    }
    const latest = new Map(this.options.store.knowledgeWrites().map((item) => [item.documentId, item]));
    for (const value of latest.values()) {
      if (!["pending", "conflict"].includes(value.state)) continue;
      const name = `${value.documentId}.md`;
      if (!result.diagnostics.some((item) => item.name === name))
        result.diagnostics.push({
          name,
          error:
            this.recoveryErrors.get(value.documentId) ??
            (value.state === "pending"
              ? "上次保存未确认，请重新读取核对。"
              : "上次保存与当前文件不一致，已保留当前文件。"),
        });
    }
    return result;
  }
  private async conversationDocuments(id: string, query: string, offset: number, limit: number) {
    const store = this.options.store;
    const conversation = store.conversations().find((value) => value.id === id);
    if (!conversation || conversation.purpose || store.groups.conversation(id) || store.groups.workerConversation(id))
      throw new RuntimeServiceError("普通会话不存在。", 404);
    try {
      return await this.files.listPinned(query, offset, limit, this.scopes(conversation));
    } catch (error) {
      throw this.fileError(error);
    }
  }
  scopes(conversation: Pick<Conversation, "agentId" | "projectId">): Map<string, KnowledgePinSource[]> {
    const scopes = new Map<string, KnowledgePinSource[]>();
    for (const [documentId, pins] of this.options.store.knowledgePins()) {
      const sources: KnowledgePinSource[] = [];
      if (conversation.projectId && pins.projectIds.includes(conversation.projectId)) sources.push("project");
      if (pins.agentIds.includes(conversation.agentId)) sources.push("agent");
      if (pins.global) sources.push("global");
      if (sources.length) scopes.set(documentId, sources);
    }
    return scopes;
  }
  toolDocuments() {
    return this.files.entries();
  }
  pin(input: unknown): KnowledgePins & { id: string } {
    this.options.assertWritable();
    if (!isKnowledgePinUpdate(input)) throw new RuntimeServiceError("知识库固定范围无效。", 400);
    const { id, expectedRevision, projectIds, agentIds, global } = input;
    let document: KnowledgeDocument;
    try {
      document = this.read(id);
    } catch (error) {
      throw this.fileError(error);
    }
    const store = this.options.store;
    const existingAgents = new Set(store.agents().map((agent) => agent.id));
    if (
      projectIds.some((projectId) => !store.projects.get(projectId)) ||
      agentIds.some((agentId) => !existingAgents.has(agentId))
    )
      throw new RuntimeServiceError("所选项目或 Agent 不属于此设备。", 400);
    const current = store.knowledgeDocumentPins(id) ?? emptyKnowledgePins;
    if (current.revision !== expectedRevision) throw new RuntimeServiceError("固定范围已变化，请核对后重试。", 409);
    const pins = {
      revision: current.revision + 1,
      projectIds: [...projectIds].sort(),
      agentIds: [...agentIds].sort(),
      global,
    };
    if (sameKnowledgePins(current, pins)) return { id, ...current };
    const saved = this.options.write(() =>
      store.knowledgeTransaction(() => {
        const result = store.saveKnowledgePins(id, expectedRevision, pins);
        if (result) this.history.observe(document, "user");
        return result;
      }),
    );
    if (!saved) throw new RuntimeServiceError("固定范围已变化，请核对后重试。", 409);
    return { id, ...pins };
  }
  readSavedText(id: string): string {
    let document: KnowledgeDocument;
    try {
      document = this.files.read(id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") this.history.missing(id);
      throw error;
    }
    return this.history.observe(document, "external").text;
  }
  read(id: string): KnowledgeDocument {
    this.validateId(id);
    this.history.recover();
    let document: KnowledgeDocument;
    try {
      document = this.files.read(id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") this.history.missing(id);
      throw this.fileError(error);
    }
    this.reconcile(id, document.hash, document);
    return this.history.observe(document, "external");
  }
  create(id: string, text: string): KnowledgeDocument {
    this.options.assertWritable();
    if (!isNewKnowledgeDocumentId(id)) throw new RuntimeServiceError("Invalid new knowledge document ID", 400);
    this.validateText(text);
    try {
      const existing = this.read(id);
      if (existing.hash === contentHash(text)) return existing;
      throw new RuntimeServiceError("文档 ID 已存在且内容不同，请读取现有文档。", 409);
    } catch (error) {
      if (!(error instanceof RuntimeServiceError) || error.statusCode !== 404) throw error;
    }
    this.reconcile(id, null);
    return this.saveIntent(id, null, text);
  }
  save(id: string, expectedHash: string, text: string): KnowledgeDocument {
    this.options.assertWritable();
    this.validateId(id);
    this.validateText(text);
    if (!/^[a-f0-9]{64}$/.test(expectedHash)) throw new RuntimeServiceError("Invalid document hash", 400);
    const current = this.read(id);
    if (current.hash !== expectedHash) throw new RuntimeServiceError("文件已变化，请重新读取并比较后保存。", 409);
    return this.saveIntent(id, expectedHash, text);
  }
  private saveIntent(id: string, beforeHash: string | null, text: string): KnowledgeDocument {
    if (this.options.store.knowledgeWrites().some((item) => item.documentId === id && item.state === "pending"))
      throw new RuntimeServiceError("上次保存尚未确认，请先重新读取文档。", 409);
    const intent: KnowledgeFileWrite = {
      id: randomUUID(),
      documentId: id,
      beforeHash,
      afterHash: contentHash(text),
      state: "pending",
    };
    this.options.write(() => this.options.store.createKnowledgeWrite(intent));
    let result: KnowledgeDocument;
    try {
      result = this.files.save(id, beforeHash, text);
    } catch (error) {
      if (error instanceof MarkdownConflict) {
        this.options.write(() => this.options.store.finishKnowledgeWrite({ ...intent, state: "conflict" }));
        throw new RuntimeServiceError(error.message, 409);
      }
      // Unknown file outcomes are isolated to this document; no automatic overwrite/retry.
      this.recoveryErrors.set(id, error instanceof Error ? error.message : "文件保存未确认");
      throw new RuntimeServiceError("保存结果未确认，请重新读取文档核对。", 502);
    }
    const saved = this.options.write(() =>
      this.options.store.knowledgeTransaction(() => {
        this.options.store.finishKnowledgeWrite({ ...intent, state: "applied" });
        return this.history.observe(result, "user");
      }),
    );
    this.recoveryErrors.delete(id);
    return saved;
  }
  private recover(): void {
    this.history.recover();
    const ids = new Set(
      this.options.store
        .knowledgeWrites()
        .filter((item) => item.state === "pending")
        .map((item) => item.documentId),
    );
    for (const id of ids) {
      let document: KnowledgeDocument | undefined;
      try {
        document = this.files.read(id);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          this.recoveryErrors.set(id, error instanceof Error ? error.message : "文档不可读取");
          continue;
        }
      }
      this.reconcile(id, document?.hash ?? null, document);
    }
  }
  private reconcile(id: string, hash: string | null, document?: KnowledgeDocument): void {
    for (const pending of this.options.store
      .knowledgeWrites()
      .filter((item) => item.documentId === id && item.state === "pending")) {
      const state = hash === pending.afterHash ? "applied" : hash === pending.beforeHash ? "not_applied" : "conflict";
      this.options.write(() =>
        this.options.store.knowledgeTransaction(() => {
          this.options.store.finishKnowledgeWrite({ ...pending, state });
          if (state === "applied" && document) this.history.observe(document, "user");
        }),
      );
    }
    this.recoveryErrors.delete(id);
  }
  historyCommand(input: unknown) {
    try {
      return this.history.command(input, () => this.options.assertWritable());
    } catch (error) {
      if (error instanceof RuntimeServiceError || error instanceof KnowledgePathOccupied) throw error;
      if (error instanceof MarkdownConflict) throw new RuntimeServiceError(error.message, 409);
      throw this.fileError(error);
    }
  }
  private validateId(id: string) {
    if (!isKnowledgeDocumentId(id)) throw new RuntimeServiceError("Invalid knowledge document ID", 400);
  }
  private validateText(text: string) {
    if (Buffer.byteLength(text, "utf8") > documentLimit)
      throw new RuntimeServiceError("Markdown document exceeds the size limit", 400);
  }
  private fileError(error: unknown): RuntimeServiceError {
    return new RuntimeServiceError(
      error instanceof Error ? error.message : "知识库不可读取",
      (error as NodeJS.ErrnoException)?.code === "ENOENT" ? 404 : 422,
    );
  }
}
