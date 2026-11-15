import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, rm, lstat, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { buildEnvironment } from "./build-tools.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url)),
  script = join(root, "scripts/package.mjs");
function command(args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 1048576,
    env: { ...buildEnvironment(), ...env },
  });
}
test("formal package plans are truthful and unsupported targets/invalid options fail without creating output", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-package-options-"));
  try {
    const plan = command(["server", "--plan"]);
    assert.equal(plan.status, 0);
    assert.equal(JSON.parse(plan.stdout).artifactCreated, false);
    assert.deepEqual(JSON.parse(plan.stdout).targetArchitectures, ["linux-x64"]);
    for (const args of [
      ["server"],
      ["server", "--target", "darwin-arm64"],
      ["server", "--unknown", "value"],
      ["server", "--plan", "--node", "/missing"],
      ["desktop"],
      ["dashboard"],
      ["server", "--target", "linux-x64", "--target", "linux-x64"],
    ]) {
      const result = command(args);
      assert.equal(result.status, 2, JSON.stringify({ args, stdout: result.stdout, stderr: result.stderr }));
      assert.ok(!result.stdout.includes('"artifactCreated": true'));
    }
    const output = join(directory, "existing");
    await mkdir(output);
    const result = command(["server", "--target", "linux-x64", "--node", "/missing", "--output-dir", output]);
    assert.equal(result.status, 2);
    assert.deepEqual(await readdir(output), []);
    assert.deepEqual(await readdir(directory), ["existing"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test(
  "the public CLI builds under a long parent without leaking build paths or environment, and ships self-consistent hashes",
  { skip: !process.env.CWB_TEST_REVIEWED_NODE },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "cwb-formal-long-")),
      canary = "CWB_PRIVATE_ENV_CANARY_9eb729",
      pathCanary = "CWB_PRIVATE_BUILD_PATH_" + "long".repeat(25),
      parent = join(directory, pathCanary),
      output = join(parent, "server");
    try {
      await mkdir(parent);
      assert.ok(Buffer.byteLength(output) > 100);
      const result = command(
        ["server", "--target", "linux-x64", "--node", process.env.CWB_TEST_REVIEWED_NODE, "--output-dir", output],
        { CWB_BUILD_PRIVATE_CANARY: canary },
      );
      assert.equal(result.status, 0, result.stderr);
      const reply = JSON.parse(result.stdout);
      assert.equal(reply.artifactCreated, true);
      assert.deepEqual((await readdir(output)).sort(), [
        "README.txt",
        "SHA256SUMS",
        "THIRD_PARTY_NOTICES.txt",
        "cwb-server",
        "manifest.json",
      ]);
      const manifestBytes = await readFile(join(output, "manifest.json")),
        manifest = JSON.parse(manifestBytes);
      assert.equal(manifest.formatVersion, 1);
      assert.equal(manifest.target, "linux-x64");
      assert.equal(manifest.base.version, "v22.22.1");
      assert.ok(
        manifest.dependencies.some(
          (d) => d.name === "@anthropic-ai/claude-agent-sdk" && d.license === "SEE LICENSE IN README.md",
        ),
      );
      assert.equal(manifestBytes.includes(Buffer.from(canary)), false);
      assert.equal(manifestBytes.includes(Buffer.from(pathCanary)), false);
      for (const artifact of manifest.artifacts) {
        const bytes = await readFile(join(output, artifact.name));
        assert.equal(createHash("sha256").update(bytes).digest("hex"), artifact.sha256);
        assert.equal(bytes.length, artifact.bytes);
        assert.equal(bytes.includes(Buffer.from(canary)), false);
        assert.equal(bytes.includes(Buffer.from(pathCanary)), false);
      }
      assert.equal((await lstat(join(output, "cwb-server"))).mode & 0o777, 0o755);
      assert.equal(await readFile(join(output, "SHA256SUMS"), "utf8"), `${manifest.binarySha256}  cwb-server\n`);
      assert.equal(
        (await readdir(parent)).some((name) => name.startsWith("cwb-sea-build-")),
        false,
      );
      const denied = command([
        "server",
        "--target",
        "linux-x64",
        "--node",
        process.env.CWB_TEST_REVIEWED_NODE,
        "--output-dir",
        output,
      ]);
      assert.equal(denied.status, 2);
      assert.equal(
        JSON.parse(await readFile(join(output, "manifest.json"), "utf8")).binarySha256,
        manifest.binarySha256,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
