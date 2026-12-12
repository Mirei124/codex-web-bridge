import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  chmod,
  readFile,
  writeFile,
  rm,
  realpath,
  rename,
  readdir,
  open,
  copyFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { checkedCopy, runBuild, buildEnvironment, buildTool, elfRequirements } from "../sea/build-tools.mjs";
import { buildDesktopResources } from "./build-resources.mjs";
import { fileDigest, inspectZip, auditExtractedZip } from "./archive.mjs";
const pinned = JSON.parse(await readFile(new URL("./reviewed-assets.json", import.meta.url), "utf8"))["linux-x64"];
export const appRun =
  '#!/bin/sh\nset -eu\ncase "$0" in */*) location=${0%/*} ;; *) location=. ;; esac\nlocation=$(CDPATH= cd -P -- "$location" && pwd -P) || exit 1\nexec "$location/cwb-workbench" "$@"\n';
const desktop =
  "[Desktop Entry]\nType=Application\nName=CWB Workbench\nComment=Agent workbench\nExec=cwb-workbench\nIcon=cwb-workbench\nTerminal=false\nCategories=Development;Utility;\n";
const icon =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" rx="48" fill="#4f46e5"/><text x="128" y="148" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="62" fill="white">CWB</text></svg>\n';
function toolEnvironment() {
  const env = buildEnvironment();
  for (const key of ["APPIMAGE", "APPDIR", "APPIMAGE_EXTRACT_AND_RUN", "APPIMAGE_TMPDIR"]) delete env[key];
  return env;
}
async function inventory(root) {
  const files = [];
  const visit = async (directory, relative = "") => {
    await chmod(directory, 0o755);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name),
        name = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) await visit(path, name);
      else if (entry.isFile()) {
        const fd = await open(path, "r"),
          stat = await fd.stat();
        await fd.close();
        const mode = stat.mode & 0o111 ? 0o755 : 0o644;
        await chmod(path, mode);
        files.push({ path: name, ...(await fileDigest(path)), mode: mode.toString(8) });
      } else throw Error("AppDir contains a linked or special file");
    }
  };
  await visit(root);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
