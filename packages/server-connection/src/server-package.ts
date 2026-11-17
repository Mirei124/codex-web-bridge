import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import type { Stats } from "node:fs";
import { isAbsolute, join, parse, resolve } from "node:path";
import { createHash } from "node:crypto";

export const serverPackageNames = [
  "cwb-server",
  "README.txt",
  "THIRD_PARTY_NOTICES.txt",
  "SHA256SUMS",
  "manifest.json",
] as const;
export type ServerPackageName = (typeof serverPackageNames)[number];
const maximum: Record<ServerPackageName, number> = {
  "cwb-server": 250_000_000,
  "README.txt": 1_000_000,
  "THIRD_PARTY_NOTICES.txt": 64_000_000,
  SHA256SUMS: 1024,
  "manifest.json": 4_194_304,
};
const modes: Record<ServerPackageName, number> = {
  "cwb-server": 0o755,
  "README.txt": 0o644,
  "THIRD_PARTY_NOTICES.txt": 0o644,
  SHA256SUMS: 0o644,
  "manifest.json": 0o644,
};
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function invalid(message = "Server 五文件包无效或读取期间已变化。", statusCode = 422): never {
  throw Object.assign(Error(message), { statusCode });
}
interface Identity {
  dev: number;
  ino: number;
  size: number;
  mode: number;
  mtimeMs: number;
  ctimeMs: number;
}
const identity = (info: Stats): Identity => ({
  dev: info.dev,
  ino: info.ino,
  size: info.size,
  mode: info.mode,
  mtimeMs: info.mtimeMs,
  ctimeMs: info.ctimeMs,
});
const same = (a: Identity, b: Identity) =>
  Object.keys(a).every((key) => a[key as keyof Identity] === b[key as keyof Identity]);
