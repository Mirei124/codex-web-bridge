import { readdirSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import {
  isKnowledgeDocumentId,
  type KnowledgeDocument,
  type KnowledgeList,
  type KnowledgeSummary,
} from "@cwb/runtime-core";
import { ensurePrivateDirectory, readMarkdown, saveMarkdown } from "./markdown-files.js";
export function knowledgeTitle(text: string): string {
  return /^#[ \t]+(.+)$/m.exec(text)?.[1].trim().slice(0, 160) || "未命名文档";
}
export class KnowledgeFiles {
  constructor(readonly root: string) {}
  path(id: string): string {
    if (!isKnowledgeDocumentId(id)) throw new Error("Invalid knowledge document ID");
    this.ensureRoot();
    return join(this.root, `${id}.md`);
  }
  read(id: string): KnowledgeDocument {
    const path = this.path(id),
      content = readMarkdown(path);
    return { id, path, ...content, title: knowledgeTitle(content.text) };
  }
  save(id: string, expectedHash: string | null, text: string): KnowledgeDocument {
    const path = this.path(id),
      content = saveMarkdown(path, expectedHash, text, () => this.ensureRoot());
    return { id, path, ...content, title: knowledgeTitle(content.text) };
  }
  async list(query: string, offset: number, limit: number): Promise<KnowledgeList> {
    this.ensureRoot();
    const needle = query.trim().toLowerCase();
    const matches: KnowledgeSummary[] = [];
    const diagnostics: KnowledgeList["diagnostics"] = [];
    let total = 0;
    for (const name of readdirSync(this.root)) {
      if (!name.toLowerCase().endsWith(".md")) continue;
      const id = name.slice(0, -3);
      try {
        if (!isKnowledgeDocumentId(id) || !name.endsWith(".md")) throw new Error("文档文件名必须是小写 UUIDv4.md");
        const document = this.read(id);
        total++;
        if (!needle || document.title.toLowerCase().includes(needle) || document.text.toLowerCase().includes(needle)) {
          const line = needle
            ? document.text.split(/\r?\n/).find((value) => value.toLowerCase().includes(needle))
            : undefined;
          matches.push({
            id,
            title: document.title,
            hash: document.hash,
            path: document.path,
            excerpt: (line ?? document.text).trim().slice(0, 160),
          });
        }
      } catch (error) {
        diagnostics.push({ name, error: error instanceof Error ? error.message : "文档不可读取" });
      }
      // Bound individual reads and yield between files so execution/control traffic can progress.
      await setImmediate();
    }
    matches.sort((a, b) => a.title.localeCompare(b.title, "zh-CN") || a.id.localeCompare(b.id));
    return {
      root: this.root,
      query: query.trim(),
      documents: matches.slice(offset, offset + limit),
      diagnostics,
      total,
      matched: matches.length,
      offset,
      limit,
      hasMore: offset + limit < matches.length,
    };
  }
  private ensureRoot() {
    ensurePrivateDirectory(this.root);
  }
}
