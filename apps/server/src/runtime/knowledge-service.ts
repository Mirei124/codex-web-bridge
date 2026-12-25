import { randomUUID } from "node:crypto";
import {
  isKnowledgeDocumentId,
  validKnowledgePinFilters,
  type KnowledgePinFilters,
  knowledgeFolder,
  isKnowledgeFolder,
  isNewKnowledgeDocumentId,
  isKnowledgePinUpdate,
  sameKnowledgePins,
  emptyKnowledgePins,
  type KnowledgePins,
  type KnowledgeActor,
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
/** Filesystem diagnostics can contain private paths and must stay out of Agent tool replies. */
export class KnowledgeFileError extends RuntimeServiceError {}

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
  async list(
    query = "",
    offset = 0,
    limit = 50,
    folder?: string,
    conversationId?: string,
    scope?: KnowledgePinSource,
    scopeId?: string,
    selection: KnowledgePinFilters = {},
  ): Promise<KnowledgeList> {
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
    const { pinProjects, pinAgents, pinGlobal } = selection;
    if (!validKnowledgePinFilters({ pinProjects, pinAgents, pinGlobal }))
      throw new RuntimeServiceError("知识库筛选值无效。", 400);
    if (pinProjects || pinAgents || pinGlobal) {
      if (scope !== undefined || scopeId !== undefined || folder !== undefined || conversationId !== undefined)
        throw new RuntimeServiceError("多选固定范围不可与文件夹、会话或单一固定范围同时筛选。", 400);
      this.recover();
      const store = this.options.store;
      const projectIds = pinProjects?.split(",") ?? [];
      const agentIds = pinAgents?.split(",") ?? [];
      const localAgents = new Set(store.agents().map(({ id }) => id));
      if (projectIds.some((id) => !store.projects.get(id)) || agentIds.some((id) => !localAgents.has(id)))
        throw new RuntimeServiceError("所选固定范围不属于此设备。", 400);
      const matching = new Map<string, KnowledgePinSource[]>();
      for (const [id, pins] of store.knowledgePins()) {
        if (projectIds.length && !projectIds.some((project) => pins.projectIds.includes(project))) continue;
        if (agentIds.length && !agentIds.some((agent) => pins.agentIds.includes(agent))) continue;
        if (pinGlobal && !pins.global) continue;
        matching.set(id, [
          ...(projectIds.length ? ["project" as const] : []),
          ...(agentIds.length ? ["agent" as const] : []),
          ...(pinGlobal ? ["global" as const] : []),
        ]);
      }
      try {
        return { ...(await this.files.listPinned(query, offset, limit, matching)), pinFilters: selection };
      } catch (error) {
        throw this.fileError(error);
      }
    }
    if (scope !== undefined || scopeId !== undefined) {
      if (folder !== undefined || conversationId !== undefined)
        throw new RuntimeServiceError("固定范围不可与文件夹或会话同时筛选。", 400);
      const store = this.options.store;
      if (
        !(scope === "global" && scopeId === undefined) &&
        !(scope === "project" && scopeId && store.projects.get(scopeId)) &&
        !(scope === "agent" && scopeId && store.agents().some(({ id }) => id === scopeId))
      )
        throw new RuntimeServiceError("所选固定范围不属于此设备。", 400);
      const matching = new Map<string, KnowledgePinSource[]>();
      for (const [id, pins] of store.knowledgePins()) {
        if (
          (scope === "global" && pins.global) ||
          (scope === "project" && pins.projectIds.includes(scopeId!)) ||
          (scope === "agent" && pins.agentIds.includes(scopeId!))
        )
          matching.set(id, [scope!]);
      }
      this.recover();
      try {
        return await this.files.listPinned(query, offset, limit, matching);
      } catch (error) {
        throw this.fileError(error);
      }
    }
    this.recover();
    this.history.scanKnown();
    if (conversationId !== undefined) return this.conversationDocuments(conversationId, query, offset, limit);
    let result: KnowledgeList;
    try {
      result = await this.files.list(query, offset, limit, folder, (doc) =>
        this.history.observe(doc, { actor: "external" }),
      );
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
  pin(input: unknown, writer: KnowledgeActor = { actor: "user" }): KnowledgePins & { id: string } {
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
        if (result) this.history.observe(document, writer);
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
    return this.history.observe(document, { actor: "external" }).text;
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
    return this.history.observe(document, { actor: "external" });
  }
  create(id: string, text: string, writer: KnowledgeActor = { actor: "user" }, projectId?: string): KnowledgeDocument {
    this.options.assertWritable();
    if (!(writer.actor === "agent" ? isKnowledgeDocumentId(id) : isNewKnowledgeDocumentId(id)))
      throw new RuntimeServiceError("Invalid new knowledge document ID", 400);
    this.validateText(text);
    try {
      const existing = this.read(id);
      if (writer.actor === "user" && existing.hash === contentHash(text)) return existing;
      throw new RuntimeServiceError("文档 ID 已存在且内容不同，请读取现有文档。", 409);
    } catch (error) {
      if (!(error instanceof RuntimeServiceError) || error.statusCode !== 404) throw error;
    }
    this.reconcile(id, null);
    const initialPins =
      writer.actor === "agent" && writer.agentId
        ? {
            projectIds: projectId ? [projectId] : [],
            agentIds: projectId ? [] : [writer.agentId],
            global: false,
            revision: 1,
          }
        : undefined;
    return this.saveIntent(id, null, text, writer, initialPins);
  }
  save(id: string, expectedHash: string, text: string, writer: KnowledgeActor = { actor: "user" }): KnowledgeDocument {
    this.options.assertWritable();
    this.validateId(id);
    this.validateText(text);
    if (!/^[a-f0-9]{64}$/.test(expectedHash)) throw new RuntimeServiceError("Invalid document hash", 400);
    const current = this.read(id);
    if (current.hash !== expectedHash) throw new RuntimeServiceError("文件已变化，请重新读取并比较后保存。", 409);
    return this.saveIntent(id, expectedHash, text, writer);
  }
  private saveIntent(
    id: string,
    beforeHash: string | null,
    text: string,
    writer: KnowledgeActor,
    initialPins?: KnowledgePins,
  ): KnowledgeDocument {
    if (this.options.store.knowledgeWrites().some((item) => item.documentId === id && item.state === "pending"))
      throw new RuntimeServiceError("上次保存尚未确认，请先重新读取文档。", 409);
    const operationId = randomUUID();
    const folder = knowledgeFolder(id);
    const publicationProof =
      writer.actor === "agent" ? `${folder ? folder + "/" : ""}.save-proof-${operationId}` : undefined;
    const intent: KnowledgeFileWrite = {
      id: operationId,
      documentId: id,
      beforeHash,
      afterHash: contentHash(text),
      state: "pending",
      writer,
      initialPins,
      publicationProof,
    };
    this.options.write(() => this.options.store.createKnowledgeWrite(intent));
    let result: KnowledgeDocument;
    try {
      result = this.files.save(id, beforeHash, text, publicationProof);
    } catch (error) {
      if (error instanceof MarkdownConflict) {
        this.options.write(() => this.options.store.finishKnowledgeWrite({ ...intent, state: "conflict" }));
        this.releaseProof({ ...intent, state: "conflict" });
        throw new RuntimeServiceError(error.message, 409);
      }
      // Unknown file outcomes are isolated to this document; no automatic overwrite/retry.
      this.recoveryErrors.set(id, error instanceof Error ? error.message : "文件保存未确认");
      throw new RuntimeServiceError("保存结果未确认，请重新读取文档核对。", 502);
    }
    const saved = this.options.write(() =>
      this.options.store.knowledgeTransaction(() => {
        this.options.store.finishKnowledgeWrite({ ...intent, state: "applied" });
        return this.observeWritten(result, intent);
      }),
    );
    this.releaseProof({ ...intent, state: "applied" });
    this.recoveryErrors.delete(id);
    return saved;
  }
  private recover(): void {
    this.history.recover();
    const ids = new Set<string>();
    for (const intent of this.options.store.knowledgeWrites()) {
      if (intent.state === "pending") ids.add(intent.documentId);
      else this.releaseProof(intent);
    }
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
      const applied =
        hash === pending.afterHash &&
        (!pending.publicationProof || this.files.ownsPublication(id, pending.publicationProof));
      const state = applied ? "applied" : hash === pending.beforeHash ? "not_applied" : "conflict";
      this.options.write(() =>
        this.options.store.knowledgeTransaction(() => {
          this.options.store.finishKnowledgeWrite({ ...pending, state });
          if (state === "applied" && document) this.observeWritten(document, pending);
        }),
      );
      this.releaseProof({ ...pending, state });
    }
    this.recoveryErrors.delete(id);
  }
  private releaseProof(intent: KnowledgeFileWrite) {
    if (!intent.publicationProof) return;
    try {
      this.files.releaseProof(intent.publicationProof);
    } catch {
      return;
    }
    this.options.write(() => this.options.store.finishKnowledgeWrite({ ...intent, publicationProof: undefined }));
  }
  private observeWritten(document: KnowledgeDocument, write: KnowledgeFileWrite) {
    if (write.initialPins) this.options.store.saveKnowledgePins(document.id, 0, write.initialPins);
    return this.history.observe(document, write.writer ?? { actor: "user" });
  }
  toolHead(key: string) {
    return this.history.toolHead(key);
  }
  toolHistoryPins(key: string) {
    this.history.recover();
    const ledger = this.options.store.knowledgeHistory;
    const head = ledger.byKey(key);
    if (!head || head.deleted) return head?.last.pins;
    try {
      const document = this.read(head.last.id);
      return document.historyKey === key ? document.pins : undefined;
    } catch (error) {
      if (!(error instanceof RuntimeServiceError) || error.statusCode !== 404) throw error;
      // An externally removed file is observed as trash. Use the identified entry, not pins on its old path.
      const observed = ledger.byKey(key);
      return observed?.deleted ? observed.last.pins : undefined;
    }
  }
  historyCommand(input: unknown, writer: KnowledgeActor = { actor: "user" }) {
    try {
      return this.history.command(input, () => this.options.assertWritable(), writer);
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
    return new KnowledgeFileError(
      error instanceof Error ? error.message : "知识库不可读取",
      (error as NodeJS.ErrnoException)?.code === "ENOENT" ? 404 : 422,
    );
  }
}
