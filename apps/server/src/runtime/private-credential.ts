import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, type Stats } from "node:fs";
import { isAbsolute, join, parse } from "node:path";
export const credentialFailure = "Private runtime credential could not be read safely";
const fail = (): never => {
  throw Error(credentialFailure);
};
const privatePath = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 4096 && isAbsolute(value) && !/[\0\r\n]/.test(value);
export function credentialOptions(args: readonly string[]) {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i],
      value = args[i + 1];
    if (!key || !["--data-dir", "--role", "--instance-id", "--token-file"].includes(key) || !value || flags.has(key))
      fail();
    flags.set(key, value);
  }
  const dataDir = flags.get("--data-dir"),
    tokenFile = flags.get("--token-file"),
    instanceId = flags.get("--instance-id");
  if (
    flags.size !== 4 ||
    flags.get("--role") !== "worker" ||
    !privatePath(dataDir) ||
    !privatePath(tokenFile) ||
    !instanceId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(instanceId)
  )
    fail();
  return { dataDir: dataDir!, tokenFile: tokenFile!, instanceId: instanceId! };
}
const sameInode = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
/** Fixed bounded local read. The caller must verify the live worker both before and after reading. */
export function readPrivateCredential(path: string): string {
  if (!privatePath(path)) fail();
  let fd: number | undefined;
  const bytes = Buffer.alloc(16_385);
  try {
    let component = parse(path).root;
    const chain: Array<{ path: string; info: Stats }> = [];
    for (const segment of path.slice(component.length).split("/").filter(Boolean)) {
      component = join(component, segment);
      const info = lstatSync(component);
      if (info.isSymbolicLink()) fail();
      chain.push({ path: component, info });
    }
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (
      !before.isFile() ||
      before.uid !== process.getuid?.() ||
      before.mode & 0o7177 ||
      before.size > 16_384 ||
      !chain.length ||
      !sameInode(before, chain.at(-1)!.info)
    )
      fail();
    let count = 0,
      n: number;
    while (count < bytes.length && (n = readSync(fd, bytes, count, bytes.length - count, null)) > 0) count += n;
    const after = fstatSync(fd);
    if (
      count !== before.size ||
      count > 16_384 ||
      !sameInode(before, after) ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    )
      fail();
    for (const entry of chain) {
      const current = lstatSync(entry.path);
      if (current.isSymbolicLink() || !sameInode(current, entry.info)) fail();
    }
    const token = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, count)).trim();
    if (!/^[A-Za-z0-9_-]{32,16384}$/.test(token)) fail();
    return token;
  } catch {
    return fail();
  } finally {
    bytes.fill(0);
    if (fd !== undefined) closeSync(fd);
  }
}
