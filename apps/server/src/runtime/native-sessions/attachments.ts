import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { crc32 } from "node:zlib";
import {
  conversationImageByteLimit,
  conversationImageCountLimit,
  nativeImageChunkBytes,
  type NativePathReferences,
  type NativeSessionInputs,
  type NativeSessionCacheTarget,
} from "@cwb/runtime-core";
import { parseUploadedImage } from "../conversation-images/bytes.js";
import { RuntimeServiceError } from "../service-errors.js";
import { scopedPath, searchWorkspacePaths } from "../workspaces/files.js";

const stale = () => new RuntimeServiceError("工作目录或引用路径已变化，请重新选择。", 409);
const invalidImage = () => new RuntimeServiceError("图片分片无效、不完整或与原上传不一致。", 400);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const retention = 24 * 60 * 60 * 1000;

function hasIntactPngChunks(bytes: Buffer) {
  let hasImageData = false;
  // The shared upload validator verified the eight-byte PNG signature and the byte limit.
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const dataEnd = offset + 8 + length;
    if (dataEnd + 4 > bytes.length) return false;
    if (offset === 8 ? type !== "IHDR" || length !== 13 : type === "IHDR") return false;
    if (/^[A-Z]/.test(type) && crc32(bytes.subarray(offset + 4, dataEnd)) !== bytes.readUInt32BE(dataEnd)) return false;
    if (type === "IDAT" && length > 0) hasImageData = true;
    // Native uploads may already include trailing padding after a complete PNG.
    if (type === "IEND") return length === 0 && hasImageData;
    offset = dataEnd + 4;
  }
  return false;
}

export function parseNativeImage(data: string) {
  const image = parseUploadedImage(data);
  if (image.mimeType === "image/png" && !hasIntactPngChunks(image.bytes))
    throw new RuntimeServiceError("图片已损坏或格式无效。", 415);
  return image;
}

export class NativeAttachments {
  private nextSweep = 0;
  constructor(
    private readonly directory: string,
    private readonly executionState: (requestId: string) => string | undefined,
    private readonly assertWritable: () => void,
  ) {}

  upload(scope: string, input: NativeSessionInputs["uploadImage"]) {
    this.assertWritable();
    const { requestId, imageId, data, offset, total } = input;
    if (this.executionState(requestId)) throw new RuntimeServiceError("原生发送身份已使用，请核对原结果。", 409);
    if (
      total < 1 ||
      total > conversationImageByteLimit ||
      offset % nativeImageChunkBytes !== 0 ||
      offset >= total ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
    )
      throw invalidImage();
    const bytes = Buffer.from(data, "base64");
    if (bytes.length !== Math.min(total - offset, nativeImageChunkBytes) || bytes.toString("base64") !== data)
      throw invalidImage();
    this.sweep();
    const folder = this.folder(scope, requestId);
    if (readdirSync(this.directory).some((entry) => entry.startsWith(requestId + ".") && entry !== basename(folder)))
      throw new RuntimeServiceError("图片上传已绑定另一个原生会话或目录。", 409);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const prior = readdirSync(folder).filter((file) => !file.endsWith(".tmp"));
    const filename = `${imageId}.${total}`;
    const existing = prior.find((file) => file.startsWith(imageId + "."));
    if ((existing && existing !== filename) || (!existing && prior.length >= conversationImageCountLimit))
      throw invalidImage();
    const destination = join(folder, filename);
    const before = existing ? readFileSync(destination) : Buffer.alloc(0);
    if (offset < before.length) {
      if (!before.subarray(offset, offset + bytes.length).equals(bytes)) throw invalidImage();
      if (before.length === total) parseNativeImage(before.toString("base64"));
      return { accepted: true as const };
    }
    if (offset !== before.length) throw invalidImage();
    const next = Buffer.concat([before, bytes]);
    if (next.length === total) parseNativeImage(next.toString("base64"));
    const temporary = join(folder, randomUUID() + ".tmp");
    try {
      writeFileSync(temporary, next, { flag: "wx", mode: 0o600 });
      renameSync(temporary, destination);
    } finally {
      rmSync(temporary, { force: true });
    }
    return { accepted: true as const };
  }

