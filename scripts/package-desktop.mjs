import { readFile, writeFile, chmod, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { packageDmg } from "./desktop/package-dmg.mjs";
import { buildAppImage } from "./desktop/build-appimage.mjs";
import { prepareDesktopNotices, validateRuntimeSources } from "./desktop/notices.mjs";
import { fileDigest } from "./desktop/archive.mjs";
import { packageDestination, publishPackage } from "./sea/publication.mjs";
export const desktopPackageHelp =
  "Usage: pnpm package:desktop --target linux-x64 --electron ABS_OFFICIAL_ZIP --server-package ABS_REVIEWED_SERVER_DIRECTORY --browser ABS_NATIVE_HELPER --appimagetool ABS_FIXED_TOOL --runtime ABS_FIXED_RUNTIME --runtime-sources ABS_SOURCE_DIRECTORY --output-dir ABS_NEW_DIRECTORY\nUse --plan for hashes/URLs. Runtime sources directory must contain runtime-20251108-source.tar.gz, fuse-3.15.0.tar.xz and squashfuse-0.5.2.tar.gz. All inputs are local and reviewed; no download, update, installer or external publication.";
const macPackageHelp =
  "Usage: pnpm package:desktop --target darwin-arm64 --electron ABS_OFFICIAL_ZIP --server-package ABS_REVIEWED_SERVER_DIRECTORY --browser ABS_NATIVE_HELPER --output-dir ABS_NEW_DIRECTORY";
export async function packageDesktop(args, { sameBuildServer } = {}) {
  if (args.length === 1 && args[0] === "--help") {
    console.info(desktopPackageHelp);
    return;
  }
  let plan = false;
  const values = new Map();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === "--plan") {
      if (plan) throw Error(desktopPackageHelp);
      plan = true;
      continue;
    }
    if (
      ![
        "--target",
        "--electron",
        "--server-package",
        "--browser",
        "--appimagetool",
        "--runtime",
        "--runtime-sources",
        "--output-dir",
      ].includes(key) ||
      values.has(key) ||
      !args[i + 1] ||
      args[i + 1].startsWith("--")
    )
      throw Error(desktopPackageHelp);
    values.set(key, args[++i]);
  }
  const target = values.get("--target") ?? (plan ? "linux-x64" : undefined);
  if (target === undefined) throw Error(desktopPackageHelp);
  if (!["linux-x64", "darwin-arm64"].includes(target)) throw Error("Unsupported Desktop package target");
  if (plan) {
    if ([...values.keys()].some((key) => key !== "--target"))
      throw Error("--plan cannot be combined with build input/output paths");
    console.info(
      JSON.stringify(
        {
          target: "desktop",
          targetArchitectures: ["linux-x64", "darwin-arm64"],
          status: "implemented",
          distributionPreference: target === "darwin-arm64" ? "DMG" : "AppImage",
          artifactCreated: false,
          command: target === "darwin-arm64" ? macPackageHelp : desktopPackageHelp,
          bundled: [
            "Electron 45.2.3",
            "reviewed standalone Server with Node/SQLite/SDK",
            "native agent-browser 0.38.2",
            "fresh desktop UI",
          ],
          external: [
            target === "darwin-arm64"
              ? "macOS arm64 graphical session"
              : "graphical Linux platform libraries/sandbox support",
            "Codex/Claude CLIs and login",
            "Git/ssh-keyscan for relevant execution-device features",
          ],
          inputs: JSON.parse(await readFile(new URL("./desktop/reviewed-assets.json", import.meta.url), "utf8"))[
            target
          ],
          ...(target === "linux-x64"
            ? {
                runtimeSources: JSON.parse(await readFile(new URL("./desktop/notices.json", import.meta.url), "utf8"))
                  .sourceSnapshots,
              }
            : { signing: "ad-hoc .app; unsigned DMG; no notarization" }),
          publication: "exclusive new directory; per-file no-clobber; manifest last",
        },
        null,
        2,
      ),
    );
    return;
  }
  if (target === "darwin-arm64") return packageDmg(values, sameBuildServer);
  const required = [
    "--electron",
    "--server-package",
    "--browser",
    "--appimagetool",
    "--runtime",
    "--runtime-sources",
    "--output-dir",
  ];
  if (
    values.size !== 8 ||
    required.some((key) => !isAbsolute(values.get(key) ?? "") || /[\0\r\n]/.test(values.get(key)))
  )
    throw Error(desktopPackageHelp);
  const { output, parent } = await packageDestination(values.get("--output-dir"));
  await validateRuntimeSources(values.get("--runtime-sources"));
  let build;
  let result;
  try {
    build = await buildAppImage({
      electron: values.get("--electron"),
      serverPackage: values.get("--server-package"),
      sameBuildServer,
      browser: values.get("--browser"),
      appimagetool: values.get("--appimagetool"),
      runtime: values.get("--runtime"),
      workParent: parent,
      prepareNotices: (context) => prepareDesktopNotices(context, values.get("--runtime-sources")),
    });
    const files = [];
    const artifact = async (name, bytes, mode = 0o644) => {
      const source = join(build.work, name);
      if (bytes !== undefined) await writeFile(source, bytes, { flag: "wx", mode });
      await chmod(source, mode);
      const content = await fileDigest(source);
      files.push({ name, source });
      return {
        name,
        bytes: content.size,
        sha256: content.sha256,
        mode: mode.toString(8),
      };
    };
    // The builder's binary is linked to the fixed distribution name without copying user paths.
    const binary = await artifact("CWB_Workbench-linux-x64.AppImage", undefined, 0o755);
    const sums = await artifact("SHA256SUMS", `${binary.sha256}  CWB_Workbench-linux-x64.AppImage\n`);
    const manifest = {
      formatVersion: 2,
      product: "cwb-workbench",
      target: "linux-x64",
      distribution: "AppImage",
      binarySha256: binary.sha256,
      inputs: build.report.reviewedAssets,
      components: {
        desktop: build.report.resources,
        serverManifestSha256: build.report.serverManifestSha256,
        serverNoticesSha256: build.report.serverNoticesSha256,
      },
      appDirFiles: build.report.files,
      elfAudits: build.report.elfAudits,
      buildSettings: build.report.buildSettings,
      notices: build.report.notices,
      automaticChecks: {
        reviewedInputs: true,
        safeArchiveExtraction: true,
        closedMainPreload: true,
        freshProductionUi: true,
        fixedResourceIntegrity: true,
        elfSymbolLimits: true,
        nativeAppImageRuntimeSmoke: true,
      },
      fullRuntimeValidation: "Not run by the package command; record independent verification against binarySha256",
      compatibilityTargets: ["Debian 12+", "Ubuntu 22.04+"],
      bundled: ["Electron", "standalone Server Node/SQLite/SDK", "native agent-browser", "desktop UI"],
      external: [
        "graphical Linux platform libraries and sandbox support",
        "Codex/Claude CLI and login",
        "Git/ssh-keyscan for relevant execution-device features",
      ],
      excluded: ["user data and login", "reference Demo", "legacy Bridge", "automatic updater", "system installer"],
      publication: "per-file no-clobber, manifest last; not group-atomic",
      artifacts: [binary, sums],
    };
    const manifestSource = join(build.work, "manifest.json");
    await writeFile(manifestSource, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx", mode: 0o644 });
    await chmod(manifestSource, 0o644);
    files.push({ name: "manifest.json", source: manifestSource });
    await publishPackage(output, files);
    result = {
      target: "desktop",
      architecture: "linux-x64",
      status: "built",
      artifactCreated: true,
      outputDirectory: output,
      binary: join(output, "CWB_Workbench-linux-x64.AppImage"),
      sha256: binary.sha256,
      manifest: join(output, "manifest.json"),
    };
  } finally {
    if (build) await rm(build.work, { recursive: true, force: true });
  }
  console.info(JSON.stringify(result, null, 2));
}
