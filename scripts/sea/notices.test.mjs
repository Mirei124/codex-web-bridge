import { test } from "node:test";
import filesystem from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collectNotices } from "./notices.mjs";
const reviewed = JSON.parse(await readFile(new URL("./reviewed-bases.json", import.meta.url), "utf8"))["linux-x64"];
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "cwb-notices-"));
  try {
    for (const [name, license] of [
      ["better-sqlite3", "MIT"],
      ["vendor-sdk", "SEE LICENSE IN README.md"],
    ]) {
      const dir = join(root, "node_modules", name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", license }));
      await writeFile(join(dir, "LICENSE.md"), `${name} ORIGINAL COPYRIGHT\n`);
      await writeFile(join(dir, "README.md"), `${name} original readme\n`);
    }
    const build = {
      work: root,
      report: {
        closedInputs: [
          "node_modules/better-sqlite3/index.js",
          "node_modules/vendor-sdk/nested/file.js",
          "cwb-optional:cpu-features",
        ],
        base: { version: reviewed.version },
        reviewedBase: reviewed,
      },
    };
    await mkdir(join(root, "node_modules/vendor-sdk/nested"));
    await writeFile(join(root, "node_modules/vendor-sdk/nested/package.json"), '{"type":"module"}');
    await run(root, build);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
test("preserves original Node and bundled vendor notices and leaves custom license declarations unchanged", () =>
  fixture(async (root, build) => {
    const result = await collectNotices(root, build),
      sdk = result.dependencies.find((d) => d.name === "vendor-sdk");
    assert.equal(sdk.license, "SEE LICENSE IN README.md");
    assert.ok(sdk.notices.some((n) => n.file === "README.md"));
    assert.equal(result.dependencies.length, 2);
    assert.ok(result.bytes.includes(await readFile(new URL(reviewed.license.file, import.meta.url))));
    assert.ok(result.bytes.includes(Buffer.from("vendor-sdk ORIGINAL COPYRIGHT\n")));
    assert.equal(result.nodeLicenseSha256, reviewed.license.sha256);
  }));
test("rejects linked notice sources instead of copying arbitrary user data", () =>
  fixture(async (root, build) => {
    const target = join(root, "node_modules/vendor-sdk/LICENSE.md");
    await rm(target);
    await symlink(join(root, "private-user-data"), target);
    await writeFile(join(root, "private-user-data"), "PRIVATE_CANARY");
    await assert.rejects(collectNotices(root, build), /original package file/);
  }));

test("rejects a notice growing between lstat and open before copying any oversized content", () =>
  fixture(async (root, build) => {
    const path = join(root, "node_modules/vendor-sdk/LICENSE.md"),
      original = filesystem.promises.open;
    let changed = false;
    filesystem.promises.open = async function (file, ...args) {
      if (file === path && !changed) {
        changed = true;
        await filesystem.promises.appendFile(path, "x".repeat(4_194_305));
      }
      return original.call(this, file, ...args);
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(collectNotices(root, build), /bounded original package file/);
    } finally {
      filesystem.promises.open = original;
      syncBuiltinESMExports();
    }
  }));
