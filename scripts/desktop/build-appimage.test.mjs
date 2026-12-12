import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { buildAppImage, appRun, pruneAppImage } from "./build-appimage.mjs";
import { fileDigest } from "./archive.mjs";
import { prepareDesktopNotices } from "./notices.mjs";
import { verifyManifestNotices } from "../sea/package-notices.mjs";
test("AppRun preserves literal arguments/cwd with an empty PATH and never disables sandbox", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-apprun-"));
  try {
    const directory = join(root, "CWB space $() 中文.AppDir"),
      cwd = join(root, "cwd");
    await mkdir(directory);
    await mkdir(cwd);
    await writeFile(join(directory, "AppRun"), appRun, { mode: 0o755 });
    await writeFile(join(directory, "cwb-workbench"), '#!/bin/sh\nprintf "%s\\n" "$PWD" "$@"\n', { mode: 0o755 });
    const result = spawnSync(
      join(directory, "AppRun"),
      ["--server-connection", "/literal $() file.json", "--ozone-platform=x11"],
      { cwd, env: { PATH: "/nonexistent" }, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split("\n"), [
      cwd,
      "--server-connection",
      "/literal $() file.json",
      "--ozone-platform=x11",
    ]);
    assert.ok(!appRun.includes("no-sandbox"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("bad reviewed AppImage inputs fail before program execution and leave no partial work", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-image-reject-"));
  try {
    const fake = join(root, "fake");
    await writeFile(fake, "#!/bin/sh\ntouch " + join(root, "EXECUTED") + "\n", { mode: 0o700 });
    await assert.rejects(
      buildAppImage({
        electron: fake,
        serverPackage: root,
        browser: fake,
        appimagetool: fake,
        runtime: fake,
        workParent: root,
      }),
      /reviewed/,
    );
    assert.deepEqual(await readdir(root), ["fake"]);
    await assert.rejects(buildAppImage({ electron: "relative" }), /absolute/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("Linux AppDir pruning drops redundant notices and locales and preserves other runtime files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-prune-appimage-"));
  try {
    const locales = join(directory, "locales");
    await mkdir(locales);
    for (const name of ["en-US.pak", "zh-CN.pak", "zh-TW.pak", "en-GB.pak", "de.pak"])
      await writeFile(join(locales, name), name);
    for (const name of ["LICENSE", "LICENSES.chromium.html", "chrome-sandbox", "resources.pak"])
      await writeFile(join(directory, name), name);
    await pruneAppImage(directory);
    assert.deepEqual((await readdir(locales)).sort(), ["en-US.pak", "zh-CN.pak", "zh-TW.pak"]);
    assert.deepEqual((await readdir(directory)).sort(), ["chrome-sandbox", "locales", "resources.pak"]);
    assert.equal(await readFile(join(directory, "resources.pak"), "utf8"), "resources.pak");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("preserves Linux declaration originals in manifest text and keeps the macOS license layout", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "cwb-desktop-notices-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const appDir = join(work, "app");
  await mkdir(appDir);
  await writeFile(join(appDir, "LICENSE"), "Electron fixture notice\n");
  await writeFile(join(appDir, "LICENSES.chromium.html"), "<html>Chromium fixture 原文</html>\n");
  const serverManifestPath = join(work, "server-manifest.json");
  const serverNoticesPath = join(work, "server-notices.txt");
  await writeFile(serverManifestPath, "{}\n");
  await writeFile(serverNoticesPath, "Server fixture notice\n");
  const uiProvenance = { version: 1, sources: {}, generatedPackages: [] };
  const resources = {
    closedInputs: [],
    preloadInputs: [],
    uiProvenance,
    uiProvenanceSha256: createHash("sha256").update(JSON.stringify(uiProvenance)).digest("hex"),
  };
  const inputs = { work, appDir, resources, serverManifestPath, serverNoticesPath };
  const linux = await prepareDesktopNotices(inputs);
  const bytes = verifyManifestNotices(linux.thirdPartyNotices, linux.combinedSha256);
  const text = bytes.toString("utf8");
  assert.ok(text.includes("Electron fixture notice\n"));
  assert.ok(text.includes("<html>Chromium fixture 原文</html>\n"));
  assert.ok(text.includes("Server fixture notice\n"));
  assert.ok(linux.sourceSnapshots.every((snapshot) => snapshot.bundled === false));
  assert.ok(!(await readdir(appDir)).includes("licenses"));

  const mac = await prepareDesktopNotices({ ...inputs, platform: "darwin-arm64" });
  assert.equal(mac.thirdPartyNotices, undefined);
  assert.deepEqual(mac.sourceSnapshots, []);
  assert.equal((await fileDigest(join(appDir, mac.combinedFile))).sha256, mac.combinedSha256);
});

const enabled = [
  "CWB_TEST_ELECTRON_ARCHIVE",
  "CWB_TEST_SERVER_PACKAGE",
  "CWB_TEST_DESKTOP_BROWSER",
  "CWB_TEST_APPIMAGETOOL",
  "CWB_TEST_APPIMAGE_RUNTIME",
].every((key) => process.env[key]);
test(
  "builds a reviewed real AppImage with fixed runtime, closed resources and no private source paths",
  { skip: !enabled, timeout: 180000 },
  async () => {
    let result;
    try {
      result = await buildAppImage({
        workParent: process.env.CWB_TEST_DESKTOP_WORK_PARENT,
        electron: process.env.CWB_TEST_ELECTRON_ARCHIVE,
        serverPackage: process.env.CWB_TEST_SERVER_PACKAGE,
        browser: process.env.CWB_TEST_DESKTOP_BROWSER,
        appimagetool: process.env.CWB_TEST_APPIMAGETOOL,
        runtime: process.env.CWB_TEST_APPIMAGE_RUNTIME,
      });
      const { report, image, appDir, work } = result;
      assert.equal(report.formalPackageCreated, false);
      assert.equal(report.buildSettings.explicitRuntime, true);
      assert.equal(report.buildSettings.squashfsAllRoot, true);
      assert.equal((await fileDigest(image)).sha256, report.imageSha256);
      assert.ok(report.runtimeSmoke.includes("dd6cebe"));
      assert.ok(report.elfAudits["cwb-workbench"]);
      assert.ok(report.files.every((file) => file.mode === "644" || file.mode === "755"));
      assert.ok(!report.files.some((file) => file.path.includes("default_app.asar")));
      assert.ok(!JSON.stringify(report).includes(work));
      assert.equal(await readFile(join(appDir, "AppRun"), "utf8"), appRun);
    } finally {
      if (result) await rm(result.work, { recursive: true, force: true });
    }
  },
);
