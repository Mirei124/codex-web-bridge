import { lstatSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { join } from "node:path";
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
import { ensurePrivateDirectory, readMarkdown, saveMarkdown } from "./markdown-files.js";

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

export class KnowledgeFiles {
  constructor(readonly root: string) {}

  private folder(path: string) {
    if (!isKnowledgeFolder(path)) throw new Error("Invalid knowledge folder");
    ensurePrivateDirectory(this.root);
    let directory = this.root;
    for (const part of path ? path.split("/") : []) {
      directory = join(directory, part);
      if (!lstatSync(directory).isDirectory()) throw new Error("知识库目录必须是真实目录，不能是符号链接。");
    }
    return directory;
  }

  private path(id: string) {
    if (!isKnowledgeDocumentId(id)) throw new Error("Invalid knowledge document ID");
    this.folder(knowledgeFolder(id));
    return join(this.root, `${id}.md`);
  }

  read(id: string): KnowledgeDocument {
    const path = this.path(id),
      content = readMarkdown(path);
    return { id, path, ...content, title: knowledgeTitle(content.text) };
  }

  save(id: string, expectedHash: string | null, text: string): KnowledgeDocument {
    const path = this.path(id);
    const content = saveMarkdown(path, expectedHash, text, () => this.folder(knowledgeFolder(id)));
    return { id, path, ...content, title: knowledgeTitle(content.text) };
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

  async list(query: string, offset: number, limit: number, folder?: string): Promise<KnowledgeList> {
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