export interface ServerPackageFile {
  readonly name: ServerPackageName;
  readonly bytes: number;
  readonly sha256: string;
  readonly mode: number;
  readonly identity: Identity;
}
export interface ValidatedServerPackage {
  readonly directory: string;
  readonly directoryIdentity: Identity;
  readonly bundleHash: string;
  readonly buildId: string;
  readonly files: readonly ServerPackageFile[];
}
async function directory(path: string) {
  if (typeof path !== "string" || !isAbsolute(path) || path.length > 4096 || /[\0\r\n]/.test(path))
    invalid("包来源必须为主 Server 上的绝对目录。", 400);
  const canonical = resolve(path);
  let component = parse(canonical).root;
  for (const part of canonical.slice(component.length).split("/").filter(Boolean)) {
    component = join(component, part);
    const info = await lstat(component);
    if (!info.isDirectory() || info.isSymbolicLink()) invalid("包来源不能经过符号链接。");
  }
  const info = await lstat(canonical);
  if (!info.isDirectory() || info.mode & 0o022) invalid("包目录不能被组或其他用户写入。");
  const names = (await readdir(canonical)).sort();
  if (JSON.stringify(names) !== JSON.stringify([...serverPackageNames].sort()))
    invalid("请选择只含正式五文件的 Server 包目录。");
  return { canonical, info: identity(info) };
}
async function read(
  directory: string,
  name: ServerPackageName,
  expected?: Identity,
  consume?: (chunk: Uint8Array) => Promise<void>,
) {
  const path = join(directory, name),
    before = await lstat(path);
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.size <= 0 ||
    before.size > maximum[name] ||
    (before.mode & 0o7777) !== modes[name]
  )
    invalid();
  if (expected && !same(expected, identity(before))) invalid("包来源已变化，请重新选择并确认。", 409);
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const start = await fd.stat();
    if (!start.isFile() || !same(identity(start), identity(before)) || start.size <= 0 || start.size > maximum[name])
      invalid();
    const hash = createHash("sha256"),
      buffer = Buffer.alloc(Math.min(start.size + 1, 65536)),
      chunks: Buffer[] = [];
    let bytes = 0;
    let header = Buffer.alloc(0);
    while (true) {
      const { bytesRead } = await fd.read(buffer, 0, Math.min(buffer.length, start.size - bytes + 1), null);
      if (!bytesRead) break;
      bytes += bytesRead;
      if (bytes > start.size) invalid();
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      if (header.length < 64) header = Buffer.concat([header, chunk.subarray(0, 64 - header.length)]);
      if (name === "manifest.json" || name === "SHA256SUMS") chunks.push(Buffer.from(chunk));
      if (consume) await consume(chunk);
    }
    const end = await fd.stat(),
      after = await lstat(path);
    if (
      bytes !== start.size ||
      !same(identity(start), identity(end)) ||
      !same(identity(start), identity(after)) ||
      after.isSymbolicLink()
    )
      invalid();
    return {
      file: { name, bytes, sha256: hash.digest("hex"), mode: modes[name], identity: Object.freeze(identity(start)) },
      text: chunks.length ? new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)) : undefined,
      header,
    };
  } finally {
    await fd.close();
  }
}
/** Integrity/format checks only. This does not authenticate a publisher or execute the selected binary. */
export async function validateServerPackage(path: string): Promise<ValidatedServerPackage> {
  try {
    const source = await directory(path),
      manifest = await read(source.canonical, "manifest.json");
    const value: unknown = JSON.parse(manifest.text!);
    const allowed = [
      "formatVersion",
      "product",
      "target",
      "distribution",
      "buildId",
      "binarySha256",
      "base",
      "sqlite",
      "baseAudit",
      "lockSha256",
      "bundleSha256",
      "buildTools",
      "closedInputs",
      "dependencies",
      "nodeLicenseSha256",
      "automaticChecks",
      "fullRuntimeValidation",
      "bundled",
      "external",
      "excluded",
      "optionalNativeAccelerators",
      "nativeCache",
      "publication",
      "artifacts",
    ];
    if (
      !object(value) ||
      Object.keys(value).some((key) => !allowed.includes(key)) ||
      value.formatVersion !== 1 ||
      value.product !== "cwb-server" ||
      value.target !== "linux-x64" ||
      value.distribution !== "single-executable" ||
      !digest(value.buildId) ||
      !digest(value.binarySha256) ||
      !Array.isArray(value.artifacts) ||
      value.artifacts.length !== 4
    )
      invalid("只支持正式 Linux x64 Server 五文件包。");
    const artifacts = new Map<ServerPackageName, { bytes: number; sha256: string }>();
    for (const item of value.artifacts) {
      if (
        !object(item) ||
        Object.keys(item).sort().join(",") !== "bytes,mode,name,sha256" ||
        !serverPackageNames.slice(0, 4).includes(item.name as ServerPackageName) ||
        artifacts.has(item.name as ServerPackageName) ||
        !Number.isSafeInteger(item.bytes) ||
        (item.bytes as number) <= 0 ||
        !digest(item.sha256) ||
        item.mode !== modes[item.name as ServerPackageName].toString(8)
      )
        invalid();
      artifacts.set(item.name as ServerPackageName, { bytes: item.bytes as number, sha256: item.sha256 });
    }
    const files: ServerPackageFile[] = [];
    for (const name of serverPackageNames.slice(0, 4)) {
      const result = await read(source.canonical, name),
        expected = artifacts.get(name);
      if (!expected || result.file.bytes !== expected.bytes || result.file.sha256 !== expected.sha256)
        invalid("包文件与原始 manifest 的大小或 SHA256 不一致。");
      if (
        name === "cwb-server" &&
        (result.header.length < 64 ||
          result.header.subarray(0, 4).toString("hex") !== "7f454c46" ||
          result.header[4] !== 2 ||
          result.header[5] !== 1 ||
          result.header.readUInt16LE(18) !== 62 ||
          result.file.sha256 !== value.binarySha256)
      )
        invalid("Server 不是匹配的 Linux x64 ELF 文件。");
      if (name === "SHA256SUMS" && result.text !== `${value.binarySha256}  cwb-server\n`)
        invalid("SHA256SUMS 与二进制不一致。");
      files.push(Object.freeze(result.file));
    }
    files.push(Object.freeze(manifest.file));
    const final = await directory(source.canonical);
    if (!same(source.info, final.info)) invalid();
    const bundleHash = createHash("sha256")
      .update(JSON.stringify(files.map(({ name, bytes, sha256, mode }) => ({ name, bytes, sha256, mode }))))
      .digest("hex");
    return Object.freeze({
      directory: source.canonical,
      directoryIdentity: Object.freeze(source.info),
      buildId: value.buildId,
      bundleHash,
      files: Object.freeze(files),
    });
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) throw error;
    return invalid();
  }
}
export async function assertServerPackageUnchanged(source: ValidatedServerPackage) {
  try {
    const checked = await validateServerPackage(source.directory);
    if (
      checked.bundleHash !== source.bundleHash ||
      !same(checked.directoryIdentity, source.directoryIdentity) ||
      checked.files.some((file, index) => !same(file.identity, source.files[index]!.identity))
    )
      throw Error();
  } catch {
    invalid("包来源已变化或不可用，请重新选择并确认。", 409);
  }
}
export async function streamServerPackageFile(
  source: ValidatedServerPackage,
  name: ServerPackageName,
  consume: (chunk: Uint8Array) => Promise<void>,
) {
  const expected = source.files.find((file) => file.name === name);
  if (!expected) invalid();
  const result = await read(source.directory, name, expected.identity, consume);
  if (result.file.sha256 !== expected.sha256) invalid("上传期间包来源已变化；目标需只读核对。", 409);
}
