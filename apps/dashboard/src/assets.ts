import { constants, closeSync, fstatSync, openSync, readSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
function read(path: string, maximum: number): Buffer {
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maximum)
    throw Error("Invalid Dashboard build asset");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino || !opened.isFile() || opened.size > maximum)
      throw Error("Dashboard build changed");
    const buffer = Buffer.alloc(opened.size + 1);
    let count = 0,
      n: number;
    while (count < buffer.length && (n = readSync(fd, buffer, count, buffer.length - count, null)) > 0) count += n;
    const data = buffer.subarray(0, count),
      after = fstatSync(fd);
    if (
      count > maximum ||
      count !== opened.size ||
      after.size !== opened.size ||
      after.mtimeMs !== opened.mtimeMs ||
      after.ctimeMs !== opened.ctimeMs
    )
      throw Error("Dashboard build changed");
    return data;
  } finally {
    closeSync(fd);
  }
}
/** Serve a closed, in-memory Vite manifest graph. No request becomes a filesystem path. */
export function dashboardAssets(directory: string) {
  const manifest: Record<
    string,
    { file: string; imports?: string[]; dynamicImports?: string[]; css?: string[]; assets?: string[] }
  > = JSON.parse(read(join(directory, ".vite/manifest.json"), 1_000_000).toString("utf8"));
  const entry = manifest["dashboard.html"];
  if (!entry) throw Error("Build the Dashboard web entry before starting its gateway");
  const files = new Map<string, Buffer>(),
    seen = new Set<string>();
  let total = 0;
  const add = (path: string) => {
    if (!/^assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(js|css)$/.test(path))
      throw Error("Unsupported Dashboard build asset");
    if (files.has("/" + path)) return;
    const bytes = read(join(directory, path), 8_000_000);
    total += bytes.length;
    if (total > 32_000_000) throw Error("Dashboard build exceeds asset budget");
    files.set("/" + path, bytes);
  };
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    if (seen.size > 200 || !Object.hasOwn(manifest, key)) throw Error("Invalid Dashboard manifest graph");
    const value = manifest[key]!;
    add(value.file);
    for (const path of [...(value.css ?? []), ...(value.assets ?? [])]) add(path);
    for (const next of [...(value.imports ?? []), ...(value.dynamicImports ?? [])]) visit(next);
  };
  visit("dashboard.html");
  const template = read(join(directory, "dashboard.html"), 1_000_000).toString("utf8");
  return (path: string, response: ServerResponse, head: boolean) => {
    const nonce = randomBytes(24).toString("base64"),
      html = template
        .replaceAll("<script ", `<script nonce="${nonce}" `)
        .replaceAll('<link rel="modulepreload" ', `<link nonce="${nonce}" rel="modulepreload" `);
    const policy = `default-src 'self'; script-src 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
    const data = path === "/" ? Buffer.from(html) : files.get(path);
    if (!data) return false;
    response.setHeader("Content-Security-Policy", policy);
    response.setHeader("X-Frame-Options", "DENY");
    response.writeHead(200, {
      "Content-Type":
        path === "/"
          ? "text/html; charset=utf-8"
          : path.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : "text/css; charset=utf-8",
      "Content-Length": data.length,
    });
    response.end(head ? undefined : data);
    return true;
  };
}
