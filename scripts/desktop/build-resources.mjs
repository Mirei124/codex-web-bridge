import { brandName } from "./brand.mjs";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, chmod, readFile, writeFile, rm, realpath, copyFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isBuiltin } from "node:module";
import { checkedCopy, runBuild, auditElf, buildTool } from "../sea/build-tools.mjs";
import { auditMachO } from "../sea/macho.mjs";
import { dashboardBuildEnvironment } from "../sea/dashboard-ui.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url)),
  hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const reviewedAssets = JSON.parse(await readFile(new URL("./reviewed-assets.json", import.meta.url), "utf8"));
/** Private resources/app technical build. Electron/AppImage assembly belongs to a later checkpoint. */
export async function buildDesktopResources({
  server,
  browser,
  workParent,
  target = "linux-x64",
  sameBuildServer,
} = {}) {
  const pinned = reviewedAssets[target];
  const reviewed = pinned && sameBuildServer ? { ...pinned, server: sameBuildServer } : pinned;
  const mac = target === "darwin-arm64";
  if (
    !reviewed ||
    `${process.platform}-${process.arch}` !== target ||
    !isAbsolute(server ?? "") ||
    !isAbsolute(browser ?? "")
  )
    throw Error("Desktop resources require explicit reviewed executable inputs for the native host");
  const work = await mkdtemp(join(workParent ?? (await realpath(tmpdir())), "cwb-desktop-build-"));
  await chmod(work, 0o700);
  try {
    const app = join(work, "app");
    await mkdir(join(app, "apps/desktop/dist"), { recursive: true, mode: 0o755 });
    await mkdir(join(app, "bin"), { mode: 0o755 });
    const serverFile = await checkedCopy(server, join(app, "bin/cwb-server"), {
      expectedSha256: reviewed.server.sha256,
      mode: 0o755,
    });
    const browserFile = await checkedCopy(browser, join(app, "bin/agent-browser"), {
      expectedSha256: reviewed.browser.sha256,
      mode: 0o755,
      maximum: 100_000_000,
    });
    const audit = {};
    const readelf = mac ? undefined : await buildTool("readelf");
    const baseline = { glibc: "2.35", glibcxx: "3.4.30", cxxabi: "1.3.13" };
    for (const [name, executable] of Object.entries({ server: "cwb-server", browser: "agent-browser" })) {
      const file = join(app, "bin", executable);
      audit[name] = mac ? await auditMachO(file) : await auditElf(file, baseline, readelf);
    }
    if (runBuild(join(app, "bin/agent-browser"), ["--version"], { timeout: 5000 }).trim() !== "agent-browser 0.38.2")
      throw Error("Reviewed browser helper returned an unexpected version");
    runBuild(process.execPath, [join(root, "scripts/sea/dashboard-ui.mjs"), work, "desktop"], {
      cwd: work,
      env: dashboardBuildEnvironment(),
    });
    const provenance = JSON.parse(await readFile(join(work, "desktop-provenance.json"), "utf8"));
    const ui = join(work, "desktop-ui");
    // Reuse the reviewed finite Vite graph validator in a build-only adapter. Runtime Dashboard stays unchanged.
    const helper = join(work, "validate-ui.cjs");
    await build({
      stdin: {
        contents: `import{desktopValidationManifest}from ${JSON.stringify(join(root, "scripts/desktop/ui-validation-manifest.mjs"))};import{dashboardBundleIndex}from ${JSON.stringify(join(root, "apps/dashboard/src/assets.ts"))};import{readFileSync,writeFileSync}from'node:fs';import{join}from'node:path';const base=process.argv[2], manifest=JSON.parse(readFileSync(join(base,'.vite/manifest.json'),'utf8')),p=JSON.parse(readFileSync(process.argv[3],'utf8'));const files=new Map(p.assets.map(a=>[a.path==='desktop.html'?'dashboard.html':a.path,readFileSync(join(base,a.path))]));const input=desktopValidationManifest(manifest);const index=dashboardBundleIndex({manifest:input,files});for(const file of index.files){if(file.path==='dashboard.html')file.path='desktop.html';if(!p.assets.some(a=>a.path===file.path&&a.size===file.size&&a.sha256===file.sha256))throw Error('Desktop UI provenance mismatch');}if(index.files.length!==p.assets.length)throw Error('Desktop UI provenance is incomplete');writeFileSync(process.argv[4],JSON.stringify(index.files),{flag:'wx',mode:0o600});`,
        resolveDir: root,
        loader: "ts",
      },
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node24",
      outfile: helper,
      logLevel: "silent",
      define: { "import.meta.url": JSON.stringify(import.meta.url) },
    });
    const uiIndex = join(work, "ui-files.json");
    runBuild(process.execPath, [helper, ui, join(work, "desktop-provenance.json"), uiIndex], {
      cwd: work,
      env: dashboardBuildEnvironment(),
    });
    const uiFiles = JSON.parse(await readFile(uiIndex, "utf8"));
    await mkdir(join(app, "ui/assets"), { recursive: true, mode: 0o755 });
    for (const file of uiFiles) {
      await copyFile(join(ui, file.path), join(app, "ui", file.path));
      await chmod(join(app, "ui", file.path), 0o644);
    }
    const preload = await build({
      entryPoints: [join(root, "apps/desktop/src/preload.ts")],
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node24",
      external: ["electron"],
      write: false,
      metafile: true,
      absWorkingDir: root,
      logLevel: "silent",
    });
    for (const output of Object.values(preload.metafile.outputs))
      for (const dependency of output.imports)
        if (dependency.external && dependency.path !== "electron")
          throw Error("Unexpected preload external dependency");
    await writeFile(join(app, "apps/desktop/dist/preload.cjs"), preload.outputFiles[0].contents, {
      flag: "wx",
      mode: 0o644,
    });
    const files = [
      {
        role: "preload",
        path: "apps/desktop/dist/preload.cjs",
        size: preload.outputFiles[0].contents.length,
        sha256: hash(preload.outputFiles[0].contents),
      },
      { role: "server", path: "bin/cwb-server", size: serverFile.size, sha256: serverFile.sha256 },
      { role: "browser", path: "bin/agent-browser", size: browserFile.size, sha256: browserFile.sha256 },
      ...uiFiles.map((file) => ({ role: "ui", path: "ui/" + file.path, size: file.size, sha256: file.sha256 })),
    ];
    const indexBytes = Buffer.from(JSON.stringify({ version: 1, files }));
    await writeFile(join(app, "cwb-assets.json"), indexBytes, { flag: "wx", mode: 0o644 });
    const main = await build({
      entryPoints: [join(root, "apps/desktop/src/main.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node24",
      external: ["electron"],
      write: false,
      metafile: true,
      absWorkingDir: root,
      logLevel: "silent",
      define: {
        __CWB_DESKTOP_DISTRIBUTION__: "true",
        __CWB_DESKTOP_ASSET_INDEX_SHA256__: JSON.stringify(hash(indexBytes)),
      },
      banner: {
        js: "import {createRequire as __cwbCreateRequire} from 'node:module';const require=__cwbCreateRequire(import.meta.url);",
      },
      plugins: [
        {
          name: "desktop-optional-native",
          setup(context) {
            context.onResolve({ filter: /^(bufferutil|utf-8-validate)$/ }, (args) => ({
              path: args.path,
              namespace: "cwb-optional",
            }));
            context.onLoad({ filter: /.*/, namespace: "cwb-optional" }, () => ({
              contents:
                "throw Object.assign(new Error('Optional native accelerator excluded'),{code:'MODULE_NOT_FOUND'});",
              loader: "js",
            }));
            context.onResolve({ filter: /\.node$/ }, () => {
              throw Error("Native modules must stay in the standalone Server");
            });
          },
        },
      ],
    });
    for (const output of Object.values(main.metafile.outputs))
      for (const dependency of output.imports)
        if (dependency.external && dependency.path !== "electron" && !isBuiltin(dependency.path))
          throw Error("Unclosed Desktop main dependency");
    if (Object.keys(main.metafile.inputs).some((input) => /better-sqlite3|claude-agent-sdk|apps\/server\//.test(input)))
      throw Error("Desktop main unexpectedly includes server execution dependencies");
    await writeFile(join(app, "apps/desktop/dist/main.js"), main.outputFiles[0].contents, { flag: "wx", mode: 0o644 });
    await writeFile(
      join(app, "package.json"),
      JSON.stringify({
        name: "cwb-workbench",
        productName: brandName,
        version: "0.1.0",
        type: "module",
        main: "apps/desktop/dist/main.js",
      }) + "\n",
      { flag: "wx", mode: 0o644 },
    );
    // SquashFS may assign root ownership. Explicit readable modes must not depend on umask.
    const normalizeModes = async (directory) => {
      await chmod(directory, 0o755);
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) await normalizeModes(path);
        else if (entry.isFile()) await chmod(path, directory === join(app, "bin") ? 0o755 : 0o644);
        else throw Error("Unexpected linked or special Desktop resource");
      }
    };
    await normalizeModes(app);
    const report = {
      target,
      technicalResourcesOnly: true,
      appImageCreated: false,
      reviewedAssets: reviewed,
      audit,
      assetIndexSha256: hash(indexBytes),
      files,
      mainSha256: hash(main.outputFiles[0].contents),
      preloadSha256: hash(preload.outputFiles[0].contents),
      closedInputs: Object.keys(main.metafile.inputs).sort(),
      preloadInputs: Object.keys(preload.metafile.inputs).sort(),
      uiProvenance: provenance,
      uiProvenanceSha256: hash(JSON.stringify(provenance)),
      lockSha256: hash(await readFile(join(root, "pnpm-lock.yaml"))),
    };
    await writeFile(join(work, "report.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
    return { work, app, report };
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== "--server" || args[2] !== "--browser")
    throw Error(
      "Technical resources: node scripts/desktop/build-resources.mjs --server ABS_REVIEWED_SERVER --browser ABS_REVIEWED_BROWSER",
    );
  const result = await buildDesktopResources({ server: args[1], browser: args[3] });
  console.info(
    JSON.stringify(
      { work: result.work, app: result.app, report: join(result.work, "report.json"), appImageCreated: false },
      null,
      2,
    ),
  );
}
