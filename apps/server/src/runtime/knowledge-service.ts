import { randomUUID } from "node:crypto";
import {
  isKnowledgeDocumentId,
  isKnowledgeFolder,
  isNewKnowledgeDocumentId,
  type KnowledgeDocument,
  type KnowledgeFileWrite,
  type KnowledgeList,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { KnowledgeFiles } from "./knowledge-files.js";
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
  private readonly recoveryErrors = new Map<string, string>();
  constructor(private readonly options: Options) {
    this.files = new KnowledgeFiles(options.directory);
    this.recover();
  }
  async list(query = "", offset = 0, limit = 50, folder?: string): Promise<KnowledgeList> {
    if (
      query.length > 200 ||
      (folder !== undefined && !isKnowledgeFolder(folder)) ||
      !Number.isInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new RuntimeServiceError("Invalid knowledge search bounds", 400);
    this.recover();
    let result: KnowledgeList;
    try {
      result = await this.files.list(query, offset, limit, folder);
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
  readSavedText(id: string): string {
    return this.files.read(id).text;
  }
  read(id: string): KnowledgeDocument {
    this.validateId(id);
    let document: KnowledgeDocument;
    try {
      document = this.files.read(id);
    } catch (error) {
      throw this.fileError(error);
    }
    this.reconcile(id, document.hash);
    return document;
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
    this.options.write(() => this.options.store.finishKnowledgeWrite({ ...intent, state: "applied" }));
    this.recoveryErrors.delete(id);
    return result;
  }
  private recover(): void {
    const ids = new Set(
      this.options.store
        .knowledgeWrites()
        .filter((item) => item.state === "pending")
        .map((item) => item.documentId),
    );
    for (const id of ids) {
      let hash: string | null;
      try {
        hash = this.files.read(id).hash;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") hash = null;
        else {
          this.recoveryErrors.set(id, error instanceof Error ? error.message : "文档不可读取");
          continue;
        }
      }
      this.reconcile(id, hash);
    }
  }
  private reconcile(id: string, hash: string | null): void {
    for (const pending of this.options.store
      .knowledgeWrites()
      .filter((item) => item.documentId === id && item.state === "pending")) {
      const state = hash === pending.afterHash ? "applied" : hash === pending.beforeHash ? "not_applied" : "conflict";
      this.options.write(() => this.options.store.finishKnowledgeWrite({ ...pending, state }));
    }
    this.recoveryErrors.delete(id);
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
