import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { assertMacRuntime, expected, parseOptions } from "./macos-preflight.mjs";
import { validateWorkflow, validateRepositoryWorkflow } from "./workflow-policy.mjs";
const script = fileURLToPath(new URL("./macos-preflight.mjs", import.meta.url));
test("requires actual arm64 macOS exact Node/ABI and does not expose an override switch", () => {
  assert.doesNotThrow(() => assertMacRuntime(expected));
  for (const change of [{ platform: "linux" }, { arch: "x64" }, { node: "v24.0.0" }, { modules: "127" }])
    assert.throws(() => assertMacRuntime({ ...expected, ...change }));
  for (const args of [
    [],
    ["checks"],
    ["prepare", "--report-dir", "relative"],
    ["prepare", "--report-dir", "/tmp/test", "--allow-linux"],
    ["dmg", "--report-dir", "/tmp/test"],
  ])
    assert.throws(() => parseOptions(args));
});
test("workflow stays manual/read-only with pinned actions and diagnostics only", async () => {
  await validateRepositoryWorkflow();
  const text = await readFile(new URL("../../.github/workflows/macos-arm64-preflight.yml", import.meta.url), "utf8");
  for (const bad of [
    text.replace("workflow_dispatch:", "push:"),
    text.replace("contents: read", "contents: write"),
    text.replace("cancel-in-progress: false", "cancel-in-progress: true"),
    text.replace("runs-on: macos-15", "runs-on: macos-latest"),
    text.replace("architecture: arm64", "architecture: x64"),
    text.replace("retention-days: 7", "retention-days: 90"),
    text.replace("include-hidden-files: false", "include-hidden-files: true"),
    text.replace("3d3c42e5aac5ba805825da76410c181273ba90b1", "v7"),
    text.replace(
      "${{ runner.temp }}/cwb-macos-arm64-preflight/summary.md",
      "${{ runner.temp }}/cwb-macos-arm64-preflight/**",
    ),
  ]) {
    assert.notEqual(bad, text, "The negative fixture must actually change the workflow");
    assert.throws(() => validateWorkflow(bad));
  }
});
test(
  "Linux prepare/finalize fail truthfully before package/tool/model operations and preserve fixed diagnostics",
  { skip: process.platform === "darwin" },
  async () => {
    const parent = await mkdtemp(join(tmpdir(), "cwb-ci-guard-")),
      directory = join(parent, "report");
    try {
      const invoke = (phase) =>
        spawnSync(process.execPath, [script, phase, "--report-dir", directory], {
          encoding: "utf8",
          env: { ...process.env, CWB_PRIVATE_CANARY: "CI_SECRET_MUST_NOT_LEAK_7a87" },
          timeout: 10000,
        });
      assert.equal(invoke("prepare").status, 1);
      let report = JSON.parse(await readFile(join(directory, "ci-report.json"), "utf8"));
      assert.equal(report.status, "failed");
      assert.equal(report.actual.platform, process.platform);
      assert.equal(report.boundary.dmg, "not_implemented");
      assert.equal(report.boundary.dmgProduced, false);
      assert.equal(report.nativeSqlite, undefined);
      assert.deepEqual(report.checks, []);
      assert.equal(invoke("finalize").status, 1);
      assert.deepEqual((await readdir(directory)).sort(), ["checks.log", "ci-report.json", "summary.md"]);
      for (const name of await readdir(directory))
        assert.ok(!(await readFile(join(directory, name), "utf8")).includes("CI_SECRET_MUST_NOT_LEAK_7a87"));
      report = { ...report, status: "passed", completed: true, actual: expected };
      await writeFile(join(directory, "ci-report.json"), JSON.stringify(report));
      assert.equal(invoke("finalize").status, 1);
      report = JSON.parse(await readFile(join(directory, "ci-report.json"), "utf8"));
      assert.equal(report.status, "failed");
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  },
);
test("prepare refuses an existing output directory rather than replacing unrelated files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-ci-existing-"));
  try {
    await writeFile(join(directory, "sentinel"), "keep");
    const result = spawnSync(process.execPath, [script, "prepare", "--report-dir", directory], {
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(result.status, 1);
    assert.equal(await readFile(join(directory, "sentinel"), "utf8"), "keep");
    assert.deepEqual(await readdir(directory), ["sentinel"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
