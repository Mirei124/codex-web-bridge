import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { chmod, lstat, mkdtemp, realpath, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, parse } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
export interface LocalBrowserDescriptor {
  version: 1;
  runtimeInstanceId: string;
  socketPath: string;
  credentialFile: string;
}
export const localId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const invalid = (): never => {
  throw Error("Private local browser binding could not be validated");
};
export function privatePath(path: string, kind: "file" | "directory" | "socket") {
  if (!isAbsolute(path) || resolve(path) !== path || Buffer.byteLength(path) > 4096 || /[\0\r\n]/.test(path)) invalid();
  let cursor = parse(path).root;
  for (const part of path.slice(cursor.length).split("/").filter(Boolean)) {
    cursor = join(cursor, part);
    if (lstatSync(cursor).isSymbolicLink()) invalid();
  }
  const stat = lstatSync(path);
  if (
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o077 ||
    !(kind === "file" ? stat.isFile() : kind === "directory" ? stat.isDirectory() : stat.isSocket())
  )
    invalid();
  return stat;
}
function readPrivate(path: string, maximum: number): string {
  privatePath(dirname(path), "directory");
  const before = privatePath(path, "file");
  if (before.size > maximum) invalid();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino) invalid();
    const bytes = Buffer.alloc(maximum + 1);
    let count = 0,
      next: number;
    while (count < bytes.length && (next = readSync(fd, bytes, count, bytes.length - count, null)) > 0) count += next;
    const after = fstatSync(fd),
      final = privatePath(path, "file");
    if (
      count !== before.size ||
      count > maximum ||
      after.dev !== before.dev ||
      after.ino !== before.ino ||
      final.dev !== before.dev ||
      final.ino !== before.ino ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      after.ctimeMs !== before.ctimeMs
    )
      invalid();
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, count));
  } finally {
    closeSync(fd);
  }
}
export function readLocalBrowserDescriptor(path: string, expectedRuntimeInstanceId: string) {
  try {
    const value: unknown = JSON.parse(readPrivate(path, 16384));
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).sort().join(",") !== "credentialFile,runtimeInstanceId,socketPath,version"
    )
      invalid();
    const descriptor = value as LocalBrowserDescriptor;
    if (
      descriptor.version !== 1 ||
      !localId(descriptor.runtimeInstanceId) ||
      descriptor.runtimeInstanceId !== expectedRuntimeInstanceId ||
      typeof descriptor.socketPath !== "string" ||
      typeof descriptor.credentialFile !== "string" ||
      Buffer.byteLength(descriptor.socketPath) > 100 ||
      dirname(descriptor.socketPath) !== dirname(descriptor.credentialFile)
    )
      invalid();
    privatePath(dirname(descriptor.socketPath), "directory");
    const socket = privatePath(descriptor.socketPath, "socket");
    const secret = readPrivate(descriptor.credentialFile, 64).trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret) || Buffer.from(secret, "base64url").toString("base64url") !== secret)
      invalid();
    return {
      descriptor,
      key: Buffer.from(secret, "base64url"),
      verifySocket() {
        const current = privatePath(descriptor.socketPath, "socket");
        if (current.dev !== socket.dev || current.ino !== socket.ino) invalid();
      },
    };
  } catch {
    return invalid();
  }
}
export async function localBrowserResources(runtimeInstanceId: string, descriptorDirectory: string) {
  if (!localId(runtimeInstanceId)) invalid();
  privatePath(descriptorDirectory, "directory");
  const base = await realpath(tmpdir());
  const directory = await mkdtemp(join(base, "cwb-"));
  await chmod(directory, 0o700);
  const socketPath = join(directory, "s"),
    credentialFile = join(directory, "k"),
    descriptorPath = join(descriptorDirectory, `browser-provider-${runtimeInstanceId}.json`);
  const owned = new Map<string, { dev: number; ino: number }>();
  owned.set(directory, await lstat(directory));
  const check = async () => {
    for (const [path, expected] of owned) {
      let stat;
      try {
        stat = await lstat(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" && path !== directory) continue;
        throw error;
      }
      if (
        stat.isSymbolicLink() ||
        stat.dev !== expected.dev ||
        stat.ino !== expected.ino ||
        stat.uid !== process.getuid?.() ||
        stat.mode & 0o077
      )
        invalid();
    }
  };
  const cleanup = async () => {
    await check();
    for (const path of [descriptorPath, credentialFile, socketPath])
      if (owned.has(path))
        await unlink(path).catch((error) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        });
    await rmdir(directory);
  };
  try {
    if (Buffer.byteLength(socketPath) > 100) invalid();
    const key = randomBytes(32);
    await writeFile(credentialFile, key.toString("base64url") + "\n", { flag: "wx", mode: 0o600 });
    owned.set(credentialFile, privatePath(credentialFile, "file"));
    const descriptor: LocalBrowserDescriptor = { version: 1, runtimeInstanceId, socketPath, credentialFile };
    return {
      descriptor,
      descriptorPath,
      key,
      async publish() {
        await chmod(socketPath, 0o600);
        owned.set(socketPath, privatePath(socketPath, "socket"));
        await writeFile(descriptorPath, JSON.stringify(descriptor), { flag: "wx", mode: 0o600 });
        owned.set(descriptorPath, privatePath(descriptorPath, "file"));
      },
      check,
      cleanup,
    };
  } catch (error) {
    await cleanup().catch(() => {});
    throw error;
  }
}
