import { lstat, readdir, realpath, open } from "node:fs/promises";
import { constants } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { createHash } from "node:crypto";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inside = (root, file) => {
  const rel = relative(root, file);
  return !rel.startsWith("..") && !isAbsolute(rel);
};
export async function originalFile(root, file, maximum = 4_194_304) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > maximum || !inside(root, await realpath(file)))
    throw Error("A bundled dependency notice is not a bounded original package file");
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    if (
      !before.isFile() ||
      before.size > maximum ||
      before.dev !== info.dev ||
      before.ino !== info.ino ||
      before.size !== info.size ||
      before.mtimeMs !== info.mtimeMs ||
      before.ctimeMs !== info.ctimeMs
    )
      throw Error("A bundled dependency notice is not a bounded original package file");
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw Error("A bundled dependency notice changed during reading");
      offset += bytesRead;
    }
    const after = await handle.stat(),
      path = await lstat(file);
    if (
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      after.ctimeMs !== before.ctimeMs ||
      path.isSymbolicLink() ||
      path.dev !== before.dev ||
      path.ino !== before.ino
    )
      throw Error("A bundled dependency notice changed during reading");
    return bytes;
  } finally {
    await handle.close();
  }
}
/** Preserve vendor declarations verbatim. Metadata is not a newly written license interpretation. */
export async function collectNotices(root, build) {
  const canonical = await realpath(root),
    packages = new Map();
  const desktop = build.report.target === "desktop",
    dashboard = build.report.target === "dashboard" || desktop,
    ui = desktop ? build.report.uiProvenance : build.report.dashboardProvenance;
  const inputs = [...build.report.closedInputs],
    cssOriginals = new Set();
  if (dashboard) {
    if (
      !ui ||
      ui.version !== 1 ||
      !ui.sources ||
      !Array.isArray(ui.generatedPackages) ||
      sha(Buffer.from(JSON.stringify(ui))) !==
        (desktop ? build.report.uiProvenanceSha256 : build.report.dashboardProvenanceSha256)
    )
      throw Error("Dashboard UI provenance is unavailable or changed");
    for (const source of Object.values(ui.sources)) {
      if (source.path === undefined) continue;
      if (typeof source.path !== "string" || isAbsolute(source.path) || !inside(canonical, resolve(root, source.path)))
        throw Error("Dashboard source is outside the source tree");
      const bytes = await originalFile(canonical, resolve(root, source.path));
      if (sha(bytes) !== source.sha256) throw Error("Dashboard source changed after UI compilation");
      inputs.push(source.path);
      if (source.kind === "css-watch-input" && source.package?.name && !source.package.name.startsWith("@cwb/"))
        cssOriginals.add(resolve(root, source.path));
    }
    for (const owner of ui.generatedPackages) {
      if (typeof owner.path !== "string" || isAbsolute(owner.path) || !inside(canonical, resolve(root, owner.path)))
        throw Error("Dashboard generated source is outside the source tree");
      const metadata = join(root, owner.path, "package.json"),
        json = JSON.parse((await originalFile(canonical, metadata)).toString("utf8"));
      if (json.name !== owner.name || json.version !== owner.version)
        throw Error("Dashboard generated source package changed");
      inputs.push(relative(root, metadata));
    }
  }
  for (const input of new Set(inputs)) {
    if (input.startsWith("cwb-sea:") || input.startsWith("cwb-optional:")) continue;
    const source = resolve(root, input);
    if (!inside(root, source)) throw Error("Bundled dependency source is outside the source tree");
    let cursor = dirname(source);
    while (inside(root, cursor) && cursor !== root) {
      const metadata = join(cursor, "package.json");
      try {
        const bytes = await originalFile(canonical, metadata),
          json = JSON.parse(bytes.toString("utf8"));
        if (!json.name || !json.version) {
          cursor = dirname(cursor);
          continue;
        }
        if (!json.name.startsWith("@cwb/") && cursor.includes(`${join("node_modules", "")}`))
          packages.set(cursor, { json, bytes });
        break;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      cursor = dirname(cursor);
    }
  }
  // SQLite's .node asset is embedded separately; include its own package notice too.
  const sqliteInput = build.report.closedInputs.find(
    (input) => input.includes("better-sqlite3/") || input.includes("better-sqlite3@"),
  );
  if (!dashboard && !sqliteInput) throw Error("Bundled SQLite source metadata was not found");
  let nodeLicense;
  const chunks = [];
  if (desktop)
    chunks.push(
      Buffer.from(
        "CWB Desktop main/UI bundled dependencies — original notices\nNo license interpretation is supplied by this file.\n",
      ),
    );
  else {
    const license = build.report.reviewedBase.license;
    if (!license || license.file !== "licenses/node-v22.22.1-LICENSE")
      throw Error("Reviewed Node license provenance is unavailable");
    nodeLicense = await originalFile(
      await realpath(fileURLToPath(new URL("../..", import.meta.url))),
      fileURLToPath(new URL(license.file, import.meta.url)),
    );
    if (sha(nodeLicense) !== license.sha256)
      throw Error("Reviewed Node license content does not match its source hash");
    chunks.push(
      Buffer.from(
        (dashboard ? "CWB Dashboard" : "CWB Server") +
          " bundled dependencies — original notices\nNo license interpretation is supplied by this file.\n\n=== Node " +
          build.report.base.version +
          " (official archive LICENSE) ===\n",
      ),
      nodeLicense,
    );
  }
  const dependencies = [];
  let total = nodeLicense?.length ?? 0;
  for (const [directory, { json, bytes }] of [...packages].sort((a, b) =>
    a[1].json.name.localeCompare(b[1].json.name),
  )) {
    const notices = [{ file: "package.json", sha256: sha(bytes) }];
    total += bytes.length;
    if (total > 67_108_864) throw Error("Bundled dependency notices exceed the bounded package size");
    chunks.push(Buffer.from(`\n\n=== ${json.name}@${json.version}: package.json (original) ===\n`), bytes);
    const names = (await readdir(directory)).filter((name) =>
      /^(?:licen[cs]e|copying|notice|copyright)(?:[._-]|$)/i.test(name),
    );
    if (
      typeof json.license === "string" &&
      /readme/i.test(json.license) &&
      !names.some((name) => /^readme/i.test(name))
    ) {
      const readme = (await readdir(directory)).find((name) => /^readme(?:\.|$)/i.test(name));
      if (readme) names.push(readme);
    }
    for (const file of cssOriginals) if (inside(directory, file)) names.push(relative(directory, file));
    for (const name of [...new Set(names)].sort()) {
      const original = await originalFile(canonical, join(directory, name));
      total += original.length;
      if (total > 67_108_864) throw Error("Bundled dependency notices exceed the bounded package size");
      chunks.push(Buffer.from(`\n\n=== ${json.name}@${json.version}: ${name} (original) ===\n`), original);
      notices.push({ file: name, sha256: sha(original) });
    }
    dependencies.push({ name: json.name, version: json.version, license: json.license ?? null, notices });
  }
  return { bytes: Buffer.concat(chunks), dependencies, nodeLicenseSha256: nodeLicense ? sha(nodeLicense) : undefined };
}
