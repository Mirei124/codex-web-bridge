import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { isAbsolute, parse, join } from "node:path";
const invalid = (): never => {
  throw Error("独立 Server 连接参数或私有凭据无效；未启动本机服务。");
};
/** Chromium flags are transport/startup controls, never application options. */
export function serverConnectionArgument(argv: readonly string[], defaultApp: boolean): string | undefined {
  const args = argv.slice(defaultApp ? 2 : 1);
  let descriptor: string | undefined;
  const switches = new Set(["no-sandbox", "disable-gpu", "disable-dev-shm-usage", "enable-logging"]);
  const values = new Set(["ozone-platform", "remote-debugging-address", "remote-debugging-port", "lang"]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--server-connection") {
      if (descriptor || !args[i + 1] || !isAbsolute(args[i + 1]!)) invalid();
      descriptor = args[++i];
    } else {
      const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
      if (!match) return invalid();
      if (switches.has(match[1]!) && match[2] === undefined) continue;
      if (values.has(match[1]!)) {
        if (match[2] !== undefined ? match[2]!.length > 0 : !!args[i + 1] && !args[i + 1]!.startsWith("--")) {
          if (match[2] === undefined) i++;
          continue;
        }
      }
      invalid();
    }
  }
  return descriptor;
}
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
export function readServerDescriptor(path: string): { origin: string; token: string } {
  try {
    const value: unknown = JSON.parse(privateFile(path, 16384));
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).sort().join(",") !== "origin,tokenFile"
    )
      invalid();
    const v = value as Record<string, unknown>;
    if (
      typeof v.origin !== "string" ||
      !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(v.origin) ||
      typeof v.tokenFile !== "string"
    )
      invalid();
    const port = Number(new URL(v.origin as string).port || 80);
    if (port < 1 || port > 65535) invalid();
    const token = privateFile(v.tokenFile as string, 16384).trim();
    if (!/^[A-Za-z0-9_-]{32,16384}$/.test(token)) invalid();
    return { origin: v.origin as string, token };
  } catch {
    return invalid();
  }
}
