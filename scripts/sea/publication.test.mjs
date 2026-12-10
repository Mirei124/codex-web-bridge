import { test } from "node:test";
import assert from "node:assert/strict";
import filesystem from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { realpath, mkdtemp, writeFile, readFile, mkdir, symlink, lstat, readdir, rm, rename } from "node:fs/promises";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import { publishPackage } from "./publication.mjs";
async function fixture(run) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "cwb-publish-"));
  try {
    const source = join(root, "binary"),
      manifest = join(root, "manifest");
    await writeFile(source, "binary");
    await writeFile(manifest, "manifest");
    await run({
      root,
      output: join(root, "output"),
      files: [
        { name: "cwb-server", source },
        { name: "manifest.json", source: manifest },
      ],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
async function linkMock(action, run) {
  const original = filesystem.promises.link;
  filesystem.promises.link = (...args) => action(original, ...args);
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    filesystem.promises.link = original;
    syncBuiltinESMExports();
  }
}
test("publishes complete file inodes without clobber and writes manifest last", () =>
  fixture(async (f) => {
    const order = [];
    await linkMock(
      async (original, source, dest) => {
        order.push(basename(dest));
        return original(source, dest);
      },
      () => publishPackage(f.output, f.files),
    );
    assert.deepEqual(order, ["cwb-server", "manifest.json"]);
    assert.equal(await readFile(join(f.output, "cwb-server"), "utf8"), "binary");
    assert.equal((await lstat(f.output)).mode & 0o777, 0o700);
  }));
test("refuses existing empty directories, regular files and symlinks unchanged", () =>
  fixture(async (f) => {
    await mkdir(f.output);
    await assert.rejects(publishPackage(f.output, f.files), /already exists/);
    assert.deepEqual(await readdir(f.output), []);
    await rm(f.output, { recursive: true });
    await writeFile(f.output, "existing");
    await assert.rejects(publishPackage(f.output, f.files), /already exists/);
    assert.equal(await readFile(f.output, "utf8"), "existing");
    await rm(f.output);
    await symlink(f.root, f.output);
    await assert.rejects(publishPackage(f.output, f.files), /already exists/);
    assert.equal((await lstat(f.output)).isSymbolicLink(), true);
  }));
test("competing publishers yield one complete result without a mixed package", () =>
  fixture(async (f) => {
    const other = join(f.root, "other");
    await writeFile(other, "other binary");
    const second = [{ name: "cwb-server", source: other }, f.files[1]];
    const results = await Promise.allSettled([publishPackage(f.output, f.files), publishPackage(f.output, second)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.deepEqual((await readdir(f.output)).sort(), ["cwb-server", "manifest.json"]);
  }));
test("rolls back this attempt's files and empty directory after a mid-publication failure", () =>
  fixture(async (f) => {
    await linkMock(
      async (original, source, dest) => {
        if (basename(dest) === "manifest.json") throw Error("injected link failure");
        return original(source, dest);
      },
      async () => {
        await assert.rejects(publishPackage(f.output, f.files), /injected link failure/);
      },
    );
    await assert.rejects(lstat(f.output), { code: "ENOENT" });
    assert.equal(await readFile(f.files[0].source, "utf8"), "binary");
  }));
test("rollback preserves foreign content added or replacing a published name", () =>
  fixture(async (f) => {
    await linkMock(
      async (original, source, dest) => {
        if (basename(dest) === "manifest.json") {
          await rm(join(f.output, "cwb-server"));
          await writeFile(join(f.output, "cwb-server"), "foreign replacement");
          await writeFile(join(f.output, "foreign"), "foreign");
          throw Error("foreign race");
        }
        return original(source, dest);
      },
      async () => {
        await assert.rejects(publishPackage(f.output, f.files), /foreign race/);
      },
    );
    assert.equal(await readFile(join(f.output, "cwb-server"), "utf8"), "foreign replacement");
    assert.equal(await readFile(join(f.output, "foreign"), "utf8"), "foreign");
    await assert.rejects(lstat(join(f.output, "manifest.json")), { code: "ENOENT" });
  }));
test("pins the output directory and never cleans a replacement directory", () =>
  fixture(async (f) => {
    const moved = join(f.root, "moved");
    await linkMock(
      async (original, source, dest) => {
        if (basename(dest) === "manifest.json") {
          await rename(f.output, moved);
          await mkdir(f.output);
          await writeFile(join(f.output, "foreign"), "untouched");
        }
        return original(source, dest);
      },
      async () => {
        await assert.rejects(publishPackage(f.output, f.files), /directory changed/);
      },
    );
    assert.equal(await readFile(join(f.output, "foreign"), "utf8"), "untouched");
    assert.deepEqual(await readdir(moved), process.platform === "darwin" ? ["cwb-server"] : []);
    assert.deepEqual(await readdir(f.output), ["foreign"]);
  }));
