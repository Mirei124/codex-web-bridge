import {
  constants,
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { AgentDocument, AgentDocumentField } from "@cwb/runtime-core";

export const agentDocumentLimit = 1_000_000;
export class AgentFileConflict extends Error {}
export function contentHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Files are authoritative; never refresh them from SQLite content. */
export class AgentFiles {
  constructor(private readonly root: string) {}
  paths(agentId: string): { prompt: string; memory: string } {
    const directory = this.directory(agentId);
    return { prompt: join(directory, "prompt.md"), memory: join(directory, "memory.md") };
  }
  ensure(agentId: string): void {
    const directory = this.directory(agentId);
    for (const name of ["prompt.md", "memory.md"]) {
      try {
        const fd = openSync(join(directory, name), "wx", 0o600);
        try {
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    this.read(agentId, "prompt");
    this.read(agentId, "memory");
  }
  read(agentId: string, field: AgentDocumentField): AgentDocument {
    const path = join(this.directory(agentId), this.filename(field));
    if (lstatSync(path).isSymbolicLink()) throw new Error("Agent document cannot be a symbolic link");
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > agentDocumentLimit)
        throw new Error("Agent document is not a regular file or exceeds the size limit");
      const bytes = readFileSync(fd);
      if (bytes.length > agentDocumentLimit) throw new Error("Agent document exceeds the size limit");
      const after = fstatSync(fd);
      if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs)
        throw new AgentFileConflict("文件在读取期间发生变化，请重新读取。");
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      return { field, text, hash: contentHash(text) };
    } finally {
      closeSync(fd);
    }
  }
  save(agentId: string, field: AgentDocumentField, expectedHash: string, text: string): AgentDocument {
    if (Buffer.byteLength(text, "utf8") > agentDocumentLimit) throw new Error("Agent document exceeds the size limit");
    if (this.read(agentId, field).hash !== expectedHash)
      throw new AgentFileConflict("文件已被其他来源修改，请重新读取后合并再保存。");
    const directory = this.directory(agentId),
      temporary = join(directory, `.${this.filename(field)}.${randomUUID()}.tmp`);
    let fd: number | undefined;
    try {
      fd = openSync(temporary, "wx", 0o600);
      writeFileSync(fd, text, "utf8");
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      if (this.read(agentId, field).hash !== expectedHash)
        throw new AgentFileConflict("文件在保存期间已变化，请重新读取后合并。");
      renameSync(temporary, join(directory, this.filename(field)));
      if (process.platform !== "win32") {
        const dirFd = openSync(directory, "r");
        try {
          fsyncSync(dirFd);
        } finally {
          closeSync(dirFd);
        }
      }
      const saved = this.read(agentId, field);
      if (saved.hash !== contentHash(text)) throw new AgentFileConflict("文件在保存后再次变化，请重新读取并核对。");
      return saved;
    } finally {
      if (fd !== undefined) closeSync(fd);
      rmSync(temporary, { force: true });
    }
  }
  private filename(field: AgentDocumentField): string {
    if (field !== "prompt" && field !== "memory") throw new Error("Invalid Agent document field");
    return `${field}.md`;
  }
  private directory(agentId: string): string {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(agentId)) throw new Error("Invalid Agent document identity");
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    if (lstatSync(this.root).isSymbolicLink()) throw new Error("Agent root cannot be a symbolic link");
    const directory = join(this.root, agentId);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory())
      throw new Error("Agent directory must be a real directory");
    return directory;
  }
}
