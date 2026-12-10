import { build, version as esbuildVersion } from "esbuild";
import { createHash } from "node:crypto";
import { createRequire, isBuiltin } from "node:module";
import { mkdtemp, readFile, writeFile, copyFile, chmod, lstat, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkedCopy, runBuild, buildEnvironment, buildTool, auditElf } from "./build-tools.mjs";
import { adHocSign, auditMachO } from "./macho.mjs";
import { dashboardBuildEnvironment } from "./dashboard-ui.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url));
const reviewedBases = JSON.parse(await readFile(new URL("./reviewed-bases.json", import.meta.url), "utf8"));
/** Builds only in an owned private workspace. Publication belongs to its caller. */
export async function buildSea({ target, node, profile = "prototype", workParent, platform = "linux-x64" } = {}) {
  const mac = platform === "darwin-arm64";
  const reviewed = reviewedBases[platform];
  if (
    !reviewed ||
    `${process.platform}-${process.arch}` !== platform ||
    !["server", "dashboard"].includes(target) ||
    !isAbsolute(node ?? "") ||
    !["prototype", "release"].includes(profile)
  )
    throw Error("Unsupported SEA build target/profile or non-absolute Node path");
  const work = await mkdtemp(join(workParent ?? (await realpath(tmpdir())), "cwb-sea-build-"));
  await chmod(work, 0o700);
  try {
    const checkedNode = join(work, "node-base");
    const baseFile = await checkedCopy(node, checkedNode, {
      expectedSha256: profile === "release" ? reviewed.binarySha256 : undefined,
    });
    const base = JSON.parse(
      runBuild(
        checkedNode,
        [
          "-p",
          "JSON.stringify({version:process.version,platform:process.platform,arch:process.arch,modules:process.versions.modules,sea:require('node:sea').isSea()})",
        ],
        { cwd: work },
      ),
    );
    if (
      `${base.platform}-${base.arch}` !== platform ||
      base.sea ||
      !/^v24\.\d+\.\d+$/.test(base.version) ||
      base.modules !== "137" ||
      (profile === "release" && (base.version !== reviewed.version || base.modules !== reviewed.modules))
    )
      throw Error("Node base identity or ABI does not match the chosen profile");
    const lockSha256 = createHash("sha256")
      .update(await readFile(join(root, "pnpm-lock.yaml")))
      .digest("hex");
    const require = createRequire(join(root, "package.json"));
    const sqlite = join(work, "better_sqlite3.node");
    let nativeAudit;
    if (profile === "release") {
      nativeAudit = {
        base: mac
          ? await auditMachO(checkedNode)
          : await auditElf(checkedNode, reviewed.baseline, await buildTool("readelf")),
      };
    }
    if (target === "server") {
      const sqliteSource = resolve(dirname(require.resolve("better-sqlite3")), "../build/Release/better_sqlite3.node");
      await checkedCopy(sqliteSource, sqlite, { mode: 0o600, maximum: 100_000_000 });
      if (profile === "release") {
        nativeAudit = {
          ...nativeAudit,
          sqlite: mac
            ? await auditMachO(sqlite)
            : await auditElf(sqlite, reviewed.baseline, await buildTool("readelf")),
        };
      }
      const probe = JSON.parse(
        runBuild(
          checkedNode,
          [
            "-e",
            `const Database=require(process.argv[1]);const db=new Database(':memory:',{nativeBinding:process.argv[2]});const row=db.prepare('select 1 as value, sqlite_version() as version').get();db.close();process.stdout.write(JSON.stringify({modules:process.versions.modules,arch:process.arch,...row}));`,
            require.resolve("better-sqlite3"),
            sqlite,
          ],
          { cwd: work },
        ),
      );
      if (probe.value !== 1 || probe.arch !== base.arch || probe.modules !== base.modules)
        throw Error("SQLite does not load under the chosen Node ABI");
      nativeAudit = { ...nativeAudit, sqliteProbe: probe };
    }
    const nativeBytes = target === "server" ? await readFile(sqlite) : undefined;
    const manifest = nativeBytes
      ? {
          "better_sqlite3.node": {
            key: "sqlite-native",
            size: nativeBytes.length,
            sha256: createHash("sha256").update(nativeBytes).digest("hex"),
          },
        }
      : {};
    let dashboardIndex, dashboardIndexSha256, dashboardProvenance, dashboardProvenanceSha256;
    const dashboardAssets = {};
    if (target === "dashboard") {
      let dashboardDirectory = join(root, "apps/web/dist");
      if (profile === "release") {
        runBuild(checkedNode, [join(root, "scripts/sea/dashboard-ui.mjs"), work], {
          cwd: work,
          env: dashboardBuildEnvironment(),
        });
        dashboardDirectory = join(work, "dashboard-ui");
        const bytes = await readFile(join(work, "dashboard-provenance.json"));
        if (bytes.length > 4_194_304) throw Error("Dashboard provenance exceeds budget");
        dashboardProvenance = JSON.parse(bytes);
        dashboardProvenanceSha256 = createHash("sha256").update(bytes).digest("hex");
      }
      const helper = join(work, "dashboard-assets.cjs");
      const source = join(root, "apps/dashboard/src/assets.ts");
      await build({
        stdin: {
          contents: `import {readDashboardBundle,dashboardBundleIndex} from ${JSON.stringify(source)};import {writeFileSync} from 'node:fs';import {join} from 'node:path';const bundle=readDashboardBundle(process.argv[2]);const index=dashboardBundleIndex(bundle);const bytes=Buffer.from(JSON.stringify(index));if(bytes.length>1000000)throw Error('Dashboard index budget exceeded');writeFileSync(join(process.argv[3],'dashboard-index.json'),bytes,{mode:0o600,flag:'wx'});for(const file of index.files)writeFileSync(join(process.argv[3],file.key),bundle.files.get(file.path),{mode:0o600,flag:'wx'});`,
          resolveDir: root,
          loader: "ts",
        },
        outfile: helper,
        bundle: true,
        platform: "node",
        format: "cjs",
        target: "node24",
        logLevel: "silent",
        define: { "import.meta.url": JSON.stringify(import.meta.url) },
      });
      runBuild(checkedNode, [helper, dashboardDirectory, work], { cwd: work });
      const indexPath = join(work, "dashboard-index.json");
      const indexBytes = await readFile(indexPath);
      if (indexBytes.length > 1_000_000) throw Error("Dashboard index budget exceeded");
      dashboardIndex = JSON.parse(indexBytes);
      dashboardIndexSha256 = createHash("sha256").update(indexBytes).digest("hex");
      if (dashboardProvenance) {
        const records = dashboardProvenance.assets;
        if (
          dashboardProvenance.version !== 1 ||
          !Array.isArray(records) ||
          records.length !== dashboardIndex.files.length ||
          new Set(records.map((file) => file.path)).size !== records.length ||
          dashboardIndex.files.some(
            (file) =>
              !records.some(
                (record) => record.path === file.path && record.size === file.size && record.sha256 === file.sha256,
              ),
          )
        )
          throw Error("Dashboard provenance does not match the validated asset graph");
      }
      dashboardAssets["cwb-dashboard-index"] = indexPath;
      for (const file of dashboardIndex.files) dashboardAssets[file.key] = join(work, file.key);
    }
    const loader = join(root, "scripts/sea/native-assets.cjs");
    const nativeEntry = `const {createNativeAssetLoader}=require(${JSON.stringify(loader)}); const loader=createNativeAssetLoader({manifest:${JSON.stringify(manifest)},buildId:__CWB_SEA_BUILD_ID__,readAsset:key=>Buffer.from(require('node:sea').getAsset(key))}); module.exports=name=>loader.loadNative(name);`;
    const plugins = [
      {
        name: "closed-sea-dependencies",
        setup(context) {
          context.onResolve({ filter: /^bindings$/ }, () => ({ path: "sqlite-bindings", namespace: "cwb-sea" }));
          context.onLoad({ filter: /.*/, namespace: "cwb-sea" }, () => ({
            contents: nativeEntry,
            loader: "js",
            resolveDir: root,
          }));
          // These optional accelerators use ssh2/ws's own tested JS/WASM fallback, not host modules.
          context.onResolve({ filter: /^(?:cpu-features|bufferutil|utf-8-validate)$/ }, (args) => ({
            path: args.path,
            namespace: "cwb-optional",
          }));
          context.onResolve({ filter: /\.node$/ }, (args) => {
            if (args.path.includes("sshcrypto.node")) return { path: "sshcrypto", namespace: "cwb-optional" };
            throw Error("Unmapped native dependency: " + args.path);
          });
          context.onLoad({ filter: /.*/, namespace: "cwb-optional" }, () => ({
            contents:
              "throw Object.assign(new Error('Optional native accelerator is excluded from the SEA prototype'),{code:'MODULE_NOT_FOUND'});",
            loader: "js",
          }));
        },
      },
    ];
    const options = {
      entryPoints: [join(root, `apps/${target}/src/${target === "server" ? "runtime/" : ""}cli.ts`)],
      bundle: true,
      write: false,
      platform: "node",
      format: "cjs",
      target: "node24",
      absWorkingDir: root,
      logLevel: "silent",
      metafile: true,
      plugins,
      define: {
        "import.meta.url": "__cwbSeaModuleUrl",
        ...(target === "dashboard" ? { __CWB_DASHBOARD_UI_INDEX_SHA256__: JSON.stringify(dashboardIndexSha256) } : {}),
      },
      banner: {
        js: "if (!require('node:sea').isSea()) throw new Error('This generated entry requires a SEA executable'); const __cwbSeaModuleUrl = require('node:url').pathToFileURL(process.execPath).href;",
      },
    };
    const preliminary = await build({
      ...options,
      define: { ...options.define, __CWB_SEA_BUILD_ID__: JSON.stringify("0".repeat(64)) },
    });
    const identity =
      target === "dashboard"
        ? { ...manifest, dashboardIndexSha256, ...(dashboardProvenanceSha256 ? { dashboardProvenanceSha256 } : {}) }
        : manifest;
    const buildId = createHash("sha256")
      .update(preliminary.outputFiles[0].contents)
      .update(JSON.stringify(identity))
      .update(base.version)
      .update(baseFile.sha256)
      .update(lockSha256)
      .digest("hex");
    const result = await build({
      ...options,
      define: { ...options.define, __CWB_SEA_BUILD_ID__: JSON.stringify(buildId) },
    });
    for (const emitted of Object.values(result.metafile.outputs))
      for (const dependency of emitted.imports)
        if (dependency.external && !isBuiltin(dependency.path))
          throw Error("Unclosed SEA resource: " + dependency.path);
    if (
      target === "dashboard" &&
      Object.keys(result.metafile.inputs).some((name) =>
        /better-sqlite3|claude-agent-sdk|apps\/server\/|apps\/desktop\//.test(name),
      )
    )
      throw Error("Dashboard SEA includes an execution or native host dependency");
    const main = join(work, "main.cjs"),
      blob = join(work, "sea.blob"),
      config = join(work, "sea.json"),
      binary = join(work, "binary");
    await writeFile(main, result.outputFiles[0].contents, { mode: 0o600 });
    await writeFile(
      config,
      JSON.stringify(
        {
          main: "main.cjs",
          output: "sea.blob",
          disableExperimentalSEAWarning: true,
          useSnapshot: false,
          useCodeCache: false,
          assets: target === "server" ? { "sqlite-native": sqlite } : dashboardAssets,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    runBuild(checkedNode, ["--experimental-sea-config=" + config], { cwd: work });
    await copyFile(checkedNode, binary);
    await chmod(binary, 0o700);
    const postject = join(dirname(require.resolve("postject/package.json")), "dist/cli.js");
    if (mac) runBuild(await buildTool("codesign"), ["--remove-signature", binary]);
    const injection = runBuild(checkedNode, [
      postject,
      binary,
      "NODE_SEA_BLOB",
      blob,
      "--sentinel-fuse",
      "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
      ...(mac ? ["--macho-segment-name", "NODE_SEA"] : []),
    ]);
    if (mac) await adHocSign(binary);
    // Managed IPC paths have a strict byte budget independent of the distribution/install path.
    const smokeDirectory = await mkdtemp(join(await realpath(tmpdir()), "cwb-smoke-"));
    let smokeOutput;
    try {
      await chmod(smokeDirectory, 0o700);
      const smokeArgs =
        target === "server" ? ["service", "status", "--data-dir", join(smokeDirectory, "data")] : ["--help"];
      smokeOutput = runBuild(binary, smokeArgs, {
        cwd: smokeDirectory,
        timeout: 10000,
        env: { ...buildEnvironment(), PATH: smokeDirectory, HOME: smokeDirectory, TMPDIR: smokeDirectory },
      });
    } finally {
      await rm(smokeDirectory, { recursive: true, force: true });
    }
    if (target === "server") {
      const reply = JSON.parse(smokeOutput.trim());
      if (reply.ok !== true || reply.operation !== "status" || reply.status?.phase !== "stopped")
        throw Error("Unexpected Server SEA smoke receipt");
    } else if (!smokeOutput.includes("CWB Dashboard CLI")) throw Error("Unexpected Dashboard SEA help receipt");
    const report = {
      target,
      prototype: profile !== "release",
      profile,
      verifiedPlatforms: [],
      base,
      baseSha256: baseFile.sha256,
      reviewedBase: profile === "release" ? structuredClone(reviewed) : undefined,
      nativeAudit,
      lockSha256,
      bundleSha256: createHash("sha256").update(result.outputFiles[0].contents).digest("hex"),
      toolVersions: { esbuild: esbuildVersion, postject: require("postject/package.json").version },
      buildId,
      binary,
      work,
      bytes: (await lstat(binary)).size,
      closedInputs: Object.keys(result.metafile.inputs).sort(),
      bundledInputs: Object.keys(result.metafile.inputs).length,
      sdkIncluded: Object.keys(result.metafile.inputs).some((name) => name.includes("claude-agent-sdk")),
      nativeAssets: manifest,
      isolatedEntrySmoke: "passed; no Node on PATH, no source modules",
      optionalNativeAccelerators: "excluded; JS/WASM fallback requires runtime verification",
      injectionLog: injection.trim(),
      dashboardCapability:
        target === "dashboard"
          ? "Embedded WebUI; automatic help smoke only, runtime validation is separate"
          : undefined,
      ...(target === "dashboard"
        ? {
            dashboardAssets: dashboardIndex,
            dashboardIndexSha256,
            ...(dashboardProvenance ? { dashboardProvenance, dashboardProvenanceSha256 } : {}),
          }
        : {}),
    };
    await writeFile(join(work, "report.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
    return { binary, report, work };
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}
