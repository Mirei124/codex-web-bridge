import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, opendir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { groupAttachmentFetchLimit } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";

export const attachmentChunkBytes = 384 * 1024;

export type AttachmentFrame =
  | { readonly kind: "file" | "directory"; readonly path: string }
  | { readonly kind: "bytes"; readonly data: string }
  | { readonly kind: "end" };

const failure = () => new RuntimeServiceError("群附件已变化、不可用或超过取回限制。", 409);

function entryPath(value: string) {
  return (
    value.length > 0 &&
    value.length <= 4096 &&
    !isAbsolute(value) &&
    !value.includes("\0") &&
    !value.includes("\\") &&
    value.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git")
  );
}

export function validAttachmentFrame(value: unknown): value is AttachmentFrame {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (item.kind === "end") return Object.keys(item).length === 1;
  if (Object.keys(item).length !== 2) return false;
  if (item.kind === "file" || item.kind === "directory") return typeof item.path === "string" && entryPath(item.path);
  return (
    item.kind === "bytes" &&
    typeof item.data === "string" &&
    !!item.data.length &&
    item.data.length <= (attachmentChunkBytes * 4) / 3 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(item.data)
  );
}

function stamp(info: Awaited<ReturnType<typeof stat>>) {
  return `${info.dev}:${info.ino}:${info.mode}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
}

export async function* streamWorkspaceAttachment(
  root: string,
  kind: "file" | "directory",
): AsyncGenerator<AttachmentFrame> {
  let budget = groupAttachmentFetchLimit;
  const within = async function* (absolute: string, expected?: "file" | "directory"): AsyncGenerator<AttachmentFrame> {
    if ((await realpath(absolute)) !== absolute) throw failure();
    const before = await lstat(absolute);
    const path = relative(dirname(root), absolute).split(sep).join("/");
    if (!entryPath(path)) throw failure();
    if (before.isDirectory() && expected !== "file") {
      yield { kind: "directory", path };
      const directory = await opendir(absolute);
      for await (const entry of directory) yield* within(join(absolute, entry.name));
    } else if (before.isFile() && expected !== "directory") {
      if (before.size > budget) throw failure();
      const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        if (stamp(await file.stat()) !== stamp(before)) throw failure();
        yield { kind: "file", path };
        const bytes = Buffer.allocUnsafe(Math.min(attachmentChunkBytes, before.size));
        for (let offset = 0; offset < before.size;) {
          const { bytesRead } = await file.read(bytes, 0, Math.min(bytes.length, before.size - offset), offset);
          if (!bytesRead) throw failure();
          offset += bytesRead;
          budget -= bytesRead;
          yield { kind: "bytes", data: bytes.subarray(0, bytesRead).toString("base64") };
        }
        if (stamp(await file.stat()) !== stamp(before)) throw failure();
      } finally {
        await file.close();
      }
    } else throw failure();
    if ((await realpath(absolute)) !== absolute || stamp(await lstat(absolute)) !== stamp(before)) throw failure();
  };
  yield* within(root, kind);
  yield { kind: "end" };
}

export async function* streamAttachmentBytes(name: string, bytes: Uint8Array): AsyncGenerator<AttachmentFrame> {
  if (!entryPath(name) || basename(name) !== name) throw failure();
  yield { kind: "file", path: name };
  for (let offset = 0; offset < bytes.length; offset += attachmentChunkBytes)
    yield {
      kind: "bytes",
      data: Buffer.from(bytes.subarray(offset, offset + attachmentChunkBytes)).toString("base64"),
    };
  yield { kind: "end" };
}

export class AttachmentReceiver {
  private bytes = 0;
  private readonly roots = new Map<string, string>();
  private file: string | undefined;
  private current?: string;
  private finished?: string;

  private constructor(private readonly stage: string) {}

  static async create(root: string, executionId: string) {
    const output = join(root, executionId);
    await mkdir(output, { recursive: true, mode: 0o700 });
    return new AttachmentReceiver(await mkdtemp(join(output, ".incoming-")));
  }

  async accept(id: string, frame: AttachmentFrame) {
    if (!validAttachmentFrame(frame)) throw failure();
    if (frame.kind === "end") {
      if (this.current !== id || !this.roots.has(id)) throw failure();
      this.current = undefined;
      this.file = undefined;
      return;
    }
    if (this.current !== id) {
      if (this.current || this.roots.has(id) || frame.kind === "bytes") throw failure();
      this.roots.set(id, frame.path);
      this.current = id;
      await mkdir(join(this.stage, id));
    }
    if (frame.kind === "bytes") {
      if (!this.file) throw failure();
      const bytes = Buffer.from(frame.data, "base64");
      this.bytes += bytes.length;
      if (this.bytes > groupAttachmentFetchLimit || bytes.toString("base64") !== frame.data) throw failure();
      await writeFile(this.file, bytes, { flag: "a", mode: 0o600 });
      return;
    }
    const root = this.roots.get(id)!;
    if (frame.path !== root && !frame.path.startsWith(root + "/")) throw failure();
    const path = resolve(this.stage, id, frame.path);
    if (frame.kind === "directory") {
      this.file = undefined;
      await mkdir(path, { mode: 0o700 });
    } else {
      await writeFile(path, "", { flag: "wx", mode: 0o600 });
      this.file = path;
    }
  }

  async finish(expected: readonly string[]) {
    if (this.current || expected.length !== this.roots.size || expected.some((id) => !this.roots.has(id)))
      throw failure();
    const finished = this.stage.replace(/\.incoming-([^/]+)$/, "received-$1");
    await rename(this.stage, finished);
    this.finished = finished;
    return expected.map((id) => ({ id, path: join(finished, id, this.roots.get(id)!) }));
  }

  discard(includeFinished = false) {
    return rm(includeFinished && this.finished ? this.finished : this.stage, { recursive: true, force: true });
  }
}
