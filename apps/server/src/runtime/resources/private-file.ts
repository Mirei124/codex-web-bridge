import { lstatSync } from "node:fs";
import { join } from "node:path";
import {
  documentLimit,
  ensurePrivateDirectory,
  MarkdownConflict,
  readMarkdown,
  saveMarkdown,
} from "../markdown-files.js";
import { ResourceError } from "./mcp-definition.js";

/** Shared private JSON authority for resource kinds; unknown I/O is never called a safe rejection. */
export class PrivateResourceFile<T> {
  readonly path: string;
  constructor(
    readonly directory: string,
    filename: string,
    private readonly valid: (value: unknown) => value is T,
    private readonly invalidMessage = "资源无法安全读取，请检查文件、格式与权限。",
  ) {
    this.path = join(directory, filename);
  }
  private check(): void {
    ensurePrivateDirectory(this.directory);
    if (process.platform !== "win32" && lstatSync(this.directory).mode & 0o077)
      throw new ResourceError("资源目录权限过宽，请修复后重试。", 422);
  }
  load(empty: () => T): { document: T; hash: string | null } {
    try {
      this.check();
      const info = lstatSync(this.path);
      if (!info.isFile() || info.isSymbolicLink() || (process.platform !== "win32" && info.mode & 0o077))
        throw new Error();
      const file = readMarkdown(this.path),
        value: unknown = JSON.parse(file.text);
      if (!this.valid(value)) throw new Error();
      return { document: value, hash: file.hash };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { document: empty(), hash: null };
      throw new ResourceError(this.invalidMessage, 422);
    }
  }
  save(document: T, hash: string | null): void {
    const serialized = JSON.stringify(document);
    if (Buffer.byteLength(serialized, "utf8") > documentLimit)
      throw new ResourceError("资源库容量超过当前限制，未写入；请减少资源或私密字段内容。", 413);
    try {
      saveMarkdown(this.path, hash, serialized, () => this.check());
    } catch (error) {
      if (error instanceof MarkdownConflict) throw new ResourceError("资源文件已变化，请重新读取并核对。", 409);
      throw new ResourceError("资源保存结果未确认，请重新读取核对，不要重复创建。", 503);
    }
  }
}
