import { createHash } from "node:crypto";
import { readFile, writeFile, chmod, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSea } from "./sea/build.mjs";
import { collectNotices } from "./sea/notices.mjs";
import { manifestNotices } from "./sea/package-notices.mjs";
import { packageDestination, publishPackage } from "./sea/publication.mjs";
const root = fileURLToPath(new URL("..", import.meta.url));
export const serverPackageHelp =
  "Usage: pnpm package:server --target <linux-x64|darwin-arm64> --node ABSOLUTE_REVIEWED_NODE --output-dir ABSOLUTE_NEW_DIRECTORY\nUse --plan to inspect the source package boundary. No download, installer, update or external publication is performed.";
export async function packageServer(args, { quiet = false } = {}) {
  if (args.length === 1 && args[0] === "--help") {
    console.info(serverPackageHelp);
    return;
  }
  let plan = false;
  const values = new Map();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === "--plan") {
      if (plan) throw Error(serverPackageHelp);
      plan = true;
      continue;
    }
    if (
      !["--target", "--node", "--output-dir"].includes(key) ||
      values.has(key) ||
      !args[i + 1] ||
      args[i + 1].startsWith("--")
    )
      throw Error(serverPackageHelp);
    values.set(key, args[++i]);
  }
  const target = values.get("--target") ?? (plan ? "linux-x64" : undefined);
  if (target === undefined) throw Error(serverPackageHelp);
  if (!["linux-x64", "darwin-arm64"].includes(target)) throw Error("Unsupported package architecture");
  if (plan) {
    if (values.has("--node") || values.has("--output-dir"))
      throw Error("--plan cannot be combined with build input/output paths");
    console.info(
      JSON.stringify(
        {
          target: "server",
          targetArchitectures: ["linux-x64", "darwin-arm64"],
          status: "implemented",
          distributionPreference: "single-executable",
          artifactCreated: false,
          command: serverPackageHelp,
          bundled: ["reviewed Node", "SQLite", "server SDK dependencies"],
          external: [
            "Codex/Claude CLI and login",
            "Git for workspace inspection",
            "ssh-keyscan for SSH host-key scanning",
          ],
          publication: "exclusive new directory; per-file no-clobber; manifest last",
        },
        null,
        2,
      ),
    );
    return;
  }
  const node = values.get("--node"),
    destination = values.get("--output-dir");
  if (values.size !== 3 || !isAbsolute(node ?? "") || /[\0\r\n]/.test(node)) throw Error(serverPackageHelp);
  const { output, parent } = await packageDestination(destination);
  let build;
  let result;
  try {
    build = await buildSea({ target: "server", node, profile: "release", workParent: parent, platform: target });
    const notices = await collectNotices(root, build);
    const files = [];
    const artifact = async (name, bytes, mode = 0o644) => {
      const source = join(build.work, name);
      if (bytes !== undefined) await writeFile(source, bytes, { flag: "wx", mode });
      await chmod(source, mode);
      const content = await readFile(source);
      files.push({ name, source });
      return {
        name,
        bytes: content.length,
        sha256: createHash("sha256").update(content).digest("hex"),
        mode: mode.toString(8),
      };
    };
    // The builder's binary is linked to the fixed distribution name without copying user paths.
    const { link } = await import("node:fs/promises");
    await link(build.binary, join(build.work, "cwb-server"));
    const binary = await artifact("cwb-server", undefined, 0o755);
    const sums = await artifact("SHA256SUMS", `${binary.sha256}  cwb-server\n`);
    const manifest = {
      formatVersion: 2,
      product: "cwb-server",
      target,
      distribution: "single-executable",
      buildId: build.report.buildId,
      binarySha256: binary.sha256,
      base: { ...build.report.base, sha256: build.report.baseSha256, provenance: build.report.reviewedBase },
      sqlite: {
        ...build.report.nativeAssets["better_sqlite3.node"],
        audit: build.report.nativeAudit.sqlite,
        probe: build.report.nativeAudit.sqliteProbe,
      },
      baseAudit: build.report.nativeAudit.base,
      lockSha256: build.report.lockSha256,
      bundleSha256: build.report.bundleSha256,
      buildTools: build.report.toolVersions,
      closedInputs: build.report.closedInputs,
      dependencies: notices.dependencies,
      nodeLicenseSha256: notices.nodeLicenseSha256,
      automaticChecks: {
        reviewedBase: true,
        ...(target === "darwin-arm64"
          ? { machOSystemLibraries: true, adHocCodeSignature: true }
          : { elfBaseline: true }),
        sqliteAbi: true,
        closedBundle: true,
        isolatedEntrySmoke: true,
      },
      fullRuntimeValidation: "Not run by the package command; record independent verification against binarySha256",
      bundled: ["Node", "SQLite", "server SDK dependencies"],
      external: [
        "Codex and Claude CLIs with user login",
        "Git for workspace inspection",
        "ssh-keyscan for SSH host-key scanning",
      ],
      excluded: ["user data", "native CLI binaries and login", "installer", "automatic updater"],
      optionalNativeAccelerators: "excluded; bundled JS/WASM fallback",
      nativeCache: {
        root: "resolved temporary directory/cwb_workbench-sea-<uid>/<buildId>",
        directoryMode: "0700",
        fileMode: "0600",
        policy: "hash/inode checked; reject symlink, corruption and permissive entries",
      },
      publication: "per-file no-clobber, manifest last; not group-atomic",
      thirdPartyNotices: manifestNotices(notices.bytes),
      artifacts: [binary, sums],
    };
    const manifestSource = join(build.work, "manifest.json");
    await writeFile(manifestSource, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx", mode: 0o644 });
    await chmod(manifestSource, 0o644);
    files.push({ name: "manifest.json", source: manifestSource });
    await publishPackage(output, files);
    result = {
      target: "server",
      architecture: target,
      status: "built",
      artifactCreated: true,
      outputDirectory: output,
      binary: join(output, "cwb-server"),
      sha256: binary.sha256,
      manifest: join(output, "manifest.json"),
    };
  } finally {
    if (build) await rm(build.work, { recursive: true, force: true });
  }
  if (!quiet) console.info(JSON.stringify(result, null, 2));
}
