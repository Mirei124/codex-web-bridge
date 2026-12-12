import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import type { SFTPWrapper, Stats } from "ssh2";
import { ServerPackageTransfer, type PackageTransferSource } from "./server-package-transfer.js";
function fixture() {
  const bytes = new Map<string, Buffer>(),
    modes = new Map<string, number>(),
    order: string[] = [];
  let failManifest = false;
  const readDirectories = new Set<string>();
  const stat = (path: string) =>
    ({
      size: bytes.get(path)?.length ?? 0,
      mode: modes.get(path) ?? 0o40755,
      mtime: 1,
      isFile: () => bytes.has(path),
      isDirectory: () => !bytes.has(path),
      isSymbolicLink: () => false,
    }) as Stats;
  const raw = {
    end() {},
    lstat(path: string, cb: Function) {
      cb(undefined, stat(path));
    },
    mkdir(path: string, attrs: { mode: number }, cb: Function) {
      if (modes.has(path)) cb(Error("exists"));
      else {
        modes.set(path, 0o40000 | attrs.mode);
        cb();
      }
    },
    open(path: string, flags: string, attrs: unknown, callback?: Function) {
      const cb = callback ?? (attrs as Function);
      if (flags === "wx") {
        if (bytes.has(path)) return cb(Error("exists"));
        bytes.set(path, Buffer.alloc(0));
        modes.set(path, 0o100000 | (attrs as { mode: number }).mode);
        order.push(path.split("/").at(-1)!);
      }
      cb(undefined, Buffer.from(path));
    },
    write(handle: Buffer, buffer: Buffer, offset: number, length: number, _position: number, cb: Function) {
      const path = handle.toString();
      bytes.set(path, Buffer.concat([bytes.get(path)!, buffer.subarray(offset, offset + length)]));
      if (failManifest && path.endsWith("manifest.json")) cb(Error("lost ack"));
      else cb();
    },
    close(_handle: Buffer, cb: Function) {
      cb();
    },
    fstat(handle: Buffer, cb: Function) {
      cb(undefined, stat(handle.toString()));
    },
    read(handle: Buffer, buffer: Buffer, offset: number, length: number, position: number, cb: Function) {
      const value = bytes.get(handle.toString())!;
      const count = value.copy(buffer, offset, position, position + length);
      cb(undefined, count);
    },
    opendir(path: string, cb: Function) {
      readDirectories.delete(path);
      cb(undefined, Buffer.from(`dir:${path}`));
    },
    readdir(handle: Buffer, cb: Function) {
      const path = handle.toString().slice(4);
      if (readDirectories.has(path)) {
        cb(Object.assign(Error("eof"), { code: 1 }));
        return;
      }
      readDirectories.add(path);
      cb(
        undefined,
        [...bytes.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => ({ filename: p.slice(path.length + 1) })),
      );
    },
  } as unknown as SFTPWrapper;
  const names = ["cwb-server", "README.txt", "THIRD_PARTY_NOTICES.txt", "SHA256SUMS", "manifest.json"] as const;
  const source: PackageTransferSource = {
    files: names.map((name, index) => ({
      name,
      bytes: 3,
      sha256: createHash("sha256").update("abc").digest("hex"),
      mode: index ? 0o644 : 0o755,
    })),
    async stream(_name, consume) {
      await consume(Buffer.from("abc"));
    },
  };
  return {
    transfer: new ServerPackageTransfer(raw),
    source,
    bytes,
    modes,
    order,
    fail: () => {
      failManifest = true;
    },
  };
}
describe("fixed Server package SFTP", () => {
  it("transfers the compact layout and rejects extra legacy files", async () => {
    const f = fixture();
    const files = f.source.files.filter((file) => !file.name.endsWith(".txt"));
    await f.transfer.install("/owned/new", { ...f.source, files });
    expect(f.order).toEqual(["cwb-server", "SHA256SUMS", "manifest.json"]);
    f.bytes.set("/owned/new/README.txt", Buffer.from("abc"));
    await expect(f.transfer.inspect("/owned/new", files)).rejects.toThrow();
  });
  it("reserves a new directory, writes manifest last and verifies each byte", async () => {
    const f = fixture();
    await f.transfer.install("/owned/new", f.source);
    expect(f.order).toEqual(f.source.files.map((x) => x.name));
    await f.transfer.inspect("/owned/new", f.source.files);
    await expect(f.transfer.install("/owned/new", f.source)).rejects.toThrow();
    expect(f.order).toHaveLength(5);
  });
  it("leaves even a fully written manifest untouched when its ACK is lost, then permits read-only verification", async () => {
    const f = fixture();
    f.fail();
    await expect(f.transfer.install("/owned/new", f.source)).rejects.toThrow();
    expect(f.bytes.get("/owned/new/manifest.json")?.toString()).toBe("abc");
    await f.transfer.inspect("/owned/new", f.source.files);
    expect(f.order).toHaveLength(5);
  });
  it("rejects corrupt content and extra names during read-only verification", async () => {
    const f = fixture();
    await f.transfer.install("/owned/new", f.source);
    f.bytes.set("/owned/new/cwb-server", Buffer.from("bad"));
    await expect(f.transfer.inspect("/owned/new", f.source.files)).rejects.toThrow();
    f.bytes.set("/owned/new/cwb-server", Buffer.from("abc"));
    f.bytes.set("/owned/new/extra", Buffer.from("x"));
    await expect(f.transfer.inspect("/owned/new", f.source.files)).rejects.toThrow();
  });
  it("rejects a flooded directory page without collecting further pages", async () => {
    const f = fixture();
    await f.transfer.install("/owned/new", f.source);
    for (let index = 0; index < 100; index++) f.bytes.set(`/owned/new/extra-${index}`, Buffer.from("x"));
    await expect(f.transfer.inspect("/owned/new", f.source.files)).rejects.toThrow();
  });
  it("rejects invalid paths and fixed-file schemas before mkdir", async () => {
    const f = fixture();
    await expect(f.transfer.install("/owned/../new", f.source)).rejects.toThrow();
    await expect(
      f.transfer.install("/owned/new", { ...f.source, files: [...f.source.files].reverse() }),
    ).rejects.toThrow();
    expect(f.modes.size).toBe(0);
  });
});
