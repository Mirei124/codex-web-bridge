import { createHash } from "node:crypto";
import { readFile, writeFile, chmod, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSea } from "./sea/build.mjs";
import { collectNotices } from "./sea/notices.mjs";
import { packageDestination, publishPackage } from "./sea/publication.mjs";
const root = fileURLToPath(new URL("..", import.meta.url));
export const dashboardPackageHelp =
  "Usage: pnpm package:dashboard --target <linux-x64|darwin-arm64> --node ABSOLUTE_REVIEWED_NODE --output-dir ABSOLUTE_NEW_DIRECTORY\nUse --plan to inspect the source package boundary. No download, installer, update or external publication is performed.";
const runtimeReadme = `CWB Dashboard — Linux x64 single executable

The executable includes its reviewed Node runtime, authenticated gateway and complete
Dashboard HTML/JS/CSS workbench. No system Node, source tree or node_modules is needed
at runtime. UI files are read from verified in-memory assets; they are not extracted.
No SQLite, engine SDK, native browser host or user data is bundled in this gateway.
Debian 12/glibc 2.36 is the compatibility target. See manifest.json for exact hashes;
the package command's help smoke is not full platform or browser validation.

Dashboard connects one already-running primary Server, which owns engines, login,
execution devices, data and cron. Codex/Claude CLI, Git and SSH tooling belong to the
Server's execution device, not this Dashboard. No engines or browsers are downloaded.

Run ./cwb-dashboard after ./cwb-server prints its listening address in another
terminal under the same user. Dashboard uses the Server's private Unix socket.
Open the printed URL and enter the temporary password.

The automatic discovery file includes a private socketPath. For an explicit
--server-connection in Dashboard or Electron, create a separate private regular
JSON descriptor with exactly two fields:
{"origin":"http://server.example.test:43123","tokenFile":"/absolute/private-token"}
The descriptor and token file must be owner-only regular files (0600), with no
symlink path components. Use a primary Server token; never place it in a URL or in
browser storage. HTTPS to the primary Server uses normal Node certificate validation.

./cwb-dashboard --help
./cwb-dashboard start --server-connection /absolute/private-connection.json --port 43124 --public-origin http://dashboard.example.test:43124

Default local startup binds 127.0.0.1. An explicit descriptor or public origin defaults
to 0.0.0.0. Network access requires --public-origin; without it
only the real loopback entry is accepted. Use the exact externally visible origin,
including its port when nonstandard. For HTTPS, provide your own reverse proxy,
preserve Host, disable SSE buffering and upstream write retries. Forwarded headers
cannot grant a different origin. No TLS certificate management is built in.

A fresh temporary access password is printed once per process start. Enter it in
the browser login form, never a URL. Sessions use HttpOnly/SameSite Strict cookies,
CSRF and strict Origin/Host checks; HTTPS public origins use Secure cookies. Server
credentials stay in the gateway. Logout closes only that browser session. SIGINT or
SIGTERM closes the Dashboard listener and SSE subscriptions, not its primary Server
or that Server's running tasks and cron. Restart creates a new password/sessions.

Execution-device pickers browse the primary Server's filesystem, not the browser's.
The browser page is read-only state: native page display and manual control belong
only to the execution Server's explicitly trusted same-machine Electron provider.
Unknown write outcomes require read-only verification; do not replay them to check.

For a manual upgrade, stop only the Dashboard process, verify it exited, check the
new SHA256SUMS and replace your chosen executable. Preserve your private connection
files and primary Server data. This package has no installer or automatic updater.
manifest.json is the final completion marker. Publication is per-file no-clobber
with owned-inode rollback, not group-atomic. Existing destinations are never reused.
Original Node/UI/gateway vendor declarations, including generated CSS sources, are
preserved in THIRD_PARTY_NOTICES.txt; no legal interpretation is supplied.
`;
const macReadme = runtimeReadme
  .replace("Linux x64", "macOS arm64")
  .replace(
    /Debian 12\/glibc 2\.36\s+is the compatibility target/,
    "This package is ad-hoc signed for local validation. It has no Developer ID signature or notarization",
  );

