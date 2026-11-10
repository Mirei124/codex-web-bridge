import { join } from "node:path";
import type { AgentDocument, AgentDocumentField } from "@cwb/runtime-core";
import {
  contentHash,
  documentLimit,
  MarkdownConflict,
  ensureMarkdown,
  ensurePrivateDirectory,
  readMarkdown,
  saveMarkdown,
} from "./markdown-files.js";
export { contentHash, MarkdownConflict as AgentFileConflict };
export const agentDocumentLimit = documentLimit;
/** Files are authoritative; never refresh them from SQLite content. */
export class AgentFiles {
  constructor(private readonly root: string) {}
  paths(agentId: string): { prompt: string; memory: string } {
    const directory = this.directory(agentId);
    return { prompt: join(directory, "prompt.md"), memory: join(directory, "memory.md") };
  }
  ensure(agentId: string): void {
    const directory = this.directory(agentId);
    for (const field of ["prompt", "memory"] as const) ensureMarkdown(join(directory, this.filename(field)));
    for (const field of ["prompt", "memory"] as const) this.read(agentId, field);
  }

  read(agentId: string, field: AgentDocumentField): AgentDocument {
    return { field, ...readMarkdown(join(this.directory(agentId), this.filename(field))) };
  }
  save(agentId: string, field: AgentDocumentField, expectedHash: string, text: string): AgentDocument {
    return {
      field,
      ...saveMarkdown(join(this.directory(agentId), this.filename(field)), expectedHash, text, () => {
        this.directory(agentId);
      }),
    };
  }
  private filename(field: AgentDocumentField): string {
    if (field !== "prompt" && field !== "memory") throw new Error("Invalid Agent document field");
    return `${field}.md`;
  }
  private directory(agentId: string): string {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(agentId)) throw new Error("Invalid Agent document identity");
    ensurePrivateDirectory(this.root);
    const directory = join(this.root, agentId);
    ensurePrivateDirectory(directory);
    return directory;
  }
}
