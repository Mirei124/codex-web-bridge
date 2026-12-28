import type { ConversationImageMime } from "@cwb/runtime-core";
import { constants } from "node:fs";
import { lstat, open, opendir, realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep, posix } from "node:path";
import type { WorkspaceFile, WorkspacePathSearch, WorkspaceScope, WorkspaceTree } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
export const textLimit = 1_048_576,
  imageLimit = 2_097_152;
export function workspacePath(value: string, allowRoot = false): string {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    value.includes("\0") ||
    isAbsolute(value) ||
    (!value && !allowRoot) ||
    value.split("/").some((part) => part === "." || part === ".." || (!part && value !== ""))
  )
    throw new RuntimeServiceError("工作区路径必须是目录内的相对路径。", 400);
  if (sep === "\\" && value.includes("\\")) throw new RuntimeServiceError("路径分隔符无效。", 400);
  return value;
}
export function inside(root: string, path: string): boolean {
  const value = relative(root, path);
  return value === "" || (!isAbsolute(value) && value !== ".." && !value.startsWith(`..${sep}`));
}
export async function scopedPath(scope: WorkspaceScope, value: string, allowRoot = false): Promise<string> {
  workspacePath(value, allowRoot);
  const path = await realpath(resolve(scope.root, value)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new RuntimeServiceError("文件或目录已不存在。", 404);
    throw new RuntimeServiceError("文件不可读取。", 422);
  });
  if (!inside(scope.root, path)) throw new RuntimeServiceError("符号链接指向工作目录之外。", 403);
  return path;
}
const identity = (info: Awaited<ReturnType<typeof stat>>) =>
  `${info.dev}:${info.ino}:${info.mode}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
/** Bounded FD reads avoid following a replacement final symlink or waiting on FIFO/device files. */
export async function readWorkspaceSnapshot(
  scope: WorkspaceScope,
  path: string,
  limit = imageLimit,
  followSymlinks = true,
): Promise<{ bytes: Buffer; mode: number }> {
  const canonical = await scopedPath(scope, path);
  if (!followSymlinks && canonical !== resolve(scope.root, path))
    throw new RuntimeServiceError("符号链接不做 Git 原文比较。", 415);
  const before = await lstat(canonical);
  if (!before.isFile()) throw new RuntimeServiceError("仅支持普通文件预览。", 415);
  if (before.size > limit) throw new RuntimeServiceError("文件超过预览大小限制。", 413);
  const fd = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fd.stat();
    if (!info.isFile() || identity(info) !== identity(before))
      throw new RuntimeServiceError("文件已变化，请重新读取。", 409);
    const buffer = Buffer.alloc(limit + 1);
    let count = 0;
    while (count < buffer.length) {
      const read = await fd.read(buffer, count, buffer.length - count, null);
      if (!read.bytesRead) break;
      count += read.bytesRead;
    }
    if (count > limit) throw new RuntimeServiceError("文件超过预览大小限制。", 413);
    const after = await fd.stat(),
      current = await lstat(canonical).catch(() => undefined);
    if (
      !current ||
      identity(info) !== identity(after) ||
      identity(after) !== identity(current) ||
      (await scopedPath(scope, path)) !== canonical
    )
      throw new RuntimeServiceError("文件读取期间已变化，请重新读取。", 409);
    return { bytes: buffer.subarray(0, count), mode: after.mode };
  } finally {
    await fd.close();
  }
}
export async function readWorkspaceBytes(scope: WorkspaceScope, path: string, limit = imageLimit): Promise<Buffer> {
  return (await readWorkspaceSnapshot(scope, path, limit)).bytes;
}
export function decodeText(buffer: Buffer): string {
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error();
    return value;
  } catch {
    throw new RuntimeServiceError("文件不是可预览的 UTF-8 文本。", 415);
  }
}
export function workspaceImageMime(bytes: Buffer): ConversationImageMime | undefined {
  return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? "image/png"
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      ? "image/jpeg"
      : ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"))
        ? "image/gif"
        : bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP"
          ? "image/webp"
          : undefined;
}
export async function workspaceFile(scope: WorkspaceScope, path: string): Promise<WorkspaceFile> {
  const bytes = await readWorkspaceBytes(scope, path),
    hash = createHash("sha256").update(bytes).digest("hex");
  const mimeType = workspaceImageMime(bytes);
  if (mimeType)
    return { scope, path, bytes: bytes.length, hash, kind: "image", mimeType, data: bytes.toString("base64") };
  if (bytes.length > textLimit) throw new RuntimeServiceError("文本超过 1 MiB 预览限制。", 413);
  if (/\.svg$/i.test(path)) throw new RuntimeServiceError("不支持 SVG 预览。", 415);
  return { scope, path, bytes: bytes.length, hash, kind: "text", text: decodeText(bytes) };
}
export async function workspaceTree(scope: WorkspaceScope, path = "", cursor?: string): Promise<WorkspaceTree> {
  const canonical = await scopedPath(scope, path, true),
    info = await stat(canonical);
  if (!info.isDirectory()) throw new RuntimeServiceError("路径不是目录。", 422);
  const version = identity(info);
  let after = "";
  if (cursor) {
    try {
      const value = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (
        value.scopeId !== scope.scopeId ||
        value.path !== path ||
        value.version !== version ||
        typeof value.after !== "string"
      )
        throw new Error();
      after = value.after;
    } catch {
      throw new RuntimeServiceError("目录已变化或分页无效，请重新读取。", 409);
    }
  }
  const entries: WorkspaceTree["entries"] = [];
  for await (const entry of await opendir(canonical)) {
    if (entries.length >= 10000) throw new RuntimeServiceError("目录超过 10000 项，请选择子目录。", 413);
    const name = entry.name;
    entries.push({
      name,
      path: path ? `${path}/${name}` : name,
      kind: entry.isSymbolicLink() ? "symlink" : entry.isDirectory() ? "directory" : entry.isFile() ? "file" : "other",
    });
  }
  if (identity(await stat(canonical)) !== version || (await scopedPath(scope, path, true)) !== canonical)
    throw new RuntimeServiceError("目录读取期间已变化。", 409);
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const remaining = entries.filter((entry) => entry.name > after),
    page = remaining.slice(0, 200);
  return {
    scope,
    path,
    parent: path ? (posix.dirname(path) === "." ? "" : posix.dirname(path)) : null,
    entries: page,
    ...(remaining.length > 200
      ? {
          cursor: Buffer.from(
            JSON.stringify({ scopeId: scope.scopeId, path, version, after: page.at(-1)!.name }),
          ).toString("base64url"),
        }
      : {}),
  };
}

/** Read directory entries only, with a fixed traversal budget. Never follow directory links. */
export async function searchWorkspacePaths(scope: WorkspaceScope, query: string): Promise<WorkspacePathSearch> {
  if (typeof query !== "string" || query.length > 256 || query.includes("\0"))
    throw new RuntimeServiceError("路径搜索字词无效。", 400);
  const term = query.trim().toLowerCase();
  const showHidden = term.split("/").some((part) => part.startsWith("."));
  const entries: WorkspacePathSearch["entries"] = [];
  const pending = [""];
  let scanned = 0;
  let partial = false;
  for (let index = 0; index < pending.length && !partial; index++) {
    const parent = pending[index]!;
    const canonical = await scopedPath(scope, parent, true);
    if (canonical !== resolve(scope.root, parent)) continue;
    const version = identity(await stat(canonical));
    for await (const entry of await opendir(canonical)) {
      if (++scanned > 10_000) {
        partial = true;
        break;
      }
      if (entry.name.startsWith(".") && (!showHidden || entry.name.toLowerCase() === ".git")) continue;
      const path = parent ? `${parent}/${entry.name}` : entry.name;
      if (path.length > 4096) continue;
      const kind = entry.isDirectory() ? "directory" : entry.isFile() ? "file" : undefined;
      if (kind && path.toLowerCase().includes(term)) {
        if (entries.length === 40) {
          partial = true;
          break;
        }
        entries.push({ path, kind });
      }
      if (kind === "directory" && term) pending.push(path);
    }
    if (identity(await stat(canonical)) !== version || (await scopedPath(scope, parent, true)) !== canonical)
      throw new RuntimeServiceError("目录读取期间已变化，请重试。", 409);
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return { scope, entries, partial };
}
