const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createNativeAssetLoader } = require("./native-assets.cjs");
const native = path.resolve(path.dirname(require.resolve("better-sqlite3")), "../build/Release/better_sqlite3.node");
const bytes = fs.readFileSync(native),
  sha256 = crypto.createHash("sha256").update(bytes).digest("hex"),
  buildId = "a".repeat(64);
const manifest = { "better_sqlite3.node": { key: "sqlite", size: bytes.length, sha256 } };
function fixture() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "cwb-asset-test-")),
    cacheRoot = path.join(root, "cache");
  return {
    root,
    cacheRoot,
    options: { manifest, buildId, cacheRoot, readAsset: () => bytes },
    close: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
function layout(f) {
  fs.mkdirSync(f.cacheRoot, { mode: 0o700 });
  const directory = path.join(f.cacheRoot, buildId);
  fs.mkdirSync(directory, { mode: 0o700 });
  return { directory, file: path.join(directory, sha256 + ".node") };
}
test("loads actual SQLite from immutable private assets and reuses only hash-verified files", () => {
  const f = fixture();
  try {
    const addon = createNativeAssetLoader(f.options).loadNative("better_sqlite3.node");
    assert.equal(typeof addon.Database, "function");
    const directory = path.join(f.cacheRoot, buildId),
      file = path.join(directory, sha256 + ".node");
    assert.equal(fs.statSync(f.cacheRoot).mode & 0o777, 0o700);
    assert.equal(fs.statSync(directory).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(
      typeof createNativeAssetLoader({
        ...f.options,
        readAsset: () => {
          throw Error("already cached");
        },
      }).loadNative("better_sqlite3.node").Database,
      "function",
    );
    assert.deepEqual(fs.readdirSync(directory), [sha256 + ".node"]);
  } finally {
    f.close();
  }
});
for (const kind of ["root-symlink", "root-wide", "version-symlink", "file-symlink", "file-wide", "corrupt"]) {
  test("rejects " + kind + " without repairing or overwriting the cache", () => {
    const f = fixture();
    try {
      const other = path.join(f.root, "other");
      fs.mkdirSync(other, { mode: 0o700 });
      let file;
      if (kind === "root-symlink") fs.symlinkSync(other, f.cacheRoot);
      else if (kind === "root-wide") fs.mkdirSync(f.cacheRoot, { mode: 0o755 });
      else if (kind === "version-symlink") {
        fs.mkdirSync(f.cacheRoot, { mode: 0o700 });
        fs.symlinkSync(other, path.join(f.cacheRoot, buildId));
      } else {
        const l = layout(f);
        file = l.file;
        if (kind === "file-symlink") {
          const target = path.join(other, "target");
          fs.writeFileSync(target, bytes, { mode: 0o600 });
          fs.symlinkSync(target, file);
        } else {
          const content = Buffer.from(bytes);
          if (kind === "corrupt") content[0] ^= 1;
          fs.writeFileSync(file, content, { mode: kind === "file-wide" ? 0o644 : 0o600 });
        }
      }
      assert.throws(() => createNativeAssetLoader(f.options).loadNative("better_sqlite3.node"));
      if (file) assert.equal(fs.lstatSync(file).isSymbolicLink(), kind === "file-symlink");
      assert.deepEqual(fs.readdirSync(other), kind === "file-symlink" ? ["target"] : []);
    } finally {
      f.close();
    }
  });
}
test("rejects wrong embedded bytes before publishing a cache file", () => {
  const f = fixture();
  try {
    assert.throws(() =>
      createNativeAssetLoader({ ...f.options, readAsset: () => Buffer.alloc(bytes.length) }).loadNative(
        "better_sqlite3.node",
      ),
    );
    assert.deepEqual(fs.readdirSync(path.join(f.cacheRoot, buildId)), []);
  } finally {
    f.close();
  }
});
test("pins directory identity while extraction races with a rename and a replacement symlink", () => {
  const f = fixture();
  try {
    const outside = path.join(f.root, "outside"),
      moved = path.join(f.root, "moved");
    fs.mkdirSync(outside, { mode: 0o700 });
    const loader = createNativeAssetLoader({
      ...f.options,
      readAsset: () => {
        fs.renameSync(path.join(f.cacheRoot, buildId), moved);
        fs.symlinkSync(outside, path.join(f.cacheRoot, buildId));
        return bytes;
      },
    });
    if (process.platform === "darwin") {
      assert.throws(() => loader.loadNative("better_sqlite3.node"), /cache failed identity/);
      assert.deepEqual(fs.readdirSync(moved), []);
    } else {
      assert.equal(typeof loader.loadNative("better_sqlite3.node").Database, "function");
      assert.deepEqual(fs.readdirSync(moved), [sha256 + ".node"]);
    }
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally {
    f.close();
  }
});
test("parallel processes converge on one validated asset without temporary files or overwrite", async () => {
  const f = fixture();
  try {
    const script = `const fs=require('node:fs');const {createNativeAssetLoader}=require(${JSON.stringify(__dirname + "/native-assets.cjs")});const loader=createNativeAssetLoader({manifest:${JSON.stringify(manifest)},buildId:${JSON.stringify(buildId)},cacheRoot:${JSON.stringify(f.cacheRoot)},readAsset:()=>fs.readFileSync(${JSON.stringify(native)})});if(typeof loader.loadNative('better_sqlite3.node').Database!=='function')process.exit(1);`;
    await Promise.all(Array.from({ length: 4 }, () => promisify(execFile)(process.execPath, ["-e", script])));
    assert.deepEqual(fs.readdirSync(path.join(f.cacheRoot, buildId)), [sha256 + ".node"]);
  } finally {
    f.close();
  }
});
