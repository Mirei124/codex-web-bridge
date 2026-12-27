import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { startDashboard } from "./gateway.js";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dashboardAssets,
  dashboardBundleIndex,
  readDashboardBundle,
  readEmbeddedDashboardBundle,
  type DashboardBundle,
} from "./assets.js";
const entry = "assets/dashboard-abcdefgh.js",
  chunk = "assets/shared-abcdefgh.js";
function bundle(): DashboardBundle {
  return {
    manifest: {
      "dashboard.html": { file: entry, isEntry: true, imports: ["_shared.js"], src: "/private/build/path" },
      "_shared.js": { file: chunk },
    },
    files: new Map([
      [entry, Buffer.from("import './shared-abcdefgh.js';")],
      [chunk, Buffer.from("export const value=1;")],
      [
        "dashboard.html",
        Buffer.from(
          `<html><head><title>Dashboard</title><script type="module" crossorigin src="/${entry}"></script><link rel="modulepreload" crossorigin href="/${chunk}"></head><body><div id="root"></div></body></html>`,
        ),
      ],
    ]),
  };
}
function embedded(value: DashboardBundle) {
  const index = dashboardBundleIndex(value),
    bytes = Buffer.from(JSON.stringify(index));
  return {
    index,
    bytes,
    hash: createHash("sha256").update(bytes).digest("hex"),
    load: (key: string) => value.files.get(index.files.find((file) => file.key === key)!.path)!,
  };
}
describe("Dashboard source and embedded closed assets", () => {
  it("round trips exact bytes without carrying source paths or exposing mutable buffers", () => {
    const source = bundle(),
      e = embedded(source),
      result = readEmbeddedDashboardBundle(e.bytes, e.hash, e.load);
    expect(JSON.stringify(e.index)).not.toContain("/private/build/path");
    expect([...result.files]).toEqual([...source.files].sort(([a], [b]) => a.localeCompare(b)));
    const serve = dashboardAssets(result);
    source.files.get(entry)!.fill(0);
    expect(result.files.get(entry)![0]).not.toBe(0);
    expect(typeof serve).toBe("function");
  });
  it("closes and hashes dynamic route chunks, rejecting missing or altered embedded bytes", () => {
    const b = bundle(),
      route = "assets/route-abcdefgh.js",
      css = "assets/route-abcdefgh.css";
    const manifest = b.manifest as Record<string, object>;
    manifest["dashboard.html"] = { ...manifest["dashboard.html"], dynamicImports: ["route.tsx"] };
    manifest["route.tsx"] = { file: route, isDynamicEntry: true, css: [css], imports: ["_shared.js"] };
    const files = b.files as Map<string, Uint8Array>;
    files.set(route, Buffer.from("export const route=1;"));
    files.set(css, Buffer.from(".route{color:red}"));
    const e = embedded(b),
      result = readEmbeddedDashboardBundle(e.bytes, e.hash, e.load);
    expect(result.files.get(route)).toEqual(files.get(route));
    expect(result.files.get(css)).toEqual(files.get(css));
    files.set(route, Buffer.from("altered"));
    expect(() => readEmbeddedDashboardBundle(e.bytes, e.hash, e.load)).toThrow();
    files.delete(route);
    expect(() => dashboardBundleIndex(b)).toThrow();
  });
  it("accepts the fixed light/dark declaration while rejecting other meta behavior", () => {
    for (const meta of [
      '<meta name="color-scheme" content="light dark">',
      '<meta name="color-scheme" content="only dark">',
      '<meta name="color-scheme" content="light dark" http-equiv="refresh">',
    ]) {
      const b = bundle();
      const html = Buffer.from(b.files.get("dashboard.html")!)
        .toString()
        .replace("<head>", "<head>" + meta);
      (b.files as Map<string, Uint8Array>).set("dashboard.html", Buffer.from(html));
      if (meta === '<meta name="color-scheme" content="light dark">')
        expect(() => dashboardBundleIndex(b)).not.toThrow();
      else expect(() => dashboardBundleIndex(b)).toThrow();
    }
  });
  it("serves private byte snapshots after caller mutation and preserves HEAD semantics", () => {
    const source = bundle(),
      serve = dashboardAssets(source);
    source.files.get(entry)!.fill(0);
    const headers = new Map<string, unknown>();
    let body: unknown;
    const response = {
      setHeader: (key: string, value: unknown) => headers.set(key, value),
      writeHead: (_status: number, values: Record<string, unknown>) =>
        Object.entries(values).forEach(([key, value]) => headers.set(key, value)),
      end: (value: unknown) => {
        body = value;
      },
    } as unknown as ServerResponse;
    expect(serve("/" + entry, response, false)).toBe(true);
    expect(Buffer.from(body as Uint8Array).toString()).toContain("import");
    expect(serve("/" + entry, response, true)).toBe(true);
    expect(body).toBeUndefined();
    expect(headers.get("Content-Length")).toBeGreaterThan(0);
    expect(serve("/dashboard.html", response, false)).toBe(false);
  });
  it("rejects invalid assets before attempting an upstream connection", async () => {
    const invalid = bundle();
    (invalid.files as Map<string, Uint8Array>).delete(entry);
    await expect(
      startDashboard({ origin: "http://127.0.0.1:1", token: "not-a-real-token", assets: invalid }),
    ).rejects.toThrow("Invalid or incomplete Dashboard WebUI assets");
  });
  it.each(["hash", "bytes", "missing", "extra"])("rejects corrupt embedded %s", (kind) => {
    const b = bundle(),
      e = embedded(b);
    if (kind === "extra") (b.files as Map<string, Uint8Array>).set("assets/extra-abcdefgh.js", Buffer.from("x"));
    if (kind === "extra") {
      expect(() => dashboardBundleIndex(b)).toThrow();
      return;
    }
    expect(() =>
      readEmbeddedDashboardBundle(e.bytes, kind === "hash" ? "0".repeat(64) : e.hash, (key) =>
        kind === "bytes" ? Buffer.from("bad") : kind === "missing" ? new Uint8Array() : e.load(key),
      ),
    ).toThrow();
  });
  it.each([
    "chunk",
    "nonce",
    "comment",
    "template",
    "uppercase",
    "duplicate",
    "inert-title",
    "missing-root",
    "refresh",
  ])("rejects non-executing or unsupported HTML %s", (kind) => {
    const b = bundle();
    let html = Buffer.from(b.files.get("dashboard.html")!).toString();
    if (kind === "chunk") html = html.replace(`src="/${entry}"`, `src="/${chunk}"`);
    if (kind === "nonce") html = html.replace("<script ", '<script nonce="old" ');
    if (kind === "comment") html = html.replace("<script ", "<!--<script ").replace("</script>", "</script>-->");
    if (kind === "template")
      html = html.replace("<script ", "<template><script ").replace("</script>", "</script></template>");
    if (kind === "uppercase") html = html.replace("<script ", "<SCRIPT ");
    if (kind === "inert-title")
      html = html.replace("<script ", "<title inert><script ").replace("</script>", "</script></title>");
    if (kind === "missing-root") html = html.replace('<div id="root"></div>', "");
    if (kind === "refresh")
      html = html.replace("<head>", '<head><meta http-equiv="refresh" content="0;url=https://example.test">');
    if (kind === "duplicate") html = html.replace('type="module"', 'type="module" type="module"');
    (b.files as Map<string, Uint8Array>).set("dashboard.html", Buffer.from(html));
    expect(() => dashboardBundleIndex(b)).toThrow();
  });
  it("applies the same unique-resource budget before source and embedded serialization", () => {
    const b = bundle(),
      raw = b.manifest as Record<string, { assets?: string[] }>;
    raw["dashboard.html"]!.assets = Array.from({ length: 200 }, (_, i) => `assets/file${i}-abcdefgh.css`);
    for (const file of raw["dashboard.html"]!.assets!) (b.files as Map<string, Uint8Array>).set(file, Buffer.from("x"));
    expect(() => dashboardBundleIndex(b)).toThrow();
  });
  it("reads only the source graph and rejects source symlinks", () => {
    const root = mkdtempSync(join(tmpdir(), "cwb-assets-test-"));
    try {
      const b = bundle();
      mkdirSync(join(root, ".vite"));
      mkdirSync(join(root, "assets"));
      writeFileSync(join(root, ".vite/manifest.json"), JSON.stringify(b.manifest));
      for (const [path, bytes] of b.files) writeFileSync(join(root, path), bytes);
      expect(readDashboardBundle(root).files.size).toBe(3);
      rmSync(join(root, entry));
      symlinkSync(join(root, chunk), join(root, entry));
      expect(() => readDashboardBundle(root)).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

it("serves the bounded Qitai favicon from the verified graph and rejects alternate image URLs", () => {
  const path = "assets/qitai-abcdefgh.png";
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const source = bundle();
  const manifest = source.manifest as Record<string, object>;
  manifest["dashboard.html"] = { ...manifest["dashboard.html"], assets: [path] };
  const files = source.files as Map<string, Uint8Array>;
  files.set(path, png);
  const html = Buffer.from(files.get("dashboard.html")!).toString();
  const link = `<link rel="icon" type="image/png" href="/${path}" />`;
  files.set("dashboard.html", Buffer.from(html.replace("</head>", link + "</head>")));
  const e = embedded(source);
  const serve = dashboardAssets(readEmbeddedDashboardBundle(e.bytes, e.hash, e.load));
  const types: string[] = [];
  const bodies: unknown[] = [];
  const response = {
    setHeader: () => {},
    writeHead: (_code: number, headers: Record<string, string>) => types.push(headers["Content-Type"]!),
    end: (body: unknown) => bodies.push(body),
  } as unknown as ServerResponse;
  expect(serve("/" + path, response, false)).toBe(true);
  expect(serve("/" + path, response, true)).toBe(true);
  expect(types).toEqual(["image/png", "image/png"]);
  expect(bodies).toEqual([png, undefined]);
  expect(serve("/assets/other-abcdefgh.png", response, false)).toBe(false);
  for (const invalid of [
    link.replace("/" + path, "//example.invalid/qitai.png"),
    link.replace("/" + path, "/" + entry),
    link.replace('type="image/png"', 'type="image/svg+xml"'),
    link + link,
  ]) {
    files.set("dashboard.html", Buffer.from(html.replace("</head>", invalid + "</head>")));
    expect(() => dashboardBundleIndex(source)).toThrow();
  }
  files.set("dashboard.html", Buffer.from(html.replace("</head>", link + "</head>")));
  files.set(path, Buffer.from("<svg/>"));
  expect(() => dashboardBundleIndex(source)).toThrow();
});
