import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, renameSync, unlinkSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setImmediate } from "node:timers/promises";
import {
  firstKnowledgeMatch,
  isKnowledgeDocumentId,
  isKnowledgeFolder,
  knowledgeFolder,
  type KnowledgeDocument,
  type KnowledgeList,
  type KnowledgePinSource,
  type KnowledgeSummary,
} from "@cwb/runtime-core";
import { ensurePrivateDirectory, MarkdownConflict, readMarkdown, saveMarkdown } from "./markdown-files.js";

export function knowledgeTitle(text: string): string {
  return /^#[ \t]+(.+)$/m.exec(text)?.[1].trim().slice(0, 160) || "未命名文档";
}

function excerpt(text: string, match: number, length: number) {
  if (match < 0) return text.trim().slice(0, 160);
  const lineStart = match === 0 ? 0 : text.lastIndexOf("\n", match - 1) + 1;
  const nextBreak = text.indexOf("\n", match + length);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  const start = Math.max(lineStart, match - 45);
  const end = Math.min(lineEnd, match + Math.max(length, 110));
  return `${start > lineStart ? "…" : ""}${text.slice(start, end).replace(/\s+/gu, " ").trim()}${end < lineEnd ? "…" : ""}`;
}

function summary(document: KnowledgeDocument, needle: string): KnowledgeSummary | undefined {
  const match = firstKnowledgeMatch(document.text, needle);
  if (needle && match < 0 && firstKnowledgeMatch(document.title, needle) < 0) return;
  return {
    id: document.id,
    title: document.title,
    hash: document.hash,
    path: document.path,
    excerpt: excerpt(document.text, match, needle.length),
  };
}
const orderDocuments = (a: KnowledgeSummary, b: KnowledgeSummary) =>
  a.title.localeCompare(b.title, "zh-CN") || a.id.localeCompare(b.id);

export class KnowledgePathOccupied extends MarkdownConflict {}

export class KnowledgeFiles {
  constructor(readonly root: string) {}

