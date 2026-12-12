import { readFile, writeFile, chmod, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { packageDmg } from "./desktop/package-dmg.mjs";
import { buildAppImage } from "./desktop/build-appimage.mjs";
import { originalFile } from "./sea/notices.mjs";
import { prepareDesktopNotices, validateRuntimeSources } from "./desktop/notices.mjs";
import { fileDigest } from "./desktop/archive.mjs";
import { packageDestination, publishPackage } from "./sea/publication.mjs";
export const desktopPackageHelp =
  "Usage: pnpm package:desktop --target linux-x64 --electron ABS_OFFICIAL_ZIP --server-package ABS_REVIEWED_SERVER_DIRECTORY --browser ABS_NATIVE_HELPER --appimagetool ABS_FIXED_TOOL --runtime ABS_FIXED_RUNTIME --runtime-sources ABS_SOURCE_DIRECTORY --output-dir ABS_NEW_DIRECTORY\nUse --plan for hashes/URLs. Runtime sources directory must contain runtime-20251108-source.tar.gz, fuse-3.15.0.tar.xz and squashfuse-0.5.2.tar.gz. All inputs are local and reviewed; no download, update, installer or external publication.";
const macPackageHelp =
  "Usage: pnpm package:desktop --target darwin-arm64 --electron ABS_OFFICIAL_ZIP --server-package ABS_REVIEWED_SERVER_DIRECTORY --browser ABS_NATIVE_HELPER --output-dir ABS_NEW_DIRECTORY";
const runtimeReadme = `CWB Workbench — Linux x64 AppImage

The AppImage includes official Electron 45.2.3, the reviewed standalone Server
(Node/SQLite/server SDK) and native agent-browser 0.38.2. It needs no system Node,
source tree or repository node_modules. Codex/Claude CLIs and login remain supplied
by you; configure their absolute executable paths in CWB_CODEX_EXECUTABLE and/or
CWB_CLAUDE_EXECUTABLE before starting. No engine or browser is downloaded.

chmod +x CWB_Workbench-linux-x64.AppImage
./CWB_Workbench-linux-x64.AppImage

Debian 12+ and Ubuntu 22.04+ are the compatibility targets. A normal graphical Linux
desktop supplies GTK/NSS/GBM/X11/Wayland/audio and other platform libraries recorded
in manifest.json. Do not interpret ELF symbol checks as a complete OS GUI test.
The package command does not run full independent platform/browser verification.

For a host without FUSE access use the upstream runtime fallback:
./CWB_Workbench-linux-x64.AppImage --appimage-extract-and-run

The default Chromium sandbox remains enabled. No --no-sandbox or global security
change is added. Normal Linux sandbox/user-namespace and graphical-session support
must be available; do not disable isolation merely to hide a failed startup.

Git inspection needs system Git; SSH fingerprint scanning needs ssh-keyscan on the
execution device. The native helper uses Electron Chromium, not a downloaded browser.
The owned Server is private 127.0.0.1/IPC and stops only after confirmed app exit.
A window close minimizes; use the explicit Exit action and confirm before upgrading.
Independent attached Servers, their tasks and cron survive Electron exit. Explicit
same-machine local browser binding is required to provide native browser control.
HTTP credentials never grant manual browser authority. Unconfirmed local closure
blocks exit; a confirmed local close with unknown independent detach is reported
without fabricating Server proof or stopping that Server.

Optional private primary connection:
./CWB_Workbench-linux-x64.AppImage --server-connection /absolute/private-connection.json
The descriptor contains exactly origin and tokenFile; both descriptor and token
must be owner-only regular files without symlink path components. Add
--local-browser-binding /absolute/private-binding.json only for a same-machine
primary Server's explicit private binding descriptor. Never expose those to WebUI.

Profile storage defaults to the platform appData/cwb_workbench directory.
CWB_DESKTOP_DATA_DIR selects a different profile. Packaged startup rejects
CWB_NODE_EXECUTABLE, CWB_AGENT_BROWSER_EXECUTABLE and CWB_DESKTOP_UI_URL development
overrides; the built-in programs and fixed verified UI must be used.

For a manual upgrade, explicitly quit and verify owned shutdown first. Preserve your
profile, engine configurations, histories and private connection files. Check the
new SHA256SUMS and copy the new image to your chosen path. No updater, account/cloud
registration, automatic system installation or user-data migration is performed.

manifest.json is the last package completion marker. The output directory is new,
with per-file no-clobber/owned-inode rollback rather than group-atomic publication.
THIRD_PARTY_NOTICES.txt preserves original Electron/Chromium, Server Node/SQLite/SDK,
main/preload/UI/helper and runtime declarations. The image licenses/sources folder
contains the named upstream source snapshots. Supplemental runtime notices label
reference versions, not asserted prebuilt versions; no legal interpretation or claim
of a complete relinking kit is supplied. See manifest provenance for exact hashes.
`;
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
    const readme = await artifact("README.txt", runtimeReadme);
    const notice = await artifact(
      "THIRD_PARTY_NOTICES.txt",
      await originalFile(build.appDir, join(build.appDir, "licenses/THIRD_PARTY_NOTICES.txt"), 64_000_000),
    );
    const sums = await artifact("SHA256SUMS", `${binary.sha256}  CWB_Workbench-linux-x64.AppImage\n`);
    const manifest = {
      formatVersion: 1,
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
      artifacts: [binary, readme, notice, sums],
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
