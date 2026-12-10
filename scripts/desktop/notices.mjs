import { readFile, writeFile, mkdir, realpath, lstat } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { collectNotices, originalFile } from "../sea/notices.mjs";
import { fileDigest } from "./archive.mjs";
import { checkedCopy } from "../sea/build-tools.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url)),
  directory = fileURLToPath(new URL("./notices/", import.meta.url)),
  specification = JSON.parse(await readFile(new URL("./notices.json", import.meta.url), "utf8")),
  hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function validateRuntimeSources(runtimeSources) {
  if (typeof runtimeSources !== "string" || !isAbsolute(runtimeSources) || /[\0\r\n]/.test(runtimeSources))
    throw Error("--runtime-sources must be an explicit absolute directory");
  const info = await lstat(runtimeSources);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error("Runtime source inputs must be a real directory");
  for (const item of specification.sourceSnapshots) {
    const file = await fileDigest(join(runtimeSources, item.name), {
      maximum: 10_000_000,
      expectedSha256: item.sha256,
    });
    if (file.size !== item.bytes) throw Error("Runtime source snapshot size changed");
  }
}
export async function prepareDesktopNotices(context, runtimeSources) {
  const mac = context.platform === "darwin-arm64";
  if (!mac) await validateRuntimeSources(runtimeSources);
  const licenses = context.licenses ?? join(context.appDir, "licenses");
  await mkdir(licenses, { mode: 0o755 });
  await mkdir(join(licenses, "originals"), { mode: 0o755 });
  await mkdir(join(licenses, "server"), { mode: 0o755 });
  await mkdir(join(licenses, "sources"), { mode: 0o755 });
  const chunks = [
      Buffer.from(
        "CWB Workbench — original third-party declarations\nNo legal interpretation is supplied." +
          (mac
            ? "\n"
            : " Runtime reference-notice versions are not asserted as prebuilt component versions. Upstream source snapshots are included, not claimed as a complete relinking kit.\n"),
      ),
    ],
    originals = [];
  const append = (name, bytes) => {
    chunks.push(Buffer.from(`\n\n=== ${name} (original) ===\n`), bytes);
  };
  const electron = [];
  for (const name of ["LICENSE", "LICENSES.chromium.html"]) {
    const bytes = await originalFile(await realpath(context.appDir), join(context.appDir, name), 16_777_216);
    append("Electron 45.2.3 " + name, bytes);
    electron.push({ file: name, sha256: hash(bytes), bytes: bytes.length });
  }
  const mainUi = await collectNotices(root, {
    report: {
      ...context.resources,
      target: "desktop",
      closedInputs: [...context.resources.closedInputs, ...context.resources.preloadInputs],
    },
  });
  await writeFile(join(licenses, "main-ui-notices.txt"), mainUi.bytes, { flag: "wx", mode: 0o644 });
  append("Desktop main/preload/UI dependencies", mainUi.bytes);
  const server = await originalFile(context.work, context.serverNoticesPath, 64_000_000),
    manifest = await originalFile(context.work, context.serverManifestPath, 4_194_304);
  await writeFile(join(licenses, "server/THIRD_PARTY_NOTICES.txt"), server, { flag: "wx", mode: 0o644 });
  await writeFile(join(licenses, "server/manifest.json"), manifest, { flag: "wx", mode: 0o644 });
  append("Bundled Server Node/SQLite/SDK declarations", server);
  for (const item of specification.originals.filter((item) => !mac || item.component === "agent-browser")) {
    const bytes = await originalFile(await realpath(directory), join(directory, item.file), 1_048_576);
    if (hash(bytes) !== item.sha256) throw Error("Original Desktop declaration changed");
    await writeFile(join(licenses, "originals", item.file), bytes, { flag: "wx", mode: 0o644 });
    append(
      `${item.component} ${item.version ?? (item.referenceNoticeVersion ? "reference " + item.referenceNoticeVersion : "fixed runtime tag")}: ${item.originalName}`,
      bytes,
    );
    originals.push({ ...item, bytes: bytes.length });
  }
  const snapshots = [];
  for (const item of mac ? [] : specification.sourceSnapshots) {
    const copied = await checkedCopy(join(runtimeSources, item.name), join(licenses, "sources", item.name), {
      expectedSha256: item.sha256,
      mode: 0o644,
      maximum: 10_000_000,
    });
    if (copied.size !== item.bytes) throw Error("Runtime source snapshot size changed");
    snapshots.push({ ...item });
  }
  const note = Buffer.from(
    (mac
      ? ""
      : specification.sourcePolicy +
        "\nRuntime source snapshots are named and hashed below. Four supplemental reference notices identify their own versions only; the prebuilt runtime does not declare those exact versions.\n") +
      JSON.stringify({ originals, sourceSnapshots: snapshots }, null, 2) +
      "\n",
  );
  await writeFile(join(licenses, "README.txt"), note, { flag: "wx", mode: 0o644 });
  append("Source provenance and reference notice labels", note);
  const total = chunks.reduce((sum, bytes) => sum + bytes.length, 0);
  if (total > 64_000_000) throw Error("Desktop combined declarations exceed budget");
  const bytes = Buffer.concat(chunks);
  await writeFile(join(licenses, "THIRD_PARTY_NOTICES.txt"), bytes, { flag: "wx", mode: 0o644 });
  return {
    combinedFile: "licenses/THIRD_PARTY_NOTICES.txt",
    combinedSha256: hash(bytes),
    combinedBytes: bytes.length,
    electron,
    server: { manifestSha256: hash(manifest), noticesSha256: hash(server) },
    mainUiDependencies: mainUi.dependencies,
    originals,
    sourceSnapshots: snapshots,
    ...(mac ? {} : { sourcePolicy: specification.sourcePolicy }),
  };
}
