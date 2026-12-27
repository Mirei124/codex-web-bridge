import { constants, closeSync, fstatSync, openSync, readSync, lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash } from "node:crypto";
import { isSea, getAsset } from "node:sea";
import type { ServerResponse } from "node:http";
declare const __CWB_DASHBOARD_UI_INDEX_SHA256__: string;
const invalid = (): never => {
  throw Error("Invalid or incomplete Dashboard WebUI assets");
};
const maximum = { manifest: 1_000_000, html: 1_000_000, file: 8_000_000, total: 32_000_000, nodes: 200 };
const assetPath = /^assets\/(?:[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:js|css)|qitai-[A-Za-z0-9_-]{8}\.png)$/;
const brandIconPath = /^assets\/qitai-[A-Za-z0-9_-]{8}\.png$/;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: unknown, keys: string[]) =>
  object(value) && Object.keys(value).every((key) => keys.includes(key));
const utf8 = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const parse = (bytes: Uint8Array) => {
  try {
    return JSON.parse(utf8(bytes)) as unknown;
  } catch {
    return invalid();
  }
};
interface Entry {
  file: string;
  css?: string[];
  assets?: string[];
  imports?: string[];
  dynamicImports?: string[];
  src?: string;
  name?: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
}
export interface DashboardBundle {
  manifest: unknown;
  files: ReadonlyMap<string, Uint8Array>;
}
export interface DashboardAssetIndex {
  version: 1;
  manifest: Record<string, Entry>;
  files: Array<{ path: string; key: string; size: number; sha256: string }>;
}
function read(directory: string, path: string, limit: number): Buffer {
  if (path !== ".vite/manifest.json" && path !== "dashboard.html" && !assetPath.test(path)) return invalid();
  let component = directory;
  for (const segment of path.split("/")) {
    component = join(component, segment);
    if (lstatSync(component).isSymbolicLink()) invalid();
  }
  const file = join(directory, path),
    before = lstatSync(file);
  if (!before.isFile() || before.size > limit) return invalid();
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const start = fstatSync(fd);
    if (
      !start.isFile() ||
      start.size > limit ||
      start.dev !== before.dev ||
      start.ino !== before.ino ||
      start.size !== before.size ||
      start.mtimeMs !== before.mtimeMs ||
      start.ctimeMs !== before.ctimeMs
    )
      return invalid();
    const bytes = Buffer.alloc(start.size + 1);
    let count = 0,
      n: number;
    while (count < bytes.length && (n = readSync(fd, bytes, count, bytes.length - count, null)) > 0) count += n;
    const end = fstatSync(fd),
      pathInfo = lstatSync(file);
    if (
      count !== start.size ||
      count > limit ||
      end.size !== start.size ||
      end.mtimeMs !== start.mtimeMs ||
      end.ctimeMs !== start.ctimeMs ||
      pathInfo.isSymbolicLink() ||
      pathInfo.dev !== start.dev ||
      pathInfo.ino !== start.ino
    )
      return invalid();
    return bytes.subarray(0, count);
  } finally {
    closeSync(fd);
  }
}
function graph(manifest: unknown, load: (path: string, limit: number) => Uint8Array) {
  if (!object(manifest) || !Object.hasOwn(manifest, "dashboard.html")) return invalid();
  const files = new Map<string, Buffer>(),
    entries: Record<string, Entry> = Object.create(null),
    seen = new Set<string>();
  let total = 0;
  const add = (path: string) => {
    if (!assetPath.test(path)) return invalid();
    if (files.has(path)) return;
    if (files.size >= maximum.nodes) return invalid();
    const bytes = Buffer.from(load(path, maximum.file));
    total += bytes.length;
    if (bytes.length > maximum.file || total > maximum.total) return invalid();
    if (brandIconPath.test(path) && !bytes.subarray(0, pngSignature.length).equals(pngSignature)) return invalid();
    files.set(path, bytes);
  };
  const visit = (key: string) => {
    if (seen.has(key)) return;
    if (
      !/^[A-Za-z0-9_.\/-]{1,300}$/.test(key) ||
      key.startsWith("/") ||
      key.split("/").includes("..") ||
      !Object.hasOwn(manifest, key)
    )
      return invalid();
    seen.add(key);
    if (seen.size > maximum.nodes) return invalid();
    const raw = manifest[key];
    if (
      !exact(raw, ["file", "css", "assets", "imports", "dynamicImports", "src", "name", "isEntry", "isDynamicEntry"]) ||
      !object(raw) ||
      typeof raw.file !== "string" ||
      !/\.(?:js|css)$/.test(raw.file)
    )
      return invalid();
    for (const field of ["css", "assets", "imports", "dynamicImports"]) {
      const value = raw[field];
      if (
        value !== undefined &&
        (!Array.isArray(value) ||
          value.length > maximum.nodes ||
          value.some((item) => typeof item !== "string") ||
          new Set(value).size !== value.length)
      )
        return invalid();
    }
    for (const field of ["src", "name"])
      if (raw[field] !== undefined && (typeof raw[field] !== "string" || (raw[field] as string).length > 1000))
        return invalid();
    for (const field of ["isEntry", "isDynamicEntry"])
      if (raw[field] !== undefined && typeof raw[field] !== "boolean") return invalid();
    const entry = structuredClone(raw) as unknown as Entry;
    delete entry.src;
    delete entry.name;
    entries[key] = entry;
    add(entry.file);
    for (const path of [...(entry.css ?? []), ...(entry.assets ?? [])]) add(path);
    for (const next of [...(entry.imports ?? []), ...(entry.dynamicImports ?? [])]) visit(next);
  };
  visit("dashboard.html");
  if (entries["dashboard.html"]?.isEntry !== true || !entries["dashboard.html"]!.file.endsWith(".js")) return invalid();
  const html = Buffer.from(load("dashboard.html", maximum.html));
  total += html.length;
  if (html.length > maximum.html || total > maximum.total) return invalid();
  validateHtml(utf8(html), entries["dashboard.html"]!.file, files);
  files.set("dashboard.html", html);
  return { manifest: entries, files };
}
function attributes(text: string) {
  const values = new Map<string, string | undefined>();
  let cursor = 0;
  while (cursor < text.length) {
    if (/^\s*$/.test(text.slice(cursor))) break;
    const match = /^\s+([a-z][a-z0-9-]*)(?:=(?:"([^"]*)"|'([^']*)'))?/.exec(text.slice(cursor));
    if (!match || values.has(match[1]!)) return invalid();
    values.set(match[1]!, match[2] ?? match[3]);
    cursor += match[0].length;
  }
  return values;
}
const linkAttributes = (text: string) => attributes(text.replace(/\s*\/\s*$/, ""));
/** Accept the finite Vite entry format, not arbitrary author-supplied HTML. */
function validateHtml(html: string, entry: string, files: ReadonlyMap<string, Buffer>) {
  // Vite emits a single active head entry. Reject inert/raw-text containers rather
  // than treating their apparent script tags as browser-executed entries.
  if (/<!--|-->|<\s*(?:base|iframe|object|embed|template|noscript|textarea|style)\b/i.test(html)) return invalid();
  const head =
    /^(?:<!doctype html>\s*)?<html(?: lang="[A-Za-z-]+")?>\s*<head>([\s\S]*?)<\/head>\s*<body>\s*<div id="root"><\/div>\s*<\/body>\s*<\/html>\s*$/i.exec(
      html,
    );
  if (
    !head ||
    !/^\s*(?:(?:<meta\s[^>]*>|<title>[^<]*<\/title>|<script\b[^>]*>[\s\S]*?<\/script>|<link\b[^>]*>)\s*)*$/.test(
      head[1]!,
    )
  )
    return invalid();
  for (const tag of head[1]!.matchAll(/<meta\b([^>]*)>/g)) {
    const attrs = attributes(tag[1]!.replace(/\s*\/\s*$/, ""));
    if (
      [...attrs.keys()].some((key) => !["charset", "name", "content"].includes(key)) ||
      !(
        (attrs.size === 1 && attrs.get("charset")?.toLowerCase() === "utf-8") ||
        (attrs.size === 2 && attrs.get("name") === "viewport" && typeof attrs.get("content") === "string") ||
        (attrs.size === 2 && attrs.get("name") === "color-scheme" && attrs.get("content") === "light dark")
      )
    )
      return invalid();
  }
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  if (scripts.length !== 1 || [...html.matchAll(/<script\b/gi)].length !== scripts.length) return invalid();
  if (!head[1]!.includes(scripts[0]![0])) return invalid();
  const script = attributes(scripts[0]![1]!);
  if (
    [...script.keys()].some((key) => !["type", "crossorigin", "src"].includes(key)) ||
    script.get("type") !== "module" ||
    script.get("src") !== "/" + entry ||
    scripts[0]![2]!.trim()
  )
    return invalid();
  const links = [...html.matchAll(/<link\b([^>]*)>/g)];
  if ([...html.matchAll(/<link\b/gi)].length !== links.length) return invalid();
  let icon = false;
  for (const tag of links) {
    const attrs = linkAttributes(tag[1]!);
    const rel = attrs.get("rel"),
      href = attrs.get("href");
    if (rel === "icon") {
      if (
        icon ||
        attrs.size !== 3 ||
        attrs.get("type") !== "image/png" ||
        !href?.startsWith("/") ||
        !brandIconPath.test(href.slice(1)) ||
        !files.has(href.slice(1))
      )
        return invalid();
      icon = true;
      continue;
    }
    if ([...attrs.keys()].some((key) => !["rel", "crossorigin", "href"].includes(key))) return invalid();
    if (
      (rel !== "modulepreload" && rel !== "stylesheet") ||
      !href?.startsWith("/") ||
      !files.has(href.slice(1)) ||
      !href.endsWith(rel === "stylesheet" ? ".css" : ".js")
    )
      return invalid();
  }
  // No hidden resource URL can escape the validated script/link references.
  if ([...html.matchAll(/\b(?:src|href)\s*=/gi)].length !== 1 + links.length) return invalid();
}
export function readDashboardBundle(directory: string): DashboardBundle {
  if (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory()) return invalid();
  const root = realpathSync(directory);
  return graph(parse(read(root, ".vite/manifest.json", maximum.manifest)), (path, limit) => read(root, path, limit));
}
function validated(bundle: DashboardBundle) {
  if (!(bundle.files instanceof Map)) return invalid();
  const result = graph(bundle.manifest, (path, limit) => {
    const bytes = bundle.files.get(path);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > limit) return invalid();
    return bytes;
  });
  if (result.files.size !== bundle.files.size) return invalid();
  return result;
}
export function dashboardBundleIndex(bundle: DashboardBundle): DashboardAssetIndex {
  const safe = validated(bundle);
  return {
    version: 1,
    manifest: safe.manifest,
    files: [...safe.files]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, bytes], index) => ({
        path,
        key: `cwb-dashboard-file-${index}-${digest(bytes)}`,
        size: bytes.length,
        sha256: digest(bytes),
      })),
  };
}
export function readEmbeddedDashboardBundle(
  indexBytes: Uint8Array,
  expectedHash: string,
  load: (key: string) => Uint8Array,
): DashboardBundle {
  if (
    !/^[a-f0-9]{64}$/.test(expectedHash) ||
    indexBytes.byteLength > maximum.manifest ||
    digest(indexBytes) !== expectedHash
  )
    return invalid();
  const index = parse(indexBytes);
  if (
    !exact(index, ["version", "manifest", "files"]) ||
    !object(index) ||
    index.version !== 1 ||
    !Array.isArray(index.files) ||
    index.files.length > maximum.nodes + 1
  )
    return invalid();
  const files = new Map<string, Buffer>(),
    keys = new Set<string>();
  let total = 0;
  for (const raw of index.files) {
    if (
      !exact(raw, ["path", "key", "size", "sha256"]) ||
      !object(raw) ||
      typeof raw.path !== "string" ||
      (raw.path !== "dashboard.html" && !assetPath.test(raw.path)) ||
      typeof raw.key !== "string" ||
      !/^cwb-dashboard-file-[0-9]+-[a-f0-9]{64}$/.test(raw.key) ||
      keys.has(raw.key) ||
      files.has(raw.path) ||
      !Number.isSafeInteger(raw.size) ||
      (raw.size as number) < 0 ||
      (raw.size as number) > (raw.path === "dashboard.html" ? maximum.html : maximum.file) ||
      typeof raw.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(raw.sha256)
    )
      return invalid();
    total += raw.size as number;
    if (total > maximum.total) return invalid();
    keys.add(raw.key);
    const bytes = Buffer.from(load(raw.key));
    if (bytes.length !== raw.size || digest(bytes) !== raw.sha256) return invalid();
    files.set(raw.path, bytes);
  }
  return validated({ manifest: index.manifest, files });
}
export function defaultDashboardBundle(): DashboardBundle {
  if (!isSea()) return readDashboardBundle(fileURLToPath(new URL("../../web/dist/", import.meta.url)));
  if (typeof __CWB_DASHBOARD_UI_INDEX_SHA256__ === "undefined") return invalid();
  return readEmbeddedDashboardBundle(
    new Uint8Array(getAsset("cwb-dashboard-index")),
    __CWB_DASHBOARD_UI_INDEX_SHA256__,
    (key) => new Uint8Array(getAsset(key)),
  );
}
/** Serve only private validated snapshots. No request is converted to a filesystem or SEA key. */
export function dashboardAssets(input: string | DashboardBundle) {
  const bundle = validated(typeof input === "string" ? readDashboardBundle(input) : input),
    template = utf8(bundle.files.get("dashboard.html")!);
  return (path: string, response: ServerResponse, head: boolean) => {
    const nonce = randomBytes(24).toString("base64"),
      html = template
        .replace(/<script\b/g, `<script nonce="${nonce}"`)
        .replace(/<link\b([^>]*)>/g, (tag, raw: string) =>
          linkAttributes(raw).get("rel") === "modulepreload" ? tag.replace("<link", `<link nonce="${nonce}"`) : tag,
        );
    const data = path === "/" ? Buffer.from(html) : path.startsWith("/") ? bundle.files.get(path.slice(1)) : undefined;
    if (!data || path === "/dashboard.html") return false;
    const policy = `default-src 'self'; script-src 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
    response.setHeader("Content-Security-Policy", policy);
    response.setHeader("X-Frame-Options", "DENY");
    response.writeHead(200, {
      "Content-Type":
        path === "/"
          ? "text/html; charset=utf-8"
          : path.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : path.endsWith(".png")
              ? "image/png"
              : "text/css; charset=utf-8",
      "Content-Length": data.length,
    });
    response.end(head ? undefined : data);
    return true;
  };
}
