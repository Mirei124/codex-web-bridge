import { isDeepStrictEqual } from "node:util";
import { canonicalServerOrigin } from "@cwb/runtime-core";
import { constants } from "node:fs";
import { lstat, mkdir, open, opendir } from "node:fs/promises";
import { dirname, join, parse, isAbsolute, resolve } from "node:path";
import type { LocalServerOperation } from "@cwb/desktop-contracts";
import { validServerPackageSummary } from "@cwb/runtime-core";
function fail(): never {
  throw Object.assign(Error("本机服务记录类型、格式或权限无效，未修改。"), { statusCode: 422 });
}
export const localOperationId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export async function privateDirectory(path: string) {
  if (!isAbsolute(path) || resolve(path) !== path || path.length > 4096 || /[\0\r\n]/.test(path)) fail();
  let current = parse(path).root;
  for (const part of path.slice(current.length).split("/").filter(Boolean)) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) fail();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(current, { mode: 0o700 });
    }
  }
  const info = await lstat(path);
  if (info.mode & 0o077 || info.isSymbolicLink() || info.uid !== process.getuid?.()) fail();
}
async function existingDirectory(path: string): Promise<boolean> {
  let current = parse(path).root;
  for (const part of path.slice(current.length).split("/").filter(Boolean)) {
    current = join(current, part);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) fail();
  }
  const info = await lstat(path);
  if (info.mode & 0o077 || info.uid !== process.getuid?.()) fail();
  return true;
}
export async function privateDirectoryIdentity(path: string): Promise<{ dev: number; ino: number } | undefined> {
  if (!(await existingDirectory(path))) return;
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid?.() || info.mode & 0o077) fail();
  return { dev: info.dev, ino: info.ino };
}
async function read(path: string): Promise<unknown | undefined> {
  if (!(await existingDirectory(dirname(path)))) return;
  let before;
  try {
    before = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.mode & 0o077 ||
    before.uid !== process.getuid?.() ||
    before.size > 65536
  )
    fail();
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const first = await handle.stat();
    if (
      !first.isFile() ||
      first.dev !== before.dev ||
      first.ino !== before.ino ||
      first.size !== before.size ||
      first.size > 65536 ||
      first.mtimeMs !== before.mtimeMs ||
      first.ctimeMs !== before.ctimeMs
    )
      fail();
    const bytes = Buffer.alloc(first.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const next = await handle.read(bytes, count, bytes.length - count, null);
      if (!next.bytesRead) break;
      count += next.bytesRead;
    }
    const last = await handle.stat(),
      final = await lstat(path);
    if (
      count !== first.size ||
      last.size !== first.size ||
      last.mtimeMs !== first.mtimeMs ||
      last.ctimeMs !== first.ctimeMs ||
      final.isSymbolicLink() ||
      final.ino !== first.ino ||
      final.dev !== first.dev
    )
      fail();
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, count)));
    } catch {
      return fail();
    }
  } finally {
    await handle.close();
  }
}
function valid(value: unknown): value is LocalServerOperation {
  if (
    !object(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "requestId",
          "action",
          "installId",
          "state",
          "createdAt",
          "updatedAt",
          "directory",
          "source",
          "expectedInstanceId",
          "status",
          "reason",
        ].includes(key),
    ) ||
    !localOperationId(value.requestId) ||
    !localOperationId(value.installId) ||
    !["install", "start", "stop"].includes(value.action as string) ||
    !["sending", "confirmed", "unknown"].includes(value.state as string) ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt))
  )
    return false;
  if (value.source !== undefined && !validServerPackageSummary(value.source)) return false;
  if (
    value.action === "install" &&
    (value.installId !== value.requestId || value.directory === undefined || value.source === undefined)
  )
    return false;
  if (
    value.directory !== undefined &&
    (typeof value.directory !== "string" ||
      !isAbsolute(value.directory) ||
      value.directory.length > 4096 ||
      /[\0\r\n]/.test(value.directory))
  )
    return false;
  if (value.expectedInstanceId !== undefined && !localOperationId(value.expectedInstanceId)) return false;
  if (
    value.reason !== undefined &&
    !["source-changed", "copy-unconfirmed", "command-unconfirmed", "interrupted"].includes(value.reason as string)
  )
    return false;
  if (
    value.updatedAt !== undefined &&
    (typeof value.updatedAt !== "string" || !Number.isFinite(Date.parse(value.updatedAt)))
  )
    return false;
  if (value.status !== undefined) {
    const status = value.status;
    if (
      !object(status) ||
      Object.keys(status).some(
        (key) => !["phase", "role", "instanceId", "pid", "address", "publicOrigin", "healthy", "cron"].includes(key),
      ) ||
      !["ready", "stopping", "stop_failed", "stopped"].includes(status.phase as string) ||
      !["running", "suspended"].includes(status.cron as string) ||
      (status.instanceId !== undefined && !localOperationId(status.instanceId)) ||
      (status.role !== undefined && status.role !== "primary") ||
      (status.pid !== undefined && (!Number.isSafeInteger(status.pid) || (status.pid as number) <= 0)) ||
      (status.address !== undefined && (typeof status.address !== "string" || status.address.length > 4096)) ||
      (status.publicOrigin !== undefined &&
        (typeof status.publicOrigin !== "string" || status.publicOrigin.length > 4096)) ||
      (status.healthy !== undefined && typeof status.healthy !== "boolean")
    )
      return false;
    if (status.instanceId === undefined) {
      if (
        Object.keys(status).sort().join(",") !== "cron,phase" ||
        status.phase !== "stopped" ||
        status.cron !== "suspended"
      )
        return false;
    } else if (
      status.role !== "primary" ||
      status.pid === undefined ||
      status.address === undefined ||
      status.healthy === undefined
    )
      return false;
  }
  if (value.status !== undefined) {
    const status = value.status as Record<string, unknown>;
    try {
      if (status.address !== undefined && canonicalServerOrigin(status.address as string) !== status.address)
        return false;
      if (
        status.publicOrigin !== undefined &&
        canonicalServerOrigin(status.publicOrigin as string) !== status.publicOrigin
      )
        return false;
    } catch {
      return false;
    }
  }
  return true;
}
function immutable(value: LocalServerOperation) {
  const { state: _state, updatedAt: _updatedAt, status: _status, reason: _reason, ...fixed } = value;
  return fixed;
}
// A writer exposes its exclusive file before it can finish writing and syncing.
// Share the queue across instances of the same ledger so local readers never inspect that intermediate state.
const ledgerAccess = new Map<string, Promise<void>>();

