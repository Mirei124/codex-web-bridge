import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, writeFile, chmod, rm, symlink, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import {
  copyServerPackageToNewDirectory,
  assertServerPackageUnchanged,
  streamServerPackageFile,
  validateServerPackage,
} from "./server-package.js";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-package-validator-"));
  roots.push(root);
  await chmod(root, 0o700);
  const binary = Buffer.alloc(140000);
  binary.write("\x7fELF", 0, "binary");
  binary[4] = 2;
  binary[5] = 1;
  binary.writeUInt16LE(62, 18);
  const files = new Map<string, Buffer>([
    ["cwb-server", binary],
    ["README.txt", Buffer.from("original readme")],
    ["THIRD_PARTY_NOTICES.txt", Buffer.from("original notices")],
    ["SHA256SUMS", Buffer.from(`${sha(binary)}  cwb-server\n`)],
  ]);
  const artifacts = [...files].map(([name, value]) => ({
    name,
    bytes: value.length,
    sha256: sha(value),
    mode: name === "cwb-server" ? "755" : "644",
  }));
  const manifest = {
    formatVersion: 1,
    product: "cwb-server",
    target: "linux-x64",
    distribution: "single-executable",
    buildId: "a".repeat(64),
    binarySha256: sha(binary),
    artifacts,
  };
  files.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
  for (const [name, bytes] of files) {
    await writeFile(join(root, name), bytes);
    await chmod(join(root, name), name === "cwb-server" ? 0o755 : 0o644);
  }
  return { root, manifest, files };
}
describe("Server package integrity", () => {
  it("copies compact packages and rejects mismatched embedded notices", async () => {
    const { root, manifest } = await fixture();
    for (const name of ["README.txt", "THIRD_PARTY_NOTICES.txt"]) await rm(join(root, name));
    await expect(validateServerPackage(root)).rejects.toThrow();
    const text = "original notices";
    const compact = {
      ...manifest,
      formatVersion: 2,
      artifacts: manifest.artifacts.filter(({ name }) => !name.endsWith(".txt")),
      thirdPartyNotices: { encoding: "utf-8", text, sha256: sha(text) },
    };
    const path = join(root, "manifest.json");
    await writeFile(path, JSON.stringify(compact));
    const source = await validateServerPackage(root);
    expect(source.files.map((file) => file.name)).toEqual(["cwb-server", "SHA256SUMS", "manifest.json"]);
    if (process.platform === "linux") {
      const target = await mkdtemp(join(tmpdir(), "cwb-copy-"));
      roots.push(target);
      const copy = await copyServerPackageToNewDirectory(source, join(target, "server"));
      expect(copy.bundleHash).toEqual(source.bundleHash);
    }
    compact.thirdPartyNotices.text = "changed";
    await writeFile(path, JSON.stringify(compact));
    await expect(validateServerPackage(root)).rejects.toThrow(/声明/);
  });
  it("validates and streams exact original bytes without executing the binary", async () => {
    const { root, files } = await fixture();
    const source = await validateServerPackage(root);
    const chunks: Buffer[] = [];
    await streamServerPackageFile(source, "cwb-server", async (chunk) => {
      chunks.push(Buffer.from(chunk));
    });
    expect(Buffer.concat(chunks)).toEqual(files.get("cwb-server"));
    expect(source.bundleHash).toMatch(/^[a-f0-9]{64}$/);
    await assertServerPackageUnchanged(source);
  });
  it("rejects stale identities before streaming and mutations while streaming", async () => {
    const { root } = await fixture();
    const source = await validateServerPackage(root);
    await writeFile(join(root, "README.txt"), "changed");
    let dispatched = false;
    await expect(
      streamServerPackageFile(source, "README.txt", async () => {
        dispatched = true;
      }),
    ).rejects.toThrow();
    expect(dispatched).toBe(false);
    await expect(assertServerPackageUnchanged(source)).rejects.toMatchObject({ statusCode: 409 });
    let changed = false;
    await expect(
      streamServerPackageFile(source, "cwb-server", async () => {
        if (!changed) {
          changed = true;
          await writeFile(join(root, "cwb-server"), Buffer.alloc(150000));
        }
      }),
    ).rejects.toThrow();
  });
  it("classifies removal of a previously selected file as source conflict", async () => {
    const { root } = await fixture(),
      source = await validateServerPackage(root);
    await rm(join(root, "README.txt"));
    await expect(assertServerPackageUnchanged(source)).rejects.toMatchObject({ statusCode: 409 });
    await expect(validateServerPackage(root)).rejects.toMatchObject({ statusCode: 422 });
  });
  it("rejects extra files, symlinks, wide modes and hash corruption", async () => {
    const { root } = await fixture();
    await writeFile(join(root, "extra"), "x");
    await expect(validateServerPackage(root)).rejects.toThrow();
    await rm(join(root, "extra"));
    await chmod(join(root, "README.txt"), 0o666);
    await expect(validateServerPackage(root)).rejects.toThrow();
    await chmod(join(root, "README.txt"), 0o644);
    const original = await readFile(join(root, "README.txt"));
    await rm(join(root, "README.txt"));
    await symlink("THIRD_PARTY_NOTICES.txt", join(root, "README.txt"));
    await expect(validateServerPackage(root)).rejects.toThrow();
    await rm(join(root, "README.txt"));
    await writeFile(join(root, "README.txt"), original);
    await chmod(join(root, "README.txt"), 0o644);
    await writeFile(join(root, "cwb-server"), Buffer.alloc(64));
    await expect(validateServerPackage(root)).rejects.toThrow();
  });
  it("rejects other targets, malformed manifest and symlink ancestor", async () => {
    const { root, manifest } = await fixture();
    const path = join(root, "manifest.json");
    await writeFile(path, JSON.stringify({ ...manifest, target: "darwin-arm64" }));
    await expect(validateServerPackage(root)).rejects.toThrow();
    await writeFile(path, JSON.stringify({ ...manifest, unexpected: true }));
    await expect(validateServerPackage(root)).rejects.toThrow();
    await writeFile(path, JSON.stringify(manifest));
    const alias = `${root}-link`;
    roots.push(alias);
    await symlink(root, alias);
    await expect(validateServerPackage(alias)).rejects.toThrow();
  });
});
it("copies all five original files to an exclusive destination and preserves existing targets", async () => {
  const { copyServerPackageToNewDirectory } = await import("./server-package.js");
  const { root, files } = await fixture(),
    destination = `${root}-installed`;
  roots.push(destination);
  const selected = await validateServerPackage(root),
    installed = await copyServerPackageToNewDirectory(selected, destination);
  expect(installed.bundleHash).toBe(selected.bundleHash);
  for (const [name, bytes] of files) expect(await readFile(join(destination, name))).toEqual(bytes);
  await expect(copyServerPackageToNewDirectory(selected, destination)).rejects.toMatchObject({ statusCode: 409 });
  expect(await readFile(join(destination, "manifest.json"))).toEqual(files.get("manifest.json"));
});

it("rejects forged file descriptors before reserving or writing a destination", async () => {
  const { copyServerPackageToNewDirectory } = await import("./server-package.js"),
    { root } = await fixture(),
    source = await validateServerPackage(root),
    destination = `${root}-forged`;
  roots.push(destination);
  for (const patch of [{ name: "../escaped" }, { sha256: "f".repeat(64) }, { mode: 0o777 }, { bytes: 1 }]) {
    const forged = { ...source, files: [{ ...source.files[0], ...patch }, ...source.files.slice(1)] } as typeof source;
    await expect(copyServerPackageToNewDirectory(forged, destination)).rejects.toMatchObject({ statusCode: 409 });
    await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
  }
  const extra = { ...source, files: [...source.files, { ...source.files[0] }] };
  await expect(copyServerPackageToNewDirectory(extra, destination)).rejects.toMatchObject({ statusCode: 409 });
  await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
});
