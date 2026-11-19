import { mkdtemp, mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

test("probes the selected Node using only an in-memory database", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-dev-preflight-"));
  try {
    await copyFile(new URL("./dev-preflight.mjs", import.meta.url), join(directory, "preflight.mjs"));
    await mkdir(join(directory, "node_modules/better-sqlite3"), { recursive: true });
    const modulePath = join(directory, "node_modules/better-sqlite3/index.js");
    const { checkDevelopmentNode } = await import(pathToFileURL(join(directory, "preflight.mjs")));
    await writeFile(
      modulePath,
      `module.exports = class { constructor(path) { if (path !== ":memory:") throw Error("disk access"); } close() {} };`,
    );
    assert.doesNotThrow(() => checkDevelopmentNode(process.execPath));
    await writeFile(modulePath, 'throw Error("private-token NODE_MODULE_VERSION 127");');
    assert.throws(
      () => checkDevelopmentNode(process.execPath),
      (error) => {
        assert.match(error.message, /ABI.*CWB_NODE_EXECUTABLE/);
        assert.doesNotMatch(error.message, /private-token/);
        return true;
      },
    );
    await writeFile(modulePath, 'throw Error("private-token unrelated failure");');
    assert.throws(() => checkDevelopmentNode(process.execPath), /Node \/ SQLite 启动检查失败/);
    assert.throws(() => checkDevelopmentNode(join(directory, "missing-node")), /启动检查失败/);
    assert.throws(() => checkDevelopmentNode("node"), /绝对路径/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