async function desktopElfAudits(appDir, files) {
  const readelf = await buildTool("readelf"),
    result = {};
  for (const entry of files) {
    const path = join(appDir, entry.path),
      fd = await open(path, "r"),
      signature = Buffer.alloc(4);
    try {
      await fd.read(signature, 0, 4, 0);
    } finally {
      await fd.close();
    }
    if (!signature.equals(Buffer.from([127, 69, 76, 70]))) continue;
    const header = runBuild(readelf, ["-h", path]);
    if (!header.includes("ELF64") || !header.includes("Advanced Micro Devices X86-64"))
      throw Error("AppDir contains an unsupported ELF target");
    const dynamic = runBuild(readelf, ["-d", path]),
      versions = runBuild(readelf, ["--version-info", path], { maxBuffer: 16_777_216 });
    result[entry.path] = {
      ...elfRequirements("", versions, { glibc: "2.35", glibcxx: "3.4.30", cxxabi: "1.3.13" }),
      needed: [...dynamic.matchAll(/\(NEEDED\).*Shared library: \[([^\]]+)\]/g)].map((match) => match[1]),
    };
  }
  return result;
}
/** Reviewed technical AppImage assembly. Public publication is a separate caller. */
export async function buildAppImage({
  electron,
  serverPackage,
  sameBuildServer,
  browser,
  appimagetool,
  runtime,
  workParent,
  prepareNotices,
} = {}) {
  const reviewed = sameBuildServer ? { ...pinned, server: sameBuildServer } : pinned;
  if (
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    [electron, serverPackage, browser, appimagetool, runtime].some(
      (path) => typeof path !== "string" || !isAbsolute(path) || /[\0\r\n]/.test(path),
    )
  )
    throw Error("AppImage requires explicit absolute reviewed linux-x64 inputs");
  const work = await mkdtemp(join(workParent ?? (await realpath(tmpdir())), "cwb-appimage-build-"));
  await chmod(work, 0o700);
  try {
    const zip = join(work, "electron.zip"),
      tool = join(work, "appimagetool.AppImage"),
      rawRuntime = join(work, "runtime"),
      manifestPath = join(work, "server-manifest.json"),
      noticesPath = join(work, "server-notices.txt");
    await checkedCopy(electron, zip, {
      expectedSha256: reviewed.electron.archiveSha256,
      mode: 0o600,
      maximum: 250_000_000,
    });
    await checkedCopy(appimagetool, tool, {
      expectedSha256: reviewed.appimagetool.sha256,
      mode: 0o700,
      maximum: 50_000_000,
    });
    await checkedCopy(runtime, rawRuntime, {
      expectedSha256: reviewed.runtime.sha256,
      mode: 0o600,
      maximum: 10_000_000,
    });
    await checkedCopy(join(serverPackage, "manifest.json"), manifestPath, {
      expectedSha256: reviewed.server.manifestSha256,
      mode: 0o600,
      maximum: 4_194_304,
    });
    await checkedCopy(join(serverPackage, "THIRD_PARTY_NOTICES.txt"), noticesPath, {
      expectedSha256: reviewed.server.noticesSha256,
      mode: 0o600,
      maximum: 64_000_000,
    });
    const serverManifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (
      serverManifest.product !== "cwb-server" ||
      serverManifest.target !== "linux-x64" ||
      serverManifest.binarySha256 !== reviewed.server.sha256
    )
      throw Error("Server package identity does not match the reviewed release");
    const resources = await buildDesktopResources({
      server: join(serverPackage, "cwb-server"),
      sameBuildServer,
      browser,
      workParent: work,
    });
    const entries = await inspectZip(zip),
      appDir = join(work, "CWB_Workbench.AppDir");
    await mkdir(appDir, { mode: 0o755 });
    const unzip = await buildTool("unzip");
    runBuild(unzip, ["-q", zip, "-d", appDir], { cwd: work, timeout: 60000 });
    await auditExtractedZip(appDir, entries);
    await rm(join(appDir, "resources/default_app.asar"));
    await rename(join(appDir, "electron"), join(appDir, "cwb-workbench"));
    await rename(resources.app, join(appDir, "resources/app"));
    await writeFile(join(appDir, "AppRun"), appRun, { mode: 0o755, flag: "wx" });
    await chmod(join(appDir, "AppRun"), 0o755);
    await writeFile(join(appDir, "cwb-workbench.desktop"), desktop, { mode: 0o644, flag: "wx" });
    await writeFile(join(appDir, "cwb-workbench.svg"), icon, { mode: 0o644, flag: "wx" });
    await copyFile(join(appDir, "cwb-workbench.svg"), join(appDir, ".DirIcon"));
    const noticeData = prepareNotices
      ? await prepareNotices({
          work,
          appDir,
          resources: resources.report,
          serverManifest,
          serverManifestPath: manifestPath,
          serverNoticesPath: noticesPath,
        })
      : undefined;
    await rm(resources.work, { recursive: true, force: true });
    const files = await inventory(appDir),
      elfAudits = await desktopElfAudits(appDir, files);
    const toolDirectory = join(work, "tool");
    await mkdir(toolDirectory, { mode: 0o700 });
    runBuild(tool, ["--appimage-extract"], { cwd: toolDirectory, env: toolEnvironment(), timeout: 30000 });
    const toolRoot = join(toolDirectory, "squashfs-root"),
      image = join(work, "CWB_Workbench-linux-x64.AppImage");
    runBuild(
      join(toolRoot, "usr/bin/appimagetool"),
      [
        "--runtime-file",
        rawRuntime,
        "--no-appstream",
        "--mksquashfs-opt=-processors",
        "--mksquashfs-opt=2",
        "--mksquashfs-opt=-no-xattrs",
        "--mksquashfs-opt=-all-root",
        appDir,
        image,
      ],
      {
        cwd: work,
        env: {
          ...toolEnvironment(),
          PATH: join(toolRoot, "usr/bin") + ":" + (process.env.PATH ?? ""),
          ARCH: "x86_64",
          SOURCE_DATE_EPOCH: "0",
        },
        timeout: 120000,
      },
    );
    await chmod(image, 0o755);
    const smoke = spawnSync(image, ["--appimage-version"], {
      cwd: work,
      env: toolEnvironment(),
      encoding: "utf8",
      timeout: 10000,
      maxBuffer: 4096,
    });
    const version = smoke.stderr?.trim();
    if (
      smoke.error ||
      smoke.signal ||
      smoke.status !== 0 ||
      smoke.stdout?.trim() ||
      version !== reviewed.runtime.versionOutput
    )
      throw Error(
        "AppImage runtime smoke failed: " +
          JSON.stringify({
            status: smoke.status,
            signal: smoke.signal,
            error: smoke.error?.message,
            stdout: smoke.stdout,
            stderr: smoke.stderr,
          }),
      );
    const imageFile = await fileDigest(image),
      report = {
        target: "linux-x64",
        technicalImage: true,
        formalPackageCreated: false,
        reviewedAssets: reviewed,
        resources: resources.report,
        serverManifestSha256: reviewed.server.manifestSha256,
        serverNoticesSha256: reviewed.server.noticesSha256,
        files,
        elfAudits,
        imageSha256: imageFile.sha256,
        imageSize: imageFile.size,
        runtimeSmoke: version,
        buildSettings: {
          epoch: 0,
          squashfsProcessors: 2,
          xattrs: false,
          squashfsAllRoot: true,
          explicitRuntime: true,
          defaultSandbox: true,
        },
        ...(noticeData ? { notices: noticeData } : {}),
      };
    await writeFile(join(work, "report.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
    return { work, appDir, image, report };
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2),
    keys = ["--electron", "--server-package", "--browser", "--appimagetool", "--runtime"],
    values = {};
  for (let i = 0; i < keys.length; i++) {
    if (args[i * 2] !== keys[i] || !args[i * 2 + 1])
      throw Error("Technical AppImage inputs are required in fixed documented order");
    values[["electron", "serverPackage", "browser", "appimagetool", "runtime"][i]] = args[i * 2 + 1];
  }
  if (args.length !== 10) throw Error("Unexpected technical AppImage option");
  const result = await buildAppImage(values);
  console.info(
    JSON.stringify(
      { work: result.work, image: result.image, sha256: result.report.imageSha256, formalPackageCreated: false },
      null,
      2,
    ),
  );
}