  read(scope: string, requestId: string, ids: readonly string[]) {
    const folder = this.folder(scope, requestId);
    let files: string[];
    try {
      files = readdirSync(folder);
    } catch {
      throw invalidImage();
    }
    return ids.map((id) => {
      const filename = files.find((file) => file.startsWith(id + "."));
      if (!filename) throw invalidImage();
      const file = join(folder, filename);
      const size = lstatSync(file).size;
      if (size < 1 || size > conversationImageByteLimit || size !== Number(filename.split(".")[1]))
        throw invalidImage();
      const data = readFileSync(file).toString("base64");
      return { data, mimeType: parseNativeImage(data).mimeType };
    });
  }

  release(requestId: string) {
    try {
      for (const entry of readdirSync(this.directory, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith(requestId + "."))
          rmSync(join(this.directory, entry.name), { recursive: true, force: true });
      }
    } catch {
      // Upload-time sweeping can retry cleanup; the terminal execution receipt remains authoritative.
    }
  }

  private folder(scope: string, requestId: string) {
    return join(this.directory, `${requestId}.${hash(scope)}`);
  }

  private sweep() {
    const now = Date.now();
    if (now < this.nextSweep) return;
    this.nextSweep = now + 60 * 60 * 1000;
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    for (const file of readdirSync(this.directory, { withFileTypes: true })) {
      if (!file.isDirectory()) continue;
      const requestId = file.name.split(".")[0]!;
      const state = this.executionState(requestId);
      const path = join(this.directory, file.name);
      if (state !== "active" && state !== "queued" && now - statSync(path).mtimeMs > retention)
        rmSync(path, { recursive: true, force: true });
    }
  }
}

export function nativeAssociationAttachmentKey({ associationId, source }: NativeSessionCacheTarget) {
  return JSON.stringify([associationId, source.deviceId, source.engine, source.environmentId]);
}

export function nativeAttachmentScope(cwd: string, key: string) {
  try {
    const root = realpathSync(cwd);
    const dir = statSync(root, { bigint: true });
    if (!dir.isDirectory()) throw stale();
    const identity = [String(dir.dev), String(dir.ino)];
    return { conversationId: "", cwd, root, identity, scopeId: hash([key, root, ...identity]) };
  } catch {
    throw stale();
  }
}

export async function nativePathSearch(cwd: string, key: string, query: string) {
  const scope = nativeAttachmentScope(cwd, key);
  const { entries, partial } = await searchWorkspacePaths(scope, query);
  if (nativeAttachmentScope(cwd, key).scopeId !== scope.scopeId) throw stale();
  return { scopeId: scope.scopeId, entries, partial };
}

export async function nativeReferenceText(
  scope: ReturnType<typeof nativeAttachmentScope>,
  references: NativePathReferences,
  text: string,
) {
  if (scope.scopeId !== references.scopeId) throw stale();
  let cursor = 0;
  const output: string[] = [];
  for (const { start, end, path, kind } of references.entries) {
    if (start < cursor || end > text.length || start >= end || text.slice(start, end) !== path) throw stale();
    const canonical = await scopedPath(scope, path);
    const file = await lstat(canonical).catch(() => {
      throw stale();
    });
    if (canonical !== resolve(scope.root, path) || !(kind === "directory" ? file.isDirectory() : file.isFile()))
      throw stale();
    output.push(text.slice(cursor, start), canonical);
    cursor = end;
  }
  const current = await stat(scope.root, { bigint: true }).catch(() => {
    throw stale();
  });
  if (
    (await realpath(scope.cwd).catch(() => {
      throw stale();
    })) !== scope.root ||
    !current.isDirectory() ||
    String(current.dev) !== scope.identity[0] ||
    String(current.ino) !== scope.identity[1]
  )
    throw stale();
  output.push(text.slice(cursor));
  return output.join("");
}
