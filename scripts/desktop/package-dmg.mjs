import { brandName, brandSource, macImageName as imageName } from "./brand.mjs";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { buildTool, checkedCopy, runBuild } from "../sea/build-tools.mjs";
import { packageDestination, publishPackage } from "../sea/publication.mjs";
import { auditMachO } from "../sea/macho.mjs";
import { buildDesktopResources } from "./build-resources.mjs";
import { prepareDesktopNotices } from "./notices.mjs";
import { copyServerPackageNotices } from "./server-package.mjs";

const reviews = JSON.parse(await readFile(new URL("./reviewed-assets.json", import.meta.url), "utf8"));
const target = "darwin-arm64";

async function digest(path) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest("hex") };
}

async function createAppIcon(work, resourceDir) {
  const iconset = join(work, "Qitai.iconset"),
    sips = await buildTool("sips");
  await mkdir(iconset);
  for (const size of [16, 32, 128, 256, 512])
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      runBuild(sips, ["-z", pixels, pixels, brandSource, "--out", join(iconset, name)]);
    }
  const icon = join(resourceDir, "Qitai.icns");
  runBuild(await buildTool("iconutil"), ["-c", "icns", "-o", icon, iconset]);
  return icon;
}

async function withMountedImage(hdiutil, image, mount, readOnly, operation) {
  runBuild(
    hdiutil,
    ["attach", "-quiet", "-nobrowse", "-noautoopen", "-mountpoint", mount, ...(readOnly ? ["-readonly"] : []), image],
    { timeout: 120_000 },
  );
  try {
    await operation();
  } finally {
    runBuild(hdiutil, ["detach", "-quiet", mount], { timeout: 120_000 });
  }
}

async function createDiskImage(work, volume, icon) {
  const image = join(work, imageName),
    writable = join(work, "writable.dmg"),
    hdiutil = await buildTool("hdiutil"),
    xattr = await buildTool("xattr");
  await copyFile(icon, join(volume, ".VolumeIcon.icns"));
  runBuild(
    hdiutil,
    ["create", "-quiet", "-volname", brandName, "-fs", "HFS+", "-srcfolder", volume, "-format", "UDRW", writable],
    { timeout: 180_000 },
  );
  // Keep the mount outside the build tree so teardown never recursively walks a live image.
  const mount = await mkdtemp(join(dirname(work), "cwb-dmg-mount-"));
  try {
    const finderInfo = "com.apple.FinderInfo";
    await withMountedImage(hdiutil, writable, mount, false, async () => {
      // The HFS+ root directory uses Finder's kHasCustomIcon flag (0x0400).
      const info = Buffer.alloc(32);
      info.writeUInt16BE(0x0400, 8);
      runBuild(xattr, ["-wx", finderInfo, info.toString("hex"), mount]);
    });
    runBuild(hdiutil, ["convert", "-quiet", writable, "-format", "UDZO", "-o", image], { timeout: 180_000 });
    runBuild(hdiutil, ["verify", image], { timeout: 120_000 });
    await withMountedImage(hdiutil, image, mount, true, async () => {
      const value = runBuild(xattr, ["-px", finderInfo, mount]).replace(/\s/g, "");
      if (!/^[0-9a-f]{64}$/i.test(value) || !(Buffer.from(value, "hex").readUInt16BE(8) & 0x0400))
        throw Error("Packaged DMG did not preserve Finder's custom volume icon flag");
      const data = await digest(icon);
      if (
        data.sha256 !== (await digest(join(mount, ".VolumeIcon.icns"))).sha256 ||
        data.sha256 !== (await digest(join(mount, `${brandName}.app`, "Contents/Resources/Qitai.icns"))).sha256
      )
        throw Error("Packaged DMG icons do not match the generated Qitai app icon");
    });
  } finally {
    await rmdir(mount).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  return image;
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
    await checkedCopy(electron, archive, { expectedSha256: reviewed.electron.archiveSha256, maximum: 280_000_000 });
    const { manifest: serverManifestPath, notices: serverNoticesPath } = await copyServerPackageNotices(
      serverPackage,
      work,
      target,
      reviewed.server,
    );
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
    const app = join(volume, `${brandName}.app`);
    await rename(join(vendor, "Electron.app"), app);
    const resourceDir = join(app, "Contents/Resources");
    await rm(join(resourceDir, "default_app.asar"), { force: true });
    await rename(resources.app, join(resourceDir, "app"));
    const executable = join(app, "Contents/MacOS/Electron");
    const architecture = runBuild(await buildTool("lipo"), ["-archs", executable]).trim();
    if (architecture !== "arm64") throw Error("Electron ZIP does not contain native arm64");
    const mainPlist = join(app, "Contents/Info.plist");
    const plutil = await buildTool("plutil");
    const original = JSON.parse(runBuild(plutil, ["-convert", "json", "-o", "-", mainPlist]));
    if (Object.hasOwn(original, "CFBundleIconName")) runBuild(plutil, ["-remove", "CFBundleIconName", mainPlist]);
    for (const [key, value] of [
      ["CFBundleIdentifier", "com.cwb.workbench"],
      ["CFBundleName", brandName],
      ["CFBundleDisplayName", brandName],
      ["CFBundleIconFile", "Qitai.icns"],
      ["CFBundleVersion", "0.1.0"],
      ["CFBundleShortVersionString", "0.1.0"],
    ])
      runBuild(plutil, [Object.hasOwn(original, key) ? "-replace" : "-insert", key, "-string", value, mainPlist]);
    const icon = await createAppIcon(work, resourceDir);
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
    const image = await createDiskImage(work, volume, icon);
    const binary = await digest(image);
    const sums = join(work, "SHA256SUMS");
    await writeFile(sums, `${binary.sha256}  ${imageName}\n`);
    const files = [image, sums];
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
          formatVersion: 2,
          product: "cwb-workbench",
          displayName: brandName,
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
