import { constants } from "node:fs";
import { open, lstat, realpath, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildEnvironment } from "./build-tools.mjs";
const repository = fileURLToPath(new URL("../..", import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const inside = (root, file) => {
  const value = relative(root, file);
  return value !== ".." && !value.startsWith("../") && !isAbsolute(value);
};
export function dashboardBuildEnvironment(input = process.env) {
  const env = buildEnvironment(input);
  for (const key of Object.keys(env)) if (key.startsWith("VITE_")) delete env[key];
  return { ...env, NODE_ENV: "production" };
}
/** Only an existing private build workspace is accepted; never empty a caller's directory. */
export async function dashboardOutputDirectory(work, target = "dashboard") {
  if (!["dashboard", "desktop"].includes(target)) throw Error("Unsupported workbench UI target");
  if (!isAbsolute(work)) throw Error("Dashboard build workspace must be absolute and private");
  const info = await lstat(work);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    info.mode & 0o077 ||
    (process.getuid && info.uid !== process.getuid()) ||
    (await realpath(work)) !== work
  )
    throw Error("Dashboard build workspace must be absolute and private");
  const output = join(work, `${target}-ui`);
  try {
    await lstat(output);
    throw Error("Dashboard build output already exists");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return output;
}
async function sourceBytes(file, maximum = 16_777_216) {
  const before = await lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maximum)
    throw Error("Invalid Dashboard provenance input");
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const start = await fd.stat();
    if (
      !start.isFile() ||
      start.size > maximum ||
      start.dev !== before.dev ||
      start.ino !== before.ino ||
      start.size !== before.size ||
      start.mtimeMs !== before.mtimeMs ||
      start.ctimeMs !== before.ctimeMs
    )
      throw Error("Dashboard provenance input changed");
    const bytes = Buffer.alloc(start.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await fd.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await fd.stat(),
      path = await lstat(file);
    if (
      offset !== start.size ||
      after.size !== start.size ||
      after.mtimeMs !== start.mtimeMs ||
      after.ctimeMs !== start.ctimeMs ||
      path.isSymbolicLink() ||
      path.dev !== start.dev ||
      path.ino !== start.ino
    )
      throw Error("Dashboard provenance input changed");
    return bytes.subarray(0, offset);
  } finally {
    await fd.close();
  }
}
export function relativeModuleId(root, id) {
  const generated = id.startsWith("\0"),
    raw = generated ? id.slice(1) : id;
  const separator = raw.indexOf("?"),
    path = separator === -1 ? raw : raw.slice(0, separator),
    suffix = separator === -1 ? "" : raw.slice(separator);
  if (suffix && !/^\?[A-Za-z0-9&=_.-]{1,300}$/.test(suffix)) throw Error("Unknown Dashboard module query");
  if (isAbsolute(path)) {
    if (!inside(root, path)) throw Error("Dashboard module is outside the source tree");
    return {
      id: (generated ? "generated:" : "") + relative(root, path).split("\\").join("/") + suffix,
      path,
      generated,
    };
  }
  if (!generated || !["vite/modulepreload-polyfill.js", "vite/preload-helper.js", "commonjsHelpers.js"].includes(raw))
    throw Error("Unknown generated Dashboard module");
  return { id: "generated:" + raw, generated };
}
export function normalizedModuleCodeHash(code, root, work) {
  if (typeof code !== "string" || Buffer.byteLength(code) > 16_777_216)
    throw Error("Dashboard generated module exceeds budget");
  return sha(code.replaceAll(work, "<build-workspace>").replaceAll(root, "<repository>"));
}
async function packageOwner(root, file) {
  let cursor = dirname(file);
  while (inside(root, cursor) && cursor !== root) {
    try {
      const value = JSON.parse((await sourceBytes(join(cursor, "package.json"), 1_048_576)).toString("utf8"));
      if (typeof value.name === "string" && typeof value.version === "string")
        return { name: value.name, version: value.version, path: relative(root, cursor).split("\\").join("/") };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    cursor = dirname(cursor);
  }
  if (file === join(root, "assets/brand/web/qitai.png")) {
    const value = JSON.parse((await sourceBytes(join(root, "package.json"), 1_048_576)).toString("utf8"));
    return { name: value.name, path: "." };
  }
  throw Error("Dashboard source package metadata is unavailable");
}
/** One production Vite invocation, isolated by its caller in a sanitized subprocess. */
export const buildDashboardUi = (work) => buildWorkbenchUi(work, "dashboard");
export async function buildWorkbenchUi(work, target) {
  const root = await realpath(repository),
    output = await dashboardOutputDirectory(work, target),
    web = join(root, "apps/web");
  const require = createRequire(join(web, "package.json")),
    vitePath = require.resolve("vite");
  const { build, version } = await import(pathToFileURL(vitePath).href);
  const generatedPackages = [await packageOwner(root, await realpath(vitePath))];
  let provenance;
  await build({
    root: web,
    configFile: join(web, "vite.config.ts"),
    mode: "production",
    envDir: false,
    publicDir: false,
    logLevel: "silent",
    build: {
      outDir: output,
      emptyOutDir: false,
      copyPublicDir: false,
      manifest: true,
      sourcemap: false,
      rollupOptions: { input: join(web, `${target}.html`) },
    },
    plugins: [
      {
        name: "cwb-dashboard-provenance",
        enforce: "post",
        configResolved(config) {
          if (
            config.mode !== "production" ||
            config.envDir !== false ||
            !config.isProduction ||
            Object.keys(config.env).some((key) => key.startsWith("VITE_"))
          )
            throw Error("Dashboard production environment was not isolated");
        },
        writeBundle: {
          order: "post",
          async handler(_options, bundle) {
            const sources = new Map(),
              assets = [];
            const source = async (id, kind, code) => {
              const identity = relativeModuleId(root, id);
              const key = kind + ":" + identity.id;
              if (sources.has(key)) return key;
              let record = { id: identity.id, kind };
              if (identity.path) {
                const canonical = await realpath(identity.path);
                if (!inside(root, canonical)) throw Error("Dashboard source resolves outside the source tree");
                record = {
                  ...record,
                  path: relative(root, canonical).split("\\").join("/"),
                  sha256: sha(await sourceBytes(canonical)),
                  package: await packageOwner(root, canonical),
                };
              }
              if (code !== undefined && code !== null) {
                if (typeof code !== "string" || Buffer.byteLength(code) > 16_777_216)
                  throw Error("Dashboard generated module exceeds budget");
                record.normalizedCodeSha256 = normalizedModuleCodeHash(code, root, work);
              }
              sources.set(key, record);
              if (sources.size > 2000) throw Error("Dashboard provenance exceeds module budget");
              return key;
            };
            // Tailwind registers both compiler imports and candidate-scan dependencies.
            // This conservative set is labelled watch input, not a claim of byte contribution.
            const cssInputs = [];
            for (const file of this.getWatchFiles()
              .filter((file) => file.endsWith(".css"))
              .sort())
              cssInputs.push(await source(file, "css-watch-input"));
            for (const emitted of Object.values(bundle).sort((a, b) => a.fileName.localeCompare(b.fileName))) {
              if (emitted.fileName === ".vite/manifest.json") continue;
              if (
                emitted.fileName !== `${target}.html` &&
                !/^assets\/(?:[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(js|css)|qitai-[A-Za-z0-9_-]{8}\.png)$/.test(
                  emitted.fileName,
                )
              )
                throw Error("Unexpected Dashboard production resource");
              const bytes = await sourceBytes(join(output, emitted.fileName), 8_000_000),
                modules = [];
              if (emitted.type === "chunk")
                for (const id of Object.keys(emitted.modules).sort())
                  modules.push(
                    await source(id, id.startsWith("\0") ? "generated-module" : "module", this.getModuleInfo(id)?.code),
                  );
              assets.push({
                path: emitted.fileName,
                size: bytes.length,
                sha256: sha(bytes),
                kind:
                  emitted.type === "chunk"
                    ? "javascript"
                    : emitted.fileName.endsWith(".css")
                      ? "stylesheet"
                      : emitted.fileName.endsWith(".png")
                        ? "image"
                        : "html",
                modules,
                ...(emitted.fileName.endsWith(".css") ? { cssInputs } : {}),
              });
            }
            if (
              !assets.some((asset) => asset.kind === "javascript") ||
              !assets.some((asset) => asset.path === `${target}.html`) ||
              !cssInputs.some((key) => sources.get(key).package?.name === "tailwindcss")
            )
              throw Error("Dashboard production provenance is incomplete");
            provenance = {
              version: 1,
              production: {
                mode: "production",
                envFiles: false,
                entry: `apps/web/${target}.html`,
                input: `${target}-only`,
              },
              tools: { vite: version },
              generatedPackages,
              assets,
              sources: Object.fromEntries([...sources].sort(([a], [b]) => a.localeCompare(b))),
            };
          },
        },
      },
    ],
  });
  if (!provenance) throw Error("Dashboard build did not provide provenance");
  const bytes = Buffer.from(JSON.stringify(provenance));
  if (bytes.length > 4_194_304) throw Error("Dashboard provenance exceeds budget");
  await writeFile(join(work, `${target}-provenance.json`), bytes, { flag: "wx", mode: 0o600 });
  return { directory: output, provenance };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 && process.argv.length !== 4) throw Error("Invalid private Dashboard build arguments");
  await buildWorkbenchUi(process.argv[2], process.argv[3] ?? "dashboard");
}
