import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cachedPackageInput } from "../desktop/package-inputs.mjs";
import {
  matrixCommand,
  nativePackageOptions,
  sameBuildServerReview,
  withDefaultPackageOutput,
} from "../package-native.mjs";

const hash = (text) => createHash("sha256").update(text).digest("hex");
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "cwb-native-package-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("plans two platforms using the literal space-separated syntax and leaves execution native", () => {
  const plan = nativePackageOptions(
    "desktop",
    ["--platform", "linux-x64", "mac-arm64", "--plan"],
    "linux-x64",
    "/checkout",
    {},
  );
  assert.equal(plan.plan, true);
  assert.equal(plan.matrix, true);
  assert.deepEqual(
    plan.jobs.map(({ command }) => command),
    ["pnpm package:desktop --platform linux-x64", "pnpm package:desktop --platform mac-arm64"],
  );
  assert.equal(plan.jobs[0].output, "/checkout/release/linux-x64/build-<unique>/desktop");
  assert.throws(
    () => nativePackageOptions("desktop", ["--platform", "mac-arm64"], "linux-x64", "/checkout", {}),
    /native runner/,
  );
  assert.throws(
    () => nativePackageOptions("desktop", ["--platform", "windows"], "linux-x64", "/checkout", {}),
    /Unsupported/,
  );
  for (const flag of ["--output-dir", "--cache-dir"]) {
    assert.throws(
      () =>
        nativePackageOptions(
          "desktop",
          ["--platform", "linux-x64", "mac-arm64", flag, "/local"],
          "linux-x64",
          "/checkout",
          {},
        ),
      /Multi-platform/,
    );
  }
  const native = nativePackageOptions("dashboard", [], "darwin-arm64", "/checkout", {
    CWB_PACKAGE_CACHE_DIR: "/cache",
  });
  assert.equal(native.jobs[0].cache, "/cache/darwin-arm64");
  assert.equal(native.matrix, false);
});

test("dispatch command uses the checked pushed ref and rejects changed or unpublished source", () => {
  const request = {
    branch: "acceptance",
    head: "a".repeat(40),
    remoteHead: "a".repeat(40),
    origin: "git@github.com:example/project.git",
    status: "",
  };
  assert.deepEqual(matrixCommand("server", request), [
    "workflow",
    "run",
    "native-packages.yml",
    "--repo",
    "example/project",
    "--ref",
    "acceptance",
    "-f",
    "component=server",
    "-f",
    `expected_sha=${request.head}`,
  ]);
  assert.throws(() => matrixCommand("server", { ...request, status: " M package.json" }), /build-input changes/);
  assert.throws(() => matrixCommand("server", { ...request, remoteHead: "def" }), /Push/);
});

test("dispatches the public multi-platform command through the Git and Actions boundaries", async (t) => {
  const dir = await temp(t);
  const dispatchLog = join(dir, "dispatch");
  const head = "b".repeat(40);
  for (const [name, script] of [
    [
      "git",
      `case "$1" in
status) ;;
branch) echo topic ;;
rev-parse) echo ${head} ;;
ls-remote) printf '%s\\trefs/heads/topic\\n' ${head} ;;
remote) echo https://github.com/example/project.git ;;
*) exit 30 ;;
esac`,
    ],
    ["gh", 'printf "%s\\n" "$@" > "$CWB_FIXTURE_DISPATCH_LOG"'],
  ]) {
    const file = join(dir, name);
    await writeFile(file, `#!/bin/sh\n${script}\n`);
    await chmod(file, 0o700);
  }
  const outcome = spawnSync(
    process.execPath,
    [new URL("../package.mjs", import.meta.url).pathname, "desktop", "--platform", "linux-x64", "mac-arm64"],
    { env: { ...process.env, PATH: dir, CWB_FIXTURE_DISPATCH_LOG: dispatchLog }, encoding: "utf8" },
  );
  assert.equal(outcome.status, 0, outcome.stderr);
  assert.match(outcome.stdout, /CI requested/);
  assert.deepEqual((await readFile(dispatchLog, "utf8")).trim().split("\n"), [
    "workflow",
    "run",
    "native-packages.yml",
    "--repo",
    "example/project",
    "--ref",
    "topic",
    "-f",
    "component=desktop",
    "-f",
    `expected_sha=${head}`,
  ]);
});

test("allocates independent default destinations for successive builds", async (t) => {
  const dir = await temp(t);
  const build = async (output) => {
    await mkdir(output);
    await writeFile(join(output, "manifest.json"), "completed");
    return output;
  };
  const first = await withDefaultPackageOutput(dir, "linux-x64", "server", build);
  const second = await withDefaultPackageOutput(dir, "linux-x64", "server", build);
  assert.notEqual(first, second);
  assert.equal(await readFile(join(first, "manifest.json"), "utf8"), "completed");
  assert.equal(await readFile(join(second, "manifest.json"), "utf8"), "completed");
});

test("verifies cached files on reuse and refuses to replace a corrupt entry", async (t) => {
  const dir = await temp(t);
  let writes = 0;
  const create = async (out) => {
    writes++;
    await writeFile(out, "known");
  };
  const pin = { expectedSha256: hash("known") };
  const file = await cachedPackageInput(dir, "fixture", pin, create);
  assert.equal(await cachedPackageInput(dir, "fixture", pin, create), file);
  assert.equal(writes, 1);
  await writeFile(file, "corrupt");
  await assert.rejects(cachedPackageInput(dir, "fixture", pin, create), /Invalid package cache entry/);
  assert.equal(await readFile(file, "utf8"), "corrupt");
  assert.equal(writes, 1);
});

test("binds the freshly built Server to its platform, manifest, notices and SHA256SUMS", async (t) => {
  const dir = await temp(t);
  const binarySha256 = hash("fixture");
  const noticesSha256 = hash("legal");
  await writeFile(join(dir, "cwb-server"), "fixture");
  await writeFile(join(dir, "THIRD_PARTY_NOTICES.txt"), "legal");
  await writeFile(
    join(dir, "manifest.json"),
    JSON.stringify({
      product: "cwb-server",
      target: "linux-x64",
      binarySha256,
      artifacts: [{ name: "THIRD_PARTY_NOTICES.txt", sha256: noticesSha256 }],
    }),
  );
  await writeFile(join(dir, "SHA256SUMS"), `${binarySha256}  cwb-server\n`);
  const review = await sameBuildServerReview(dir, "linux-x64");
  assert.equal(review.sha256, binarySha256);
  assert.equal(review.noticesSha256, noticesSha256);
  assert.equal(review.manifestSha256, hash(await readFile(join(dir, "manifest.json"))));
  await assert.rejects(sameBuildServerReview(dir, "darwin-arm64"), /verification/);
  await writeFile(join(dir, "THIRD_PARTY_NOTICES.txt"), "replaced");
  await assert.rejects(sameBuildServerReview(dir, "linux-x64"), /verification/);
});
