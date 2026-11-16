import { test } from "node:test";
import assert from "node:assert/strict";
import filesystem from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdtemp, writeFile, rm, mkdir, readFile, symlink, lstat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileDigest, inspectZip, auditExtractedZip } from "./archive.mjs";
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "cwb-zip-test-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
function zip(names) {
  const parts = [],
    central = [];
  let offset = 0;
  for (const value of names) {
    const spec = typeof value === "string" ? { name: value } : value,
      name = Buffer.from(spec.name),
      header = Buffer.alloc(30),
      record = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(name.length, 26);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(0x314, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(spec.size ?? 0, 24);
    record.writeUInt32LE(((spec.mode ?? 0o100644) << 16) >>> 0, 38);
    record.writeUInt32LE(offset, 42);
    parts.push(header, name);
    central.push(record, name);
    offset += header.length + name.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
test("reviews ZIP destinations and regular types before extraction; rejects traversal/link/duplicates/budgets", () =>
  fixture(async (root) => {
    const file = join(root, "archive.zip");
    await writeFile(file, zip(["version", "locales/en.pak"]));
    assert.deepEqual(
      (await inspectZip(file)).map((entry) => entry.path),
      ["version", "locales/en.pak"],
    );
    for (const entries of [
      ["../outside"],
      ["/absolute"],
      ["C:/outside"],
      ["locales/../outside"],
      ["same", "same"],
      [{ name: "link", mode: 0o120777 }],
      [{ name: "huge", size: 300000001 }],
    ]) {
      await writeFile(file, zip(entries));
      await assert.rejects(inspectZip(file));
    }
    await writeFile(file, Buffer.from("partial ZIP"));
    await assert.rejects(inspectZip(file));
  }));
test("audits extracted files without following links or accepting missing/unexpected content", () =>
  fixture(async (root) => {
    await writeFile(join(root, "version"), "");
    const entries = [{ path: "version", directory: false, size: 0, mode: 0o644 }];
    await auditExtractedZip(root, entries);
    assert.equal((await lstat(join(root, "version"))).mode & 0o777, 0o644);
    await mkdir(join(root, "unexpected"));
    await assert.rejects(auditExtractedZip(root, entries));
    await rm(join(root, "unexpected"), { recursive: true });
    await rm(join(root, "version"));
    await writeFile(join(root, "outside"), "canary");
    await symlink(join(root, "outside"), join(root, "version"));
    await assert.rejects(auditExtractedZip(root, entries));
    assert.equal(await readFile(join(root, "outside"), "utf8"), "canary");
  }));
test("streams bounded file hashes and rejects same-inode growth before open", () =>
  fixture(async (root) => {
    const path = join(root, "input");
    await writeFile(path, "small");
    assert.equal((await fileDigest(path, { maximum: 10 })).size, 5);
    const original = filesystem.promises.open;
    let changed = false;
    filesystem.promises.open = async function (file, ...args) {
      if (file === path && !changed) {
        changed = true;
        await filesystem.promises.appendFile(path, "too-large");
      }
      return original.call(this, file, ...args);
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(fileDigest(path, { maximum: 10 }), /changed/);
    } finally {
      filesystem.promises.open = original;
      syncBuiltinESMExports();
    }
  }));