  private folder(path: string, create = false) {
    if (!isKnowledgeFolder(path)) throw new Error("Invalid knowledge folder");
    ensurePrivateDirectory(this.root);
    let directory = this.root;
    for (const part of path ? path.split("/") : []) {
      directory = join(directory, part);
      if (create) {
        try {
          mkdirSync(directory, { mode: 0o700 });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      if (!lstatSync(directory).isDirectory()) throw new Error("知识库目录必须是真实目录，不能是符号链接。");
    }
    return directory;
  }

  private path(id: string, createParent = false) {
    if (!isKnowledgeDocumentId(id)) throw new Error("Invalid knowledge document ID");
    this.folder(knowledgeFolder(id), createParent);
    return join(this.root, `${id}.md`);
  }

  read(id: string): KnowledgeDocument {
    const path = this.path(id),
      content = readMarkdown(path);
    return { id, path, ...content, title: knowledgeTitle(content.text) };
  }

  save(id: string, expectedHash: string | null, text: string, proofId?: string): KnowledgeDocument {
    const path = this.path(id, expectedHash === null);
    const proof = proofId ? this.proofPath(proofId) : undefined;
    const content = saveMarkdown(path, expectedHash, text, () => this.folder(knowledgeFolder(id)), proof);
    return { id, path, ...content, title: knowledgeTitle(content.text) };
  }

  exists(id: string) {
    try {
      lstatSync(this.path(id));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
      throw error;
    }
  }

  assertVacant(id: string) {
    if (this.exists(id)) throw new KnowledgePathOccupied("目标路径已占用，请另选路径。");
  }

  hold<T>(id: string, hash: string, backupId: string, operation: () => T): T {
    const source = this.path(id);
    const folder = dirname(source);
    if (readMarkdown(source).hash !== hash) throw new MarkdownConflict("原文档已变化，请重新读取。");
    // If the process stops before metadata commits, the original remains available as a Markdown recovery copy.
    const backup = this.path(backupId);
    const reserve = openSync(backup, "wx", 0o600);
    closeSync(reserve);
    try {
      renameSync(source, backup);
    } catch (error) {
      unlinkSync(backup);
      throw error;
    }
    const syncDirectory = () => {
      if (process.platform === "win32") return;
      const fd = openSync(folder, "r");
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    };
    let result: T;
    try {
      syncDirectory();
      if (readMarkdown(backup).hash !== hash) throw new MarkdownConflict("原文档已变化，请重新读取。");
      result = operation();
    } catch (error) {
      // Never replace an external file that appeared at the original path during the operation.
      try {
        linkSync(backup, source);
        unlinkSync(backup);
        syncDirectory();
      } catch {
        /* Keep the recovery copy if the original path cannot safely be recreated. */
      }
      throw error;
    }
    try {
      if (readMarkdown(backup).hash === hash) {
        unlinkSync(backup);
        syncDirectory();
      }
    } catch {
      /* The committed operation remains valid. Any surviving copy is still readable Markdown. */
    }
    return result;
  }

  identity(id: string) {
    const file = lstatSync(this.path(id), { bigint: true });
    return `${file.dev}:${file.ino}`;
  }

  private proofPath(id: string) {
    this.folder(knowledgeFolder(id));
    return join(this.root, id);
  }

  ownsPublication(id: string, proofId: string) {
    try {
      const proof = lstatSync(this.proofPath(proofId), { bigint: true });
      const document = lstatSync(this.path(id), { bigint: true });
      return proof.isFile() && document.isFile() && proof.dev === document.dev && proof.ino === document.ino;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  releaseProof(proofId: string) {
    try {
      unlinkSync(this.proofPath(proofId));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  releaseBackup(id: string, hash: string, restoreTo?: string) {
    const backup = this.path(id);
    if (readMarkdown(backup).hash !== hash) return;
    if (restoreTo) {
      // Preserve an existing file even when an external process raced the read.
      linkSync(backup, this.path(restoreTo, true));
    }
    unlinkSync(backup);
  }

  async listPinned(
    query: string,
    offset: number,
    limit: number,
    scopes: Map<string, KnowledgePinSource[]>,
  ): Promise<KnowledgeList> {
    this.folder("");
    const needle = query.trim();
    const documents: (KnowledgeSummary & { sources: KnowledgePinSource[] })[] = [];
    let total = 0;
    for (const [id, sources] of scopes) {
      try {
        const document = this.read(id);
        total++;
        const item = summary(document, needle);
        if (item) documents.push({ ...item, sources });
      } catch {
        // A fixed path may disappear externally. Keep the relationship and omit unreadable files.
      }
      await setImmediate();
    }
    const priority = { project: 0, agent: 1, global: 2 };
    documents.sort((a, b) => priority[a.sources[0]!] - priority[b.sources[0]!] || orderDocuments(a, b));
    return {
      root: this.root,
      query: needle,
      documents: documents.slice(offset, offset + limit),
      diagnostics: [],
      total,
      matched: documents.length,
      offset,
      limit,
      hasMore: offset + limit < documents.length,
    };
  }
  async *entries(): AsyncGenerator<{ folder: string } | { id: string } | { name: string; error: string }> {
    this.folder("");
    const pending = [""];
    while (pending.length) {
      const directory = pending.pop()!;
      try {
        for await (const entry of await opendir(this.folder(directory))) {
          const path = directory ? `${directory}/${entry.name}` : entry.name;
          if (entry.isSymbolicLink()) {
            yield { name: path, error: "知识库不会读取符号链接。" };
          } else if (entry.isDirectory()) {
            if (!isKnowledgeFolder(path)) {
              yield { name: path, error: "知识库目录名无效。" };
            } else {
              pending.push(path);
              yield { folder: path };
            }
          } else if (path.endsWith(".md")) {
            if (!entry.isFile()) yield { name: path, error: "知识文档必须是普通 Markdown 文件。" };
            else yield { id: path.slice(0, -3) };
          }
        }
      } catch (error) {
        if (!directory) throw error;
        yield { name: directory, error: error instanceof Error ? error.message : "目录不可读取" };
      }
      await setImmediate();
    }
  }

  async list(
    query: string,
    offset: number,
    limit: number,
    folder?: string,
    observed?: (doc: KnowledgeDocument) => void,
  ): Promise<KnowledgeList> {
    const needle = query.trim();
    const matches: KnowledgeSummary[] = [];
    const diagnostics: KnowledgeList["diagnostics"] = [];
    const folders: string[] = [];
    let total = 0;
    for await (const entry of this.entries()) {
      if ("error" in entry) diagnostics.push(entry);
      else if ("folder" in entry) folders.push(entry.folder);
      else if (needle || folder === undefined || folder === knowledgeFolder(entry.id)) {
        try {
          const document = this.read(entry.id);
          observed?.(document);
          total++;
          const found = summary(document, needle);
          if (found) matches.push(found);
        } catch (error) {
          diagnostics.push({ name: `${entry.id}.md`, error: error instanceof Error ? error.message : "文档不可读取" });
        }
        await setImmediate();
      }
    }
    matches.sort(orderDocuments);
    folders.sort((a, b) => a.localeCompare(b, "zh-CN"));
    return {
      root: this.root,
      folders,
      query: needle,
      documents: matches.slice(offset, offset + limit),
      diagnostics,
      total,
      matched: matches.length,
      offset,
      limit,
      hasMore: offset + limit < matches.length,
    };
  }
}