export async function packageDashboard(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.info(dashboardPackageHelp);
    return;
  }
  let plan = false;
  const values = new Map();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === "--plan") {
      if (plan) throw Error(dashboardPackageHelp);
      plan = true;
      continue;
    }
    if (
      !["--target", "--node", "--output-dir"].includes(key) ||
      values.has(key) ||
      !args[i + 1] ||
      args[i + 1].startsWith("--")
    )
      throw Error(dashboardPackageHelp);
    values.set(key, args[++i]);
  }
  const target = values.get("--target") ?? (plan ? "linux-x64" : undefined);
  if (target === undefined) throw Error(dashboardPackageHelp);
  if (!["linux-x64", "darwin-arm64"].includes(target)) throw Error("Unsupported package architecture");
  if (plan) {
    if (values.has("--node") || values.has("--output-dir"))
      throw Error("--plan cannot be combined with build input/output paths");
    console.info(
      JSON.stringify(
        {
          target: "dashboard",
          targetArchitectures: ["linux-x64", "darwin-arm64"],
          status: "implemented",
          distributionPreference: "single-executable",
          artifactCreated: false,
          command: dashboardPackageHelp,
          bundled: ["reviewed Node", "authenticated gateway", "complete Dashboard WebUI"],
          external: ["one existing primary Server and private connection descriptor", "user browser"],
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
  if (values.size !== 3 || !isAbsolute(node ?? "") || /[\0\r\n]/.test(node)) throw Error(dashboardPackageHelp);
  const { output, parent } = await packageDestination(destination);
  let build;
  let result;
  try {
    build = await buildSea({ target: "dashboard", node, profile: "release", workParent: parent, platform: target });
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
    await link(build.binary, join(build.work, "cwb-dashboard"));
    const binary = await artifact("cwb-dashboard", undefined, 0o755);
    const readme = await artifact("README.txt", target === "darwin-arm64" ? macReadme : runtimeReadme);
    const notice = await artifact("THIRD_PARTY_NOTICES.txt", notices.bytes);
    const sums = await artifact("SHA256SUMS", `${binary.sha256}  cwb-dashboard\n`);
    const manifest = {
      formatVersion: 1,
      product: "cwb-dashboard",
      target,
      distribution: "single-executable",
      buildId: build.report.buildId,
      binarySha256: binary.sha256,
      base: { ...build.report.base, sha256: build.report.baseSha256, provenance: build.report.reviewedBase },
      baseAudit: build.report.nativeAudit.base,
      lockSha256: build.report.lockSha256,
      bundleSha256: build.report.bundleSha256,
      buildTools: build.report.toolVersions,
      closedInputs: build.report.closedInputs,
      dependencies: notices.dependencies,
      dashboard: {
        indexSha256: build.report.dashboardIndexSha256,
        index: build.report.dashboardAssets,
        provenanceSha256: build.report.dashboardProvenanceSha256,
        provenance: build.report.dashboardProvenance,
        serving: "validated in-memory assets; no extraction or filesystem fallback",
      },
      nodeLicenseSha256: notices.nodeLicenseSha256,
      automaticChecks: {
        reviewedBase: true,
        ...(target === "darwin-arm64"
          ? { machOSystemLibraries: true, adHocCodeSignature: true }
          : { elfBaseline: true }),
        freshProductionUi: true,
        hashBoundUiProvenance: true,
        embeddedAssetIntegrity: true,
        closedBundle: true,
        isolatedEntrySmoke: true,
      },
      fullRuntimeValidation: "Not run by the package command; record independent verification against binarySha256",
      bundled: ["Node", "authenticated gateway", "complete Dashboard WebUI"],
      external: ["one existing primary Server and private connection descriptor", "user browser"],
      excluded: [
        "SQLite",
        "engine SDK",
        "native browser host",
        "user data and login",
        "installer",
        "automatic updater",
      ],
      publication: "per-file no-clobber, manifest last; not group-atomic",
      artifacts: [binary, readme, notice, sums],
    };
    const manifestSource = join(build.work, "manifest.json");
    await writeFile(manifestSource, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx", mode: 0o644 });
    await chmod(manifestSource, 0o644);
    files.push({ name: "manifest.json", source: manifestSource });
    await publishPackage(output, files);
    result = {
      target: "dashboard",
      architecture: target,
      status: "built",
      artifactCreated: true,
      outputDirectory: output,
      binary: join(output, "cwb-dashboard"),
      sha256: binary.sha256,
      manifest: join(output, "manifest.json"),
    };
  } finally {
    if (build) await rm(build.work, { recursive: true, force: true });
  }
  console.info(JSON.stringify(result, null, 2));
}
