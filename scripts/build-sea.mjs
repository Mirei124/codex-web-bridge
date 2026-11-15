import { build } from "esbuild";
import { createHash } from "node:crypto";
import { createRequire, isBuiltin } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, copyFile, chmod, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const help =
  "Usage: node scripts/build-sea.mjs --target server|dashboard --node ABSOLUTE_NODE --output ABSOLUTE_FILE\nLinux x64 technical prototype only; no installer or macOS artifact is produced.";
if (args.length === 1 && args[0] === "--help") {
  console.info(help);
  process.exit(0);
}
const values = new Map();
for (let i = 0; i < args.length; i += 2) {
  if (!["--target", "--node", "--output"].includes(args[i]) || !args[i + 1] || values.has(args[i])) throw Error(help);
  values.set(args[i], args[i + 1]);
}
const target = values.get("--target"),
  node = values.get("--node"),
  output = values.get("--output");
if (
  !["server", "dashboard"].includes(target) ||
  !node ||
  !output ||
  !isAbsolute(node) ||
  !isAbsolute(output) ||
  values.size !== 3
)
  throw Error(help);
if (process.platform !== "linux" || process.arch !== "x64")
  throw Error("This prototype builder supports only linux-x64");
function run(program, argv) {
  const r = spawnSync(program, argv, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  if (r.error || r.status !== 0) throw Error(`${program} failed: ${r.error?.message ?? r.stderr}`);
  return r.stdout;
}
const base = JSON.parse(
  run(node, [
    "-p",
    "JSON.stringify({version:process.version,platform:process.platform,arch:process.arch,modules:process.versions.modules,sea:require('node:sea').isSea()})",
  ]),
);
if (
  base.platform !== "linux" ||
  base.arch !== "x64" ||
  !/^v22\.(\d+)\./.test(base.version) ||
  Number(base.version.split(".")[1]) < 13 ||
  base.sea
)
  throw Error("Provide an unmodified linux-x64 Node 22 base executable");
try {
  await lstat(output);
  throw Error("Output already exists; choose a new prototype path");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const parent = await lstat(dirname(output));
if (!parent.isDirectory() || parent.isSymbolicLink()) throw Error("Output parent must be a real directory");
const work = await mkdtemp(join(tmpdir(), "cwb-sea-build-"));
await chmod(work, 0o700);
const require = createRequire(join(root, "package.json"));
const sqlite = resolve(dirname(require.resolve("better-sqlite3")), "../build/Release/better_sqlite3.node");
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
  target: "node22",
  logLevel: "silent",
  metafile: true,
  plugins,
  define: { "import.meta.url": "__cwbSeaModuleUrl" },
  banner: {
    js: "if (!require('node:sea').isSea()) throw new Error('This generated entry requires a SEA executable'); const __cwbSeaModuleUrl = require('node:url').pathToFileURL(process.execPath).href;",
  },
};
const preliminary = await build({
  ...options,
  define: { ...options.define, __CWB_SEA_BUILD_ID__: JSON.stringify("0".repeat(64)) },
});
const buildId = createHash("sha256")
  .update(preliminary.outputFiles[0].contents)
  .update(JSON.stringify(manifest))
  .update(base.version)
  .digest("hex");
const result = await build({
  ...options,
  define: { ...options.define, __CWB_SEA_BUILD_ID__: JSON.stringify(buildId) },
});
for (const emitted of Object.values(result.metafile.outputs))
  for (const dependency of emitted.imports)
    if (dependency.external && !isBuiltin(dependency.path)) throw Error("Unclosed SEA resource: " + dependency.path);
const main = join(work, "main.cjs"),
  blob = join(work, "sea.blob"),
  config = join(work, "sea.json"),
  binary = join(work, "binary");
await writeFile(main, result.outputFiles[0].contents, { mode: 0o600 });
await writeFile(
  config,
  JSON.stringify(
    {
      main,
      output: blob,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
      assets: target === "server" ? { "sqlite-native": sqlite } : {},
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
run(node, ["--experimental-sea-config=" + config]);
await copyFile(node, binary);
await chmod(binary, 0o700);
const postject = join(dirname(require.resolve("postject/package.json")), "dist/cli.js");
const injection = run(process.execPath, [
  postject,
  binary,
  "NODE_SEA_BLOB",
  blob,
  "--sentinel-fuse",
  "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
]);
const smokeArgs = target === "server" ? ["service", "status", "--data-dir", join(work, "smoke-data")] : ["--help"];
const smoke = spawnSync(binary, smokeArgs, {
  encoding: "utf8",
  cwd: work,
  timeout: 10000,
  env: { ...process.env, PATH: work, HOME: work, TMPDIR: work, NODE_PATH: undefined, NODE_OPTIONS: undefined },
});
if (smoke.error || smoke.status !== 0)
  throw Error(`Injected SEA entry failed isolated startup: ${smoke.error?.message ?? smoke.stderr}`);
if (target === "server") {
  const reply = JSON.parse(smoke.stdout.trim());
  if (reply.ok !== true || reply.operation !== "status" || reply.status?.phase !== "stopped")
    throw Error("Unexpected Server SEA smoke receipt");
} else if (!smoke.stdout.includes("CWB Dashboard CLI")) throw Error("Unexpected Dashboard SEA help receipt");
await copyFile(binary, output, require("node:fs").constants.COPYFILE_EXCL);
await chmod(output, 0o700);
const report = {
  target,
  prototype: true,
  verifiedPlatforms: [],
  base,
  buildId,
  binary: output,
  work,
  bytes: (await lstat(output)).size,
  bundledInputs: Object.keys(result.metafile.inputs).length,
  sdkIncluded: Object.keys(result.metafile.inputs).some((name) => name.includes("claude-agent-sdk")),
  nativeAssets: manifest,
  isolatedEntrySmoke: "passed; no Node on PATH, no source modules",
  optionalNativeAccelerators: "excluded; JS/WASM fallback requires runtime verification",
  injectionLog: injection.trim(),
  dashboardCapability:
    target === "dashboard" ? "CLI help smoke only; WebUI assets are not embedded or verified" : undefined,
};
await writeFile(join(work, "report.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
console.info(JSON.stringify(report, null, 2));
