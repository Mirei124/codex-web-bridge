import { canonicalServerOrigin } from "@cwb/runtime-core";
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, parse, join } from "node:path";
import { privatePath } from "./browser-local-private.js";
import { validateLocalSocket } from "./local-http.js";

export function defaultServerConnectionPaths() {
  const dataDir = join(homedir(), ".local", "share", "cwb-server");
  return { dataDir, tokenFile: join(dataDir, "token"), connectionDescriptor: join(dataDir, "connection.json") };
}

const invalid = (): never => {
  throw Error("独立 Server 连接参数或私有凭据无效；未启动本机服务。");
};
function privateFile(path: string, maximum: number): string {
  if (!isAbsolute(path) || path.length > 4096 || /[\0\r\n]/.test(path)) invalid();
  let fd: number | undefined;
  try {
    let component = parse(path).root;
    for (const segment of path.slice(component.length).split("/").filter(Boolean)) {
      component = join(component, segment);
      if (lstatSync(component).isSymbolicLink()) invalid();
    }
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile() || before.mode & 0o077 || before.uid !== process.getuid?.() || before.size > maximum)
      invalid();
    const bytes = Buffer.alloc(maximum + 1);
    let count = 0,
      n: number;
    while (count < bytes.length && (n = readSync(fd, bytes, count, bytes.length - count, null)) > 0) count += n;
    const after = fstatSync(fd);
    if (
      count > maximum ||
      count !== before.size ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    )
      invalid();
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, count));
  } catch {
    return invalid();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
export function readServerToken(path: string): string {
  const token = privateFile(path, 16384).trim();
  if (!/^[A-Za-z0-9_-]{32,16384}$/.test(token)) invalid();
  return token;
}

function serverDescriptor(path: string, fields: string) {
  try {
    const value: unknown = JSON.parse(privateFile(path, 16384));
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== fields)
      invalid();
    const v = value as Record<string, unknown>;
    if (typeof v.origin !== "string" || typeof v.tokenFile !== "string") invalid();
    const origin = canonicalServerOrigin(v.origin as string);
    const url = new URL(origin);
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    if (port < 1 || port > 65535) invalid();
    return { origin, tokenFile: v.tokenFile as string, socketPath: v.socketPath };
  } catch {
    return invalid();
  }
}

export function readServerDescriptor(path: string): { origin: string; token: string } {
  const { origin, tokenFile } = serverDescriptor(path, "origin,tokenFile");
  return { origin, token: readServerToken(tokenFile) };
}

export function readLocalServerDescriptor(path: string): { origin: string; token: string; socketPath: string } {
  try {
    privatePath(dirname(path), "directory");
    const { origin, tokenFile, socketPath } = serverDescriptor(path, "origin,socketPath,tokenFile");
    if (
      new URL(origin).hostname !== "127.0.0.1" ||
      !origin.startsWith("http:") ||
      typeof socketPath !== "string" ||
      Buffer.byteLength(socketPath) > 100
    )
      return invalid();
    validateLocalSocket(socketPath);
    return { origin, token: readServerToken(tokenFile), socketPath };
  } catch {
    return invalid();
  }
}
