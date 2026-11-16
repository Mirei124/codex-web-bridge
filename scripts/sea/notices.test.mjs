import { test } from "node:test";
import filesystem from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { collectNotices } from "./notices.mjs";
const reviewed = JSON.parse(await readFile(new URL("./reviewed-bases.json", import.meta.url), "utf8"))["linux-x64"];
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "cwb-notices-"));
  try {
    for (const [name, license] of [
      ["better-sqlite3", "MIT"],
      ["vendor-sdk", "SEE LICENSE IN README.md"],
    ]) {
      const dir = join(root, "node_modules", name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", license }));
      await writeFile(join(dir, "LICENSE.md"), `${name} ORIGINAL COPYRIGHT\n`);
      await writeFile(join(dir, "README.md"), `${name} original readme\n`);
    }
    const build = {
      work: root,
      report: {
        closedInputs: [
          "node_modules/better-sqlite3/index.js",
          "node_modules/vendor-sdk/nested/file.js",
          "cwb-optional:cpu-features",
        ],
        base: { version: reviewed.version },
        reviewedBase: reviewed,
      },
    };
    await mkdir(join(root, "node_modules/vendor-sdk/nested"));
    await writeFile(join(root, "node_modules/vendor-sdk/nested/package.json"), '{"type":"module"}');
    await run(root, build);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
test("preserves original Node and bundled vendor notices and leaves custom license declarations unchanged", () =>
  fixture(async (root, build) => {
    const result = await collectNotices(root, build),
      sdk = result.dependencies.find((d) => d.name === "vendor-sdk");
    assert.equal(sdk.license, "SEE LICENSE IN README.md");
    assert.ok(sdk.notices.some((n) => n.file === "README.md"));
    assert.equal(result.dependencies.length, 2);
    assert.ok(result.bytes.includes(await readFile(new URL(reviewed.license.file, import.meta.url))));
    assert.ok(result.bytes.includes(Buffer.from("vendor-sdk ORIGINAL COPYRIGHT\n")));
    assert.equal(result.nodeLicenseSha256, reviewed.license.sha256);
  }));
test("rejects linked notice sources instead of copying arbitrary user data", () =>
  fixture(async (root, build) => {
    const target = join(root, "node_modules/vendor-sdk/LICENSE.md");
    await rm(target);
    await symlink(join(root, "private-user-data"), target);
    await writeFile(join(root, "private-user-data"), "PRIVATE_CANARY");
    await assert.rejects(collectNotices(root, build), /original package file/);
  }));

test("rejects a notice growing between lstat and open before copying any oversized content", () =>
  fixture(async (root, build) => {
    const path = join(root, "node_modules/vendor-sdk/LICENSE.md"),
      original = filesystem.promises.open;
    let changed = false;
    filesystem.promises.open = async function (file, ...args) {
      if (file === path && !changed) {
        changed = true;
        await filesystem.promises.appendFile(path, "x".repeat(4_194_305));
      }
      return original.call(this, file, ...args);
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(collectNotices(root, build), /bounded original package file/);
    } finally {
      filesystem.promises.open = original;
      syncBuiltinESMExports();
    }
  }));

async function dashboardFixture(root, build) {
  const { createHash } = await import("node:crypto"),
    hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  for (const name of ["ui-vendor", "vite", "tailwindcss"]) {
    const directory = join(root, "node_modules", name);
    await mkdir(directory);
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({ name, version: "1.2.3", license: name === "ui-vendor" ? "SEE LICENSE IN README.md" : "MIT" }),
    );
    await writeFile(join(directory, "LICENSE"), `${name} original declaration / commonjs bundled vendor notice\n`);
    await writeFile(join(directory, "README.md"), `${name} original README\n`);
  }
  const js = Buffer.from("export const UI = 1;\n"),
    css = Buffer.from("/* 原始 Tailwind 声明 */\n@theme { --color: red; }\n");
  await writeFile(join(root, "node_modules/ui-vendor/index.js"), js);
  await writeFile(join(root, "node_modules/tailwindcss/theme.css"), css);
  const ui = {
    version: 1,
    sources: {
      ui: { kind: "module", path: "node_modules/ui-vendor/index.js", sha256: hash(js) },
      css: {
        kind: "css-watch-input",
        path: "node_modules/tailwindcss/theme.css",
        sha256: hash(css),
        package: { name: "tailwindcss" },
      },
    },
    generatedPackages: [{ path: "node_modules/vite", name: "vite", version: "1.2.3" }],
  };
  build.report = {
    ...build.report,
    target: "dashboard",
    closedInputs: [],
    dashboardProvenance: ui,
    dashboardProvenanceSha256: hash(JSON.stringify(ui)),
  };
  return { ui, hash, css };
}
test("Dashboard combines emitted UI/CSS and generated helper original notices without requiring SQLite", () =>
  fixture(async (root, build) => {
    const { css } = await dashboardFixture(root, build),
      result = await collectNotices(root, build);
    assert.deepEqual(
      result.dependencies.map((dep) => dep.name),
      ["tailwindcss", "ui-vendor", "vite"],
    );
    assert.ok(result.bytes.includes(css));
    assert.ok(result.bytes.includes(Buffer.from("vite original declaration / commonjs bundled vendor notice")));
    assert.ok(
      result.dependencies
        .find((dep) => dep.name === "tailwindcss")
        .notices.some((notice) => notice.file === "theme.css"),
    );
    assert.equal(result.dependencies.find((dep) => dep.name === "ui-vendor").license, "SEE LICENSE IN README.md");
    assert.ok(
      result.dependencies.find((dep) => dep.name === "ui-vendor").notices.some((notice) => notice.file === "README.md"),
    );
  }));
test("Dashboard rejects missing provenance, stale raw UI sources and changed generated helper ownership", () =>
  fixture(async (root, build) => {
    const { ui, hash } = await dashboardFixture(root, build);
    build.report.dashboardProvenanceSha256 = "0".repeat(64);
    await assert.rejects(collectNotices(root, build), /provenance/);
    build.report.dashboardProvenanceSha256 = hash(JSON.stringify(ui));
    await writeFile(join(root, "node_modules/ui-vendor/index.js"), "changed source");
    await assert.rejects(collectNotices(root, build), /changed after/);
    ui.sources.ui.sha256 = hash("changed source");
    ui.generatedPackages[0].version = "wrong";
    build.report.dashboardProvenanceSha256 = hash(JSON.stringify(ui));
    await assert.rejects(collectNotices(root, build), /package changed/);
  }));
test("Desktop main/UI collects actual declarations without inventing a standalone Node runtime", () =>
  fixture(async (root, build) => {
    const { ui, hash } = await dashboardFixture(root, build);
    build.report = {
      target: "desktop",
      closedInputs: [],
      uiProvenance: ui,
      uiProvenanceSha256: hash(JSON.stringify(ui)),
    };
    const result = await collectNotices(root, build);
    assert.ok(result.bytes.toString().startsWith("CWB Desktop main/UI"));
    assert.equal(result.nodeLicenseSha256, undefined);
    assert.ok(!result.bytes.includes(Buffer.from("=== Node ")));
    assert.deepEqual(
      result.dependencies.map((dep) => dep.name),
      ["tailwindcss", "ui-vendor", "vite"],
    );
  }));
