import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, open } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { fileDigest } from "./archive.mjs";
import { verifyManifestNotices } from "../sea/package-notices.mjs";
import { buildEnvironment } from "../sea/build-tools.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url)),
  script = join(root, "scripts/package.mjs");
const command = (args, extra = {}) =>
  spawnSync(process.execPath, [script, "desktop", ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 1048576,
    env: { ...buildEnvironment(), ...extra },
  });
test("Desktop public plans are read-only; unsupported/mixed/missing inputs reject before lifecycle changes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-desktop-cli-"));
  try {
    const plan = command(["--plan"]);
    assert.equal(plan.status, 0);
    assert.equal(JSON.parse(plan.stdout).artifactCreated, false);
    assert.equal(JSON.parse(plan.stdout).distributionPreference, "AppImage");
    assert.equal(JSON.parse(plan.stdout).runtimeSources, undefined);
    assert.equal(JSON.parse(plan.stdout).runtimeSourceReferences.length, 3);
    assert.ok(JSON.parse(plan.stdout).runtimeSourceReferences.every((entry) => entry.bundled === false));
    const macPlan = command(["--target", "darwin-arm64", "--plan"]);
    assert.equal(macPlan.status, 0);
    const mac = JSON.parse(macPlan.stdout);
    assert.equal(mac.distributionPreference, "DMG");
    assert.equal(mac.artifactCreated, false);
    assert.match(mac.signing, /ad-hoc/);
    assert.equal(mac.runtimeSources, undefined);
    for (const args of [
      ["--target", "darwin-arm64"],
      ["--target", "linux-x64", "--unknown", "x"],
      ["--plan", "--electron", "/missing"],
      ["--target", "linux-x64", "--target", "linux-x64"],
    ]) {
      const result = command(args);
      assert.equal(result.status, 2, result.stderr);
      assert.ok(!result.stdout.includes('"artifactCreated": true'));
    }
    const output = join(directory, "existing");
    await mkdir(output);
    const args = [
      "--target",
      "linux-x64",
      ...["--electron", "--server-package", "--browser", "--appimagetool", "--runtime", "--runtime-sources"].flatMap(
        (key) => [key, "/missing"],
      ),
      "--output-dir",
      output,
    ];
    assert.equal(command(args).status, 2);
    assert.deepEqual(await readdir(output), []);
    assert.deepEqual(await readdir(directory), ["existing"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("all vendored original declarations match their reviewed hashes and preserve reference version labels", async () => {
  const spec = JSON.parse(await readFile(new URL("./notices.json", import.meta.url), "utf8"));
  for (const item of spec.originals)
    assert.equal(
      (await fileDigest(fileURLToPath(new URL("./notices/" + item.file, import.meta.url)))).sha256,
      item.sha256,
    );
  for (const name of ["musl", "zstd", "zlib", "mimalloc"]) {
    const item = spec.originals.find((value) => value.component === name);
    assert.ok(item.referenceNoticeVersion);
    assert.equal(item.prebuiltVersion, "not declared");
  }
  assert.equal(spec.sourceSnapshots.length, 3);
});
async function rejectPrivateStrings(path, needles) {
  const fd = await open(path, "r");
  try {
    const chunk = Buffer.alloc(1048576),
      size = Math.max(...needles.map((value) => Buffer.byteLength(value)));
    let tail = Buffer.alloc(0);
    while (true) {
      const { bytesRead } = await fd.read(chunk, 0, chunk.length, null);
      if (!bytesRead) break;
      const bytes = Buffer.concat([tail, chunk.subarray(0, bytesRead)]);
      for (const needle of needles) assert.ok(!bytes.includes(Buffer.from(needle)), needle);
      tail = bytes.subarray(Math.max(0, bytes.length - size));
    }
  } finally {
    await fd.close();
  }
}
const mapping = {
    "--electron": "CWB_TEST_ELECTRON_ARCHIVE",
    "--server-package": "CWB_TEST_SERVER_PACKAGE",
    "--browser": "CWB_TEST_DESKTOP_BROWSER",
    "--appimagetool": "CWB_TEST_APPIMAGETOOL",
    "--runtime": "CWB_TEST_APPIMAGE_RUNTIME",
  },
  enabled = Object.values(mapping).every((key) => process.env[key]);
test(
  "public Desktop CLI publishes exactly three consistent files with external notices, compact locales and no private inputs",
  { skip: !enabled, timeout: 180000 },
  async () => {
    const directory = await mkdtemp(join(process.env.CWB_TEST_DESKTOP_WORK_PARENT ?? tmpdir(), "cwb-desktop-public-")),
      output = join(directory, "image"),
      canary = "CWB_PRIVATE_APPIMAGE_VITE_CANARY_73f9";
    try {
      const args = [
        "--target",
        "linux-x64",
        ...Object.entries(mapping).flatMap(([flag, key]) => [flag, process.env[key]]),
        "--runtime-sources",
        join(directory, "unused-legacy-source-directory"),
        "--output-dir",
        output,
      ];
      const result = command(args, { VITE_PRIVATE_CANARY: canary });
      assert.equal(result.status, 0, result.stderr);
      const reply = JSON.parse(result.stdout),
        manifest = JSON.parse(await readFile(join(output, "manifest.json"), "utf8"));
      assert.equal(reply.artifactCreated, true);
      assert.equal(manifest.distribution, "AppImage");
      assert.equal(reply.sha256, manifest.binarySha256);
      assert.deepEqual((await readdir(output)).sort(), ["Qitai-linux-x64.AppImage", "SHA256SUMS", "manifest.json"]);
      for (const item of manifest.artifacts) {
        const file = join(output, item.name),
          digest = await fileDigest(file);
        assert.equal(digest.sha256, item.sha256);
        assert.equal(digest.size, item.bytes);
        await rejectPrivateStrings(file, [canary, directory, root.slice(0, -1)]);
      }
      assert.equal(manifest.notices.sourceSnapshots.length, 3);
      assert.ok(manifest.notices.sourceSnapshots.every((entry) => entry.bundled === false));
      assert.equal(manifest.formatVersion, 2);
      assert.equal(manifest.notices.combinedField, "thirdPartyNotices.text");
      assert.equal(manifest.notices.combinedFile, undefined);
      const notices = verifyManifestNotices(manifest.thirdPartyNotices, manifest.notices.combinedSha256);
      assert.equal(notices.length, manifest.notices.combinedBytes);
      const extracted = await mkdtemp(join(directory, "extract-"));
      const extraction = spawnSync(join(output, "Qitai-linux-x64.AppImage"), ["--appimage-extract"], {
        cwd: extracted,
        encoding: "utf8",
        timeout: 30_000,
      });
      assert.equal(extraction.status, 0, extraction.stderr);
      const appDir = join(extracted, "squashfs-root");
      assert.equal(manifest.displayName, "栖台 Qitai");
      const icon = await readFile(join(root, "assets/brand/qitai.png"));
      assert.deepEqual(await readFile(join(appDir, "cwb-workbench.png")), icon);
      assert.deepEqual(await readFile(join(appDir, ".DirIcon")), icon);
      assert.match(
        await readFile(join(appDir, "cwb-workbench.desktop"), "utf8"),
        /\nName=栖台 Qitai\n[\s\S]*\nExec=cwb-workbench\nIcon=cwb-workbench\nStartupWMClass=cwb-workbench\n/,
      );
      const entries = await readdir(appDir);
      for (const unwanted of ["licenses", "LICENSE", "LICENSES.chromium.html", "THIRD_PARTY_NOTICES.txt"]) {
        assert.ok(!entries.includes(unwanted), unwanted);
      }
      assert.deepEqual((await readdir(join(appDir, "locales"))).sort(), ["en-US.pak", "zh-CN.pak", "zh-TW.pak"]);
      await rm(extracted, { recursive: true });
      assert.ok(notices.includes(Buffer.from("Apache License")));
      assert.ok(notices.includes(Buffer.from("GNU LESSER GENERAL PUBLIC LICENSE")));
      assert.ok(notices.includes(Buffer.from("Chromium")));
      assert.ok(manifest.notices.mainUiDependencies.some((dep) => dep.name === "ws"));
      assert.ok(manifest.notices.mainUiDependencies.some((dep) => dep.name === "react"));
      assert.equal(
        await readFile(join(output, "SHA256SUMS"), "utf8"),
        `${manifest.binarySha256}  Qitai-linux-x64.AppImage\n`,
      );
      assert.deepEqual(await readdir(directory), ["image"]);
      assert.equal(command(args).status, 2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);
