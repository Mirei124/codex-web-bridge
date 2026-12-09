import {
  constants,
  closeSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
export const documentLimit = 1_000_000;
export class MarkdownConflict extends Error {}
export function contentHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}
export function ensurePrivateDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (info.isSymbolicLink() || !info.isDirectory())
    throw new Error("Document directory must be a real directory, not a symbolic link");
}
export function ensureMarkdown(path: string): void {
  try {
    const fd = openSync(path, "wx", 0o600);
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}
export function readMarkdown(path: string): { text: string; hash: string } {
  const entry = lstatSync(path);
  if (entry.isSymbolicLink()) throw new Error("Markdown document cannot be a symbolic link");
  if (!entry.isFile()) throw new Error("Markdown document is not a regular file");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > documentLimit)
      throw new Error("Markdown document is not a regular file or exceeds the size limit");
    const bytes = readFileSync(fd);
    if (bytes.length > documentLimit) throw new Error("Markdown document exceeds the size limit");
    const after = fstatSync(fd);
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs)
      throw new MarkdownConflict("文件在读取期间发生变化，请重新读取。");
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return { text, hash: contentHash(text) };
  } finally {
    closeSync(fd);
  }
}
/** Atomic per-file replace; expectedHash=null creates without replacing any existing file. */
export function saveMarkdown(
  path: string,
  expectedHash: string | null,
  text: string,
  validateDirectory: () => void = () => {},
  publicationProof?: string,
): { text: string; hash: string } {
  if (Buffer.byteLength(text, "utf8") > documentLimit) throw new Error("Markdown document exceeds the size limit");
  const directory = dirname(path);
  ensurePrivateDirectory(directory);
  const check = () => {
    validateDirectory();
    if (expectedHash === null) {
      try {
        lstatSync(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      throw new MarkdownConflict("文档已存在，请重新读取后编辑。");
    }
    if (readMarkdown(path).hash !== expectedHash)
      throw new MarkdownConflict("文件已被其他来源修改，请重新读取后合并再保存。");
  };
  check();
  const temporary = join(directory, `.markdown-${randomUUID()}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(temporary, "wx", 0o600);
    writeFileSync(fd, text, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    if (publicationProof) linkSync(temporary, publicationProof);
    check();
    if (expectedHash === null) {
      try {
        linkSync(temporary, path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST")
          throw new MarkdownConflict("文档已存在，请重新读取后编辑。");
        throw error;
      }
    } else renameSync(temporary, path);
    if (process.platform !== "win32") {
      const dirFd = openSync(directory, "r");
      try {
        fsyncSync(dirFd);
      } finally {
        closeSync(dirFd);
      }
    }
    const saved = readMarkdown(path);
    if (saved.hash !== contentHash(text)) throw new MarkdownConflict("文件在保存后再次变化，请重新读取并核对。");
    return saved;
  } finally {
    if (fd !== undefined) closeSync(fd);
    rmSync(temporary, { force: true });
  }
}