/** Immutable per-operation intent/outcome files; no SQLite, credentials, raw CLI output or replacement writes. */
export class LocalServerLedger {
  constructor(readonly directory: string) {}
  private async access<T>(operation: () => Promise<T>): Promise<T> {
    const key = resolve(this.directory);
    const current = (ledgerAccess.get(key) ?? Promise.resolve()).then(operation);
    const settled = current.then(
      () => {},
      () => {},
    );
    ledgerAccess.set(key, settled);
    try {
      return await current;
    } finally {
      if (ledgerAccess.get(key) === settled) ledgerAccess.delete(key);
    }
  }
  private path(kind: "install" | "service", id: string, outcome = false) {
    if (!localOperationId(id)) fail();
    return join(this.directory, kind, `${id}.${outcome ? "outcome" : "intent"}.json`);
  }
  get(id: string, isActive?: (id: string) => boolean): Promise<LocalServerOperation | null> {
    return this.access(() => this.getUnlocked(id, isActive));
  }
  private async getUnlocked(id: string, isActive?: (id: string) => boolean): Promise<LocalServerOperation | null> {
    for (const kind of ["install", "service"] as const) {
      const raw = await read(this.path(kind, id));
      if (raw === undefined) continue;
      if (
        !valid(raw) ||
        raw.requestId !== id ||
        raw.state !== "sending" ||
        (raw.action === "install") !== (kind === "install")
      )
        fail();
      const result = await read(this.path(kind, id, true));
      if (result !== undefined) {
        if (
          !valid(result) ||
          result.requestId !== id ||
          result.action !== raw.action ||
          result.installId !== raw.installId ||
          result.state === "sending" ||
          !isDeepStrictEqual(immutable(raw), immutable(result))
        )
          fail();
        return result;
      }
      return isActive?.(id) ? raw : { ...raw, state: "unknown", reason: "interrupted" };
    }
    return null;
  }
  private async write(path: string, value: LocalServerOperation) {
    await privateDirectory(dirname(path));
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > 65536 || !valid(value)) fail();
    const handle = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const directory = await open(dirname(path), constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
  begin(value: LocalServerOperation) {
    return this.access(async () => {
      if (value.state !== "sending" || (await this.getUnlocked(value.requestId)))
        throw Object.assign(Error("原本机操作已存在，请只读核对，不会重复执行。"), { statusCode: 409 });
      await this.write(this.path(value.action === "install" ? "install" : "service", value.requestId), value);
    });
  }
  finish(value: LocalServerOperation) {
    return this.access(async () => {
      if (value.state === "sending") fail();
      const original = await this.getUnlocked(value.requestId, () => true);
      if (
        !original ||
        original.state !== "sending" ||
        original.action !== value.action ||
        original.installId !== value.installId ||
        !isDeepStrictEqual(immutable(original), immutable(value))
      )
        fail();
      await this.write(this.path(value.action === "install" ? "install" : "service", value.requestId, true), value);
      return value;
    });
  }
  list(kind: "install" | "service", after?: string, isActive?: (id: string) => boolean) {
    return this.access(() => this.listUnlocked(kind, after, isActive));
  }
  private async listUnlocked(kind: "install" | "service", after?: string, isActive?: (id: string) => boolean) {
    if (after !== undefined && !localOperationId(after)) fail();
    const names: string[] = [];
    if (!(await existingDirectory(join(this.directory, kind)))) return { operations: [] };
    try {
      const dir = await opendir(join(this.directory, kind));
      let count = 0;
      for await (const file of dir) {
        if (++count > 10000) throw Object.assign(Error("本机记录过多，请使用更具体分页。"), { statusCode: 413 });
        const match = /^([a-f0-9-]+)\.intent\.json$/.exec(file.name);
        if (match && localOperationId(match[1]) && (!after || match[1] > after)) names.push(match[1]);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    names.sort();
    const chosen = names.slice(0, 50),
      operations: LocalServerOperation[] = [];
    for (const id of chosen) {
      const receipt = await this.getUnlocked(id, isActive);
      if (receipt) operations.push(receipt);
    }
    return { operations, ...(names.length > 50 ? { next: chosen.at(-1)! } : {}) };
  }
}
