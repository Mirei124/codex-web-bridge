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
    assert.deepEqual(JSON.parse(plan.stdout).targetArchitectures, ["linux-x64", "darwin-arm64"]);
    for (const args of [
      ["server", "--target", "darwin-arm64"],
      ["server", "--unknown", "value"],
      ["server", "--plan", "--node", "/missing"],
      ["dashboard", "--target", "darwin-arm64"],
      ["dashboard", "--plan", "--node", "/missing"],
      ["dashboard", "--target", "linux-x64", "--unknown", "value"],
      ["dashboard", "--target", "linux-x64", "--target", "linux-x64"],
      ["server", "--target", "linux-x64", "--target", "linux-x64"],
    ]) {
      const result = command(args);
      assert.equal(result.status, 2, JSON.stringify({ args, stdout: result.stdout, stderr: result.stderr }));
      assert.ok(!result.stdout.includes('"artifactCreated": true'));
    }
    const dashboardPlan = command(["dashboard", "--plan"]);
    assert.equal(dashboardPlan.status, 0);
    assert.equal(JSON.parse(dashboardPlan.stdout).status, "implemented");
    assert.equal(JSON.parse(dashboardPlan.stdout).artifactCreated, false);
    const output = join(directory, "existing");
    await mkdir(output);
    const result = command(["server", "--target", "linux-x64", "--node", "/missing", "--output-dir", output]);
    assert.equal(result.status, 2);
    assert.deepEqual(await readdir(output), []);
    assert.deepEqual(await readdir(directory), ["existing"]);
    assert.equal(
      command(["dashboard", "--target", "linux-x64", "--node", "/missing", "--output-dir", output]).status,
      2,
    );
    assert.deepEqual(await readdir(output), []);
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
      assert.deepEqual((await readdir(output)).sort(), ["SHA256SUMS", "cwb-server", "manifest.json"]);
      const manifestBytes = await readFile(join(output, "manifest.json")),
        manifest = JSON.parse(manifestBytes);
      assert.equal(manifest.formatVersion, 2);
      assert.equal(
        createHash("sha256").update(manifest.thirdPartyNotices.text).digest("hex"),
        manifest.thirdPartyNotices.sha256,
      );
      assert.equal(manifest.target, "linux-x64");
      assert.equal(manifest.base.version, "v24.22.3");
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

test(
  "the Dashboard public CLI ships a fresh complete UI and original dependencies without private build inputs",
  { skip: !process.env.CWB_TEST_REVIEWED_NODE },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "cwb-dashboard-package-")),
      output = join(directory, "dashboard"),
      canary = "VITE_PRIVATE_DASHBOARD_CANARY_79af2";
    try {
      const result = command(
        ["dashboard", "--target", "linux-x64", "--node", process.env.CWB_TEST_REVIEWED_NODE, "--output-dir", output],
        { VITE_PRIVATE_CANARY: canary, NODE_ENV: "development" },
      );
      assert.equal(result.status, 0, result.stderr);
      const reply = JSON.parse(result.stdout);
      assert.equal(reply.artifactCreated, true);
      assert.deepEqual((await readdir(output)).sort(), ["SHA256SUMS", "cwb-dashboard", "manifest.json"]);
      const manifest = JSON.parse(await readFile(join(output, "manifest.json"), "utf8"));
      assert.equal(manifest.product, "cwb-dashboard");
      assert.equal(manifest.target, "linux-x64");
      assert.equal(manifest.automaticChecks.freshProductionUi, true);
      assert.equal(manifest.automaticChecks.elfBaseline, true);
      assert.equal(manifest.sqlite, undefined);
      assert.equal(manifest.nativeCache, undefined);
      for (const name of ["react", "react-dom", "tailwindcss", "vite"])
        assert.ok(
          manifest.dependencies.some((dep) => dep.name === name),
          name,
        );
      assert.ok(!manifest.dependencies.some((dep) => /sqlite|claude-agent-sdk/.test(dep.name)));
      assert.ok(
        manifest.dependencies
          .find((dep) => dep.name === "tailwindcss")
          .notices.some((notice) => notice.file === "theme.css"),
      );
      const provenance = manifest.dashboard.provenance;
      assert.equal(
        createHash("sha256").update(JSON.stringify(provenance)).digest("hex"),
        manifest.dashboard.provenanceSha256,
      );
      for (const file of manifest.dashboard.index.files)
        assert.ok(
          provenance.assets.some(
            (asset) => asset.path === file.path && asset.size === file.size && asset.sha256 === file.sha256,
          ),
        );
      for (const name of await readdir(output)) {
        const bytes = await readFile(join(output, name));
        assert.ok(!bytes.includes(Buffer.from(canary)));
        assert.ok(!bytes.includes(Buffer.from(directory)));
        assert.ok(!bytes.includes(Buffer.from(root.slice(0, -1))));
        const record = manifest.artifacts.find((artifact) => artifact.name === name);
        if (record) {
          assert.equal(createHash("sha256").update(bytes).digest("hex"), record.sha256);
          assert.equal(bytes.length, record.bytes);
        }
      }
      assert.equal(reply.sha256, manifest.binarySha256);
      assert.equal((await lstat(join(output, "cwb-dashboard"))).mode & 0o777, 0o755);
      assert.equal(await readFile(join(output, "SHA256SUMS"), "utf8"), `${manifest.binarySha256}  cwb-dashboard\n`);
      assert.equal(manifest.formatVersion, 2);
      assert.match(manifest.thirdPartyNotices.text, /@rollup\/plugin-commonjs/);
      assert.equal(
        createHash("sha256").update(manifest.thirdPartyNotices.text).digest("hex"),
        manifest.thirdPartyNotices.sha256,
      );
      assert.deepEqual(await readdir(directory), ["dashboard"]);
      assert.equal(
        command([
          "dashboard",
          "--target",
          "linux-x64",
          "--node",
          process.env.CWB_TEST_REVIEWED_NODE,
          "--output-dir",
          output,
        ]).status,
        2,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
