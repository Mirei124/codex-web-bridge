import { brandName } from "./brand.mjs";
import { readFile, writeFile, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { collectNotices, originalFile } from "../sea/notices.mjs";
import { manifestNotices } from "../sea/package-notices.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url)),
  directory = fileURLToPath(new URL("./notices/", import.meta.url)),
  specification = JSON.parse(await readFile(new URL("./notices.json", import.meta.url), "utf8")),
  hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const runtimeSourceReferences = specification.sourceSnapshots.map((source) => ({ ...source, bundled: false }));
export async function prepareDesktopNotices(context) {
  const mac = context.platform === "darwin-arm64";
  const licenses = context.licenses ?? join(context.appDir, "licenses");
  if (mac) {
    await mkdir(licenses, { mode: 0o755 });
    await mkdir(join(licenses, "originals"), { mode: 0o755 });
    await mkdir(join(licenses, "server"), { mode: 0o755 });
    await mkdir(join(licenses, "sources"), { mode: 0o755 });
  }
  const chunks = [
      Buffer.from(
        `${brandName} — original third-party declarations\nNo legal interpretation is supplied.` +
          (mac
            ? "\n"
            : " Runtime reference-notice versions are not asserted as prebuilt component versions. Upstream source references are listed below.\n"),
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
  if (mac) await writeFile(join(licenses, "main-ui-notices.txt"), mainUi.bytes, { flag: "wx", mode: 0o644 });
  append("Desktop main/preload/UI dependencies", mainUi.bytes);
  const server = await originalFile(context.work, context.serverNoticesPath, 64_000_000),
    manifest = await originalFile(context.work, context.serverManifestPath, 4_194_304);
  if (mac) await writeFile(join(licenses, "server/THIRD_PARTY_NOTICES.txt"), server, { flag: "wx", mode: 0o644 });
  if (mac) await writeFile(join(licenses, "server/manifest.json"), manifest, { flag: "wx", mode: 0o644 });
  append("Bundled Server Node/SQLite/SDK declarations", server);
  for (const item of specification.originals.filter((item) => !mac || item.component === "agent-browser")) {
    const bytes = await originalFile(await realpath(directory), join(directory, item.file), 1_048_576);
    if (hash(bytes) !== item.sha256) throw Error("Original Desktop declaration changed");
    if (mac) await writeFile(join(licenses, "originals", item.file), bytes, { flag: "wx", mode: 0o644 });
    append(
      `${item.component} ${item.version ?? (item.referenceNoticeVersion ? "reference " + item.referenceNoticeVersion : "fixed runtime tag")}: ${item.originalName}`,
      bytes,
    );
    originals.push({ ...item, bytes: bytes.length });
  }
  const snapshots = mac ? [] : runtimeSourceReferences;
  const note = Buffer.from(
    (mac
      ? ""
      : "Runtime source snapshots are referenced below by name, URL and hash. The archives are not bundled. Four supplemental reference notices identify their own versions only; the prebuilt runtime does not declare those exact versions.\n") +
      JSON.stringify({ originals, sourceSnapshots: snapshots }, null, 2) +
      "\n",
  );
  if (mac) await writeFile(join(licenses, "README.txt"), note, { flag: "wx", mode: 0o644 });
  append("Source provenance and reference notice labels", note);
  const total = chunks.reduce((sum, bytes) => sum + bytes.length, 0);
  if (total > 64_000_000) throw Error("Desktop combined declarations exceed budget");
  const bytes = Buffer.concat(chunks);
  if (mac) await writeFile(join(licenses, "THIRD_PARTY_NOTICES.txt"), bytes, { flag: "wx", mode: 0o644 });
  return {
    ...(mac
      ? { combinedFile: "licenses/THIRD_PARTY_NOTICES.txt" }
      : { combinedField: "thirdPartyNotices.text", thirdPartyNotices: manifestNotices(bytes) }),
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
