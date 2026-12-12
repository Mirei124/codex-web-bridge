import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { buildTool, checkedCopy, runBuild } from "../sea/build-tools.mjs";
import { packageDestination, publishPackage } from "../sea/publication.mjs";
import { auditMachO } from "../sea/macho.mjs";
import { buildDesktopResources } from "./build-resources.mjs";
import { prepareDesktopNotices } from "./notices.mjs";

const reviews = JSON.parse(await readFile(new URL("./reviewed-assets.json", import.meta.url), "utf8"));
const target = "darwin-arm64";
const imageName = "CWB_Workbench-darwin-arm64.dmg";

async function digest(path) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest("hex") };
}

export async function packageDmg(values, sameBuildServer) {
  const reviewed = sameBuildServer ? { ...reviews[target], server: sameBuildServer } : reviews[target];
  const electron = values.get("--electron"),
    serverPackage = values.get("--server-package"),
    browser = values.get("--browser");
  if (
    !reviewed ||
    process.platform !== "darwin" ||
    process.arch !== "arm64" ||
    values.size !== 5 ||
    [electron, serverPackage, browser].some((path) => !isAbsolute(path ?? "") || /[\0\r\n]/.test(path))
  )
    throw Error("DMG requires native macOS arm64 and explicit reviewed Electron, Server and browser inputs");
  const { output, parent } = await packageDestination(values.get("--output-dir"));
  const work = await mkdtemp(join(parent, "cwb-dmg-"));
  await chmod(work, 0o700);
  try {
    const archive = join(work, "electron.zip"),
      vendor = join(work, "vendor"),
      volume = join(work, "volume");
    const serverManifestPath = join(work, "server-manifest.json");
    const serverNoticesPath = join(work, "server-notices.txt");
    await checkedCopy(electron, archive, { expectedSha256: reviewed.electron.archiveSha256, maximum: 280_000_000 });
    await checkedCopy(join(serverPackage, "manifest.json"), serverManifestPath, {
      expectedSha256: reviewed.server.manifestSha256,
      maximum: 4_194_304,
    });
    await checkedCopy(join(serverPackage, "THIRD_PARTY_NOTICES.txt"), serverNoticesPath, {
      expectedSha256: reviewed.server.noticesSha256,
      maximum: 64_000_000,
    });
    const server = JSON.parse(await readFile(serverManifestPath, "utf8"));
    if (server.product !== "cwb-server" || server.target !== target || server.binarySha256 !== reviewed.server.sha256)
      throw Error("Server package identity does not match the reviewed macOS release");
    const resources = await buildDesktopResources({
      server: join(serverPackage, "cwb-server"),
      sameBuildServer,
      browser,
      workParent: work,
      target,
    });
    await mkdir(vendor);
    await mkdir(volume);
    runBuild(await buildTool("ditto"), ["-x", "-k", archive, vendor], { timeout: 60_000 });
    const app = join(volume, "CWB Workbench.app");
    await rename(join(vendor, "Electron.app"), app);
    const resourceDir = join(app, "Contents/Resources");
    await rm(join(resourceDir, "default_app.asar"), { force: true });
    await rename(resources.app, join(resourceDir, "app"));
    const executable = join(app, "Contents/MacOS/Electron");
    const architecture = runBuild(await buildTool("lipo"), ["-archs", executable]).trim();
    if (architecture !== "arm64") throw Error("Electron ZIP does not contain native arm64");
    const mainPlist = join(app, "Contents/Info.plist");
    for (const [key, value] of [
      ["CFBundleIdentifier", "com.cwb.workbench"],
      ["CFBundleName", "CWB Workbench"],
      ["CFBundleDisplayName", "CWB Workbench"],
      ["CFBundleVersion", "0.1.0"],
      ["CFBundleShortVersionString", "0.1.0"],
    ])
      runBuild(await buildTool("plutil"), ["-replace", key, "-string", value, mainPlist]);
    const licenses = join(resourceDir, "licenses");
    const notices = await prepareDesktopNotices({
      platform: target,
      appDir: vendor,
      licenses,
      resources: resources.report,
      work,
      serverManifestPath,
      serverNoticesPath,
    });
    const codesign = await buildTool("codesign");
    const sign = (bundle) =>
      runBuild(codesign, ["--force", "--sign", "-", "--preserve-metadata=entitlements", bundle], { timeout: 60_000 });
    const frameworks = join(app, "Contents/Frameworks");
    for (const bundle of await readdir(frameworks))
      if (/\.(?:app|framework)$/.test(bundle)) sign(join(frameworks, bundle));
    sign(app);
    runBuild(codesign, ["--verify", "--deep", "--strict", app], { timeout: 60_000 });
    await symlink("/Applications", join(volume, "Applications"));
    const image = join(work, imageName);
    const hdiutil = await buildTool("hdiutil");
    runBuild(
      hdiutil,
      ["create", "-quiet", "-volname", "CWB Workbench", "-srcfolder", volume, "-format", "UDZO", image],
      { timeout: 180_000 },
    );
    runBuild(hdiutil, ["verify", image], { timeout: 120_000 });
    const binary = await digest(image);
    const README = join(work, "README.txt");
    const sums = join(work, "SHA256SUMS");
    const thirdParty = join(work, "THIRD_PARTY_NOTICES.txt");
    await writeFile(
      README,
      "CWB Workbench 0.1.0 — macOS arm64\n\nMount the disk image and copy CWB Workbench.app into Applications.\nThe locally validated .app is ad-hoc signed. The DMG is unsigned and this package has no Developer ID signature or notarization. Gatekeeper may deny a downloaded copy.\nCodex and Claude are provided separately by the user.\n",
    );
    await writeFile(sums, `${binary.sha256}  ${imageName}\n`);
    await copyFile(join(licenses, "THIRD_PARTY_NOTICES.txt"), thirdParty);
    const files = [image, README, thirdParty, sums];
    const artifacts = [];
    for (const path of files) {
      await chmod(path, 0o644);
      artifacts.push({ name: path.split("/").at(-1), ...(await digest(path)), mode: "644" });
    }
    const manifestPath = join(work, "manifest.json");
    await writeFile(
      manifestPath,
      JSON.stringify(
        {
          formatVersion: 1,
          product: "cwb-workbench",
          target,
          distribution: "dmg",
          binarySha256: binary.sha256,
          inputs: reviewed,
          appVersion: "0.1.0",
          signing: { app: "ad-hoc", diskImage: "unsigned", notarized: false },
          components: {
            server: await auditMachO(join(resourceDir, "app/bin/cwb-server")),
            browser: resources.report.audit.browser,
            electron: architecture,
          },
          assetIndexSha256: resources.report.assetIndexSha256,
          notices,
          artifacts,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o644 },
    );
    await publishPackage(
      output,
      [...files, manifestPath].map((source) => ({ name: source.split("/").at(-1), source })),
    );
    console.info(
      JSON.stringify(
        {
          target: "desktop",
          architecture: target,
          status: "built",
          artifactCreated: true,
          outputDirectory: output,
          binary: join(output, imageName),
          sha256: binary.sha256,
          manifest: join(output, "manifest.json"),
        },
        null,
        2,
      ),
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
