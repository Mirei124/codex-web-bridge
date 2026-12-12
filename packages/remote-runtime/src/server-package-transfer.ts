import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { SFTPWrapper, Stats } from "ssh2";

const names = ["cwb-server", "README.txt", "THIRD_PARTY_NOTICES.txt", "SHA256SUMS", "manifest.json"] as const;
export interface TransferFile {
  name: (typeof names)[number];
  bytes: number;
  sha256: string;
  mode: number;
}
export interface PackageTransferSource {
  files: readonly TransferFile[];
  stream(name: TransferFile["name"], consume: (chunk: Uint8Array) => Promise<void>): Promise<void>;
}
const invalid = (): never => {
  throw Error("Server package transfer could not be confirmed; preserve the target for read-only verification.");
};
function targetPath(target: string) {
  if (
    typeof target !== "string" ||
    !posix.isAbsolute(target) ||
    target === "/" ||
    target.length > 4096 ||
    /[\0\r\n]/.test(target) ||
    posix.normalize(target) !== target
  )
    invalid();
}
function filesValid(files: readonly TransferFile[]) {
  const expected = files.length === 3 ? ["cwb-server", "SHA256SUMS", "manifest.json"] : names;
  if (
    files.length !== expected.length ||
    files.some(
      (file, index) =>
        file.name !== expected[index] ||
        !Number.isSafeInteger(file.bytes) ||
        file.bytes <= 0 ||
        file.bytes > 250_000_000 ||
        !/^[a-f0-9]{64}$/.test(file.sha256) ||
        file.mode !== (index === 0 ? 0o755 : 0o644),
    )
  )
    invalid();
}
/** Fixed package transport only. No removal, replacement, command execution or retry. */
export class ServerPackageTransfer {
  constructor(private readonly sftp: SFTPWrapper) {}
  private operation<T>(start: (done: (error: Error | null | undefined, value: T) => void) => void): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.sftp.end();
        reject(Error("Server package SFTP response was not confirmed."));
      }, 15000);
      try {
        start((error, value) => {
          clearTimeout(timer);
          if (error) reject(Error("Server package SFTP response was not confirmed."));
          else resolve(value);
        });
      } catch {
        clearTimeout(timer);
        reject(Error("Server package SFTP response was not confirmed."));
      }
    });
  }
  private stat(path: string) {
    return this.operation<Stats>((done) => this.sftp.lstat(path, done));
  }
  private async ancestors(target: string) {
    let current = "/";
    for (const component of posix.dirname(target).split("/").filter(Boolean)) {
      current = posix.join(current, component);
      const info = await this.stat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) invalid();
    }
  }
  async install(target: string, source: PackageTransferSource): Promise<void> {
    targetPath(target);
    filesValid(source.files);
    await this.ancestors(target);
    // mkdir itself is the exclusive reservation. An existing directory is never accepted.
    await this.operation<void>((done) => this.sftp.mkdir(target, { mode: 0o700 }, (error) => done(error, undefined)));
    const info = await this.stat(target);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o7777) !== 0o700) invalid();
    for (const file of source.files) {
      const path = posix.join(target, file.name);
      const handle = await this.operation<Buffer>((done) => this.sftp.open(path, "wx", { mode: file.mode }, done));
      let position = 0;
      const hash = createHash("sha256");
      try {
        await source.stream(file.name, async (chunk) => {
          if (chunk.byteLength > 65536 || position + chunk.byteLength > file.bytes) invalid();
          const buffer = Buffer.from(chunk);
          hash.update(buffer);
          await this.operation<void>((done) =>
            this.sftp.write(handle, buffer, 0, buffer.length, position, (error) => done(error, undefined)),
          );
          position += buffer.length;
        });
        if (position !== file.bytes || hash.digest("hex") !== file.sha256) invalid();
      } finally {
        // A failed close is not proof of a failed write; leave every target file untouched.
        await this.operation<void>((done) => this.sftp.close(handle, (error) => done(error, undefined)));
      }
      await this.verifyFile(path, file);
    }
    await this.inspect(target, source.files);
  }
  private async verifyFile(path: string, file: TransferFile) {
    const before = await this.stat(path);
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.size !== file.bytes ||
      (before.mode & 0o7777) !== file.mode
    )
      invalid();
    const handle = await this.operation<Buffer>((done) => this.sftp.open(path, "r", done));
    try {
      const opened = await this.operation<Stats>((done) => this.sftp.fstat(handle, done));
      if (!opened.isFile() || opened.size !== file.bytes || (opened.mode & 0o7777) !== file.mode) invalid();
      const hash = createHash("sha256"),
        buffer = Buffer.alloc(65536);
      let position = 0;
      while (position < file.bytes) {
        const length = Math.min(buffer.length, file.bytes - position);
        const count = await this.operation<number>((done) =>
          this.sftp.read(handle, buffer, 0, length, position, (error, count) => done(error, count)),
        );
        if (count <= 0 || count > length) invalid();
        hash.update(buffer.subarray(0, count));
        position += count;
      }
      const after = await this.operation<Stats>((done) => this.sftp.fstat(handle, done)),
        pathAfter = await this.stat(path);
      if (
        hash.digest("hex") !== file.sha256 ||
        !after.isFile() ||
        after.size !== file.bytes ||
        after.mtime !== opened.mtime ||
        after.mode !== opened.mode ||
        !pathAfter.isFile() ||
        pathAfter.isSymbolicLink() ||
        pathAfter.size !== file.bytes ||
        pathAfter.mode !== opened.mode ||
        pathAfter.mtime !== opened.mtime
      )
        invalid();
    } finally {
      await this.operation<void>((done) => this.sftp.close(handle, (error) => done(error, undefined)));
    }
  }
  async inspect(target: string, files: readonly TransferFile[]): Promise<void> {
    targetPath(target);
    filesValid(files);
    await this.ancestors(target);
    const directory = await this.stat(target);
    if (!directory.isDirectory() || directory.isSymbolicLink() || (directory.mode & 0o7777) !== 0o700) invalid();
    const handle = await this.operation<Buffer>((done) => this.sftp.opendir(target, done));
    const found = new Set<string>();
    try {
      let eof = false;
      for (let page = 0; page < 8; page++) {
        const listing = await this.operation<import("ssh2").FileEntry[] | null>((done) =>
          this.sftp.readdir(handle, (error, list) => {
            if (error && (error as Error & { code?: number }).code === 1) done(undefined, null);
            else done(error, list);
          }),
        );
        if (listing === null) {
          eof = true;
          break;
        }
        if (!Array.isArray(listing) || listing.length > 16) invalid();
        for (const item of listing) {
          const name = item.filename;
          if (name === "." || name === "..") continue;
          if (
            typeof name !== "string" ||
            name.length > 64 ||
            !files.some((file) => file.name === name) ||
            found.has(name) ||
            found.size >= files.length
          )
            invalid();
          found.add(name);
        }
      }
      if (!eof || found.size !== files.length) invalid();
    } finally {
      await this.operation<void>((done) => this.sftp.close(handle, (error) => done(error, undefined)));
    }
    for (const file of files) await this.verifyFile(posix.join(target, file.name), file);
  }
}
