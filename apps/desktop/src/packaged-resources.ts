import { constants, openSync, fstatSync, lstatSync, readSync, closeSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
const invalid = (): never => {
  throw Error("发行包资源不完整或校验失败；未启动本机服务。");
};
const uiPath = /^ui\/assets\/(?:[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(js|css)|qitai-[A-Za-z0-9_-]{8}\.png)$/;
const fixed = {
  preload: "apps/desktop/dist/preload.cjs",
  server: "bin/cwb-server",
  browser: "bin/agent-browser",
} as const;
const maximum = { preload: 4_194_304, server: 250_000_000, browser: 100_000_000, html: 1_000_000, ui: 8_000_000 };
export function validatePackagedEnvironment(env: NodeJS.ProcessEnv): void {
  if (
    env.CWB_NODE_EXECUTABLE !== undefined ||
    env.CWB_AGENT_BROWSER_EXECUTABLE !== undefined ||
    env.CWB_DESKTOP_UI_URL !== undefined
  )
    throw Error(
      "发行包使用内置 Server 和浏览器工具；请移除 CWB_NODE_EXECUTABLE / CWB_AGENT_BROWSER_EXECUTABLE / CWB_DESKTOP_UI_URL 开发路径覆盖。",
    );
}
/** Stream binaries through a bounded FD; only small renderer resources remain in memory. */
function readResource(root: string, path: string, limit: number, keep: boolean) {
  let current = root;
  for (const segment of path.split("/")) {
    current = join(current, segment);
    const component = lstatSync(current);
    if (component.isSymbolicLink() || component.mode & 0o022) return invalid();
  }
  const before = lstatSync(current);
  if (!before.isFile() || before.size <= 0 || before.size > limit) return invalid();
  const fd = openSync(current, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const start = fstatSync(fd);
    if (
      !start.isFile() ||
      start.size <= 0 ||
      start.size > limit ||
      start.dev !== before.dev ||
      start.ino !== before.ino ||
      start.size !== before.size ||
      start.mtimeMs !== before.mtimeMs ||
      start.ctimeMs !== before.ctimeMs
    )
      return invalid();
    const hash = createHash("sha256"),
      bytes = Buffer.alloc(Math.min(start.size + 1, 1_048_576)),
      chunks: Buffer[] = [];
    let count = 0,
      n: number;
    while ((n = readSync(fd, bytes, 0, Math.min(bytes.length, start.size - count + 1), null)) > 0) {
      count += n;
      if (count > start.size) return invalid();
      hash.update(bytes.subarray(0, n));
      if (keep) chunks.push(Buffer.from(bytes.subarray(0, n)));
    }
    const end = fstatSync(fd),
      after = lstatSync(current);
    if (
      count !== start.size ||
      end.size !== start.size ||
      end.mtimeMs !== start.mtimeMs ||
      end.ctimeMs !== start.ctimeMs ||
      after.isSymbolicLink() ||
      after.dev !== start.dev ||
      after.ino !== start.ino
    )
      return invalid();
    return {
      size: count,
      mode: start.mode,
      sha256: hash.digest("hex"),
      ...(keep ? { bytes: Buffer.concat(chunks) } : {}),
    };
  } finally {
    closeSync(fd);
  }
}
/** The index is pinned in the main bundle; the main bundle itself is checked by outer release hashes. */
export function packagedResources(directory: string, indexSha256: string) {
  if (!/^[a-f0-9]{64}$/.test(indexSha256)) return invalid();
  const canonical = realpathSync(directory);
  if (!lstatSync(canonical).isDirectory() || lstatSync(canonical).mode & 0o022) return invalid();
  const root = canonical,
    index = readResource(root, "cwb-assets.json", 1_000_000, true);
  if (index.sha256 !== indexSha256) return invalid();
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(index.bytes));
  } catch {
    return invalid();
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some((key) => !["version", "files"].includes(key)) ||
    record.version !== 1 ||
    !Array.isArray(record.files) ||
    record.files.length > 204
  )
    return invalid();
  const paths = new Set<string>(),
    roles = new Set<string>(),
    ui = new Map<string, Buffer>();
  let total = 0;
  for (const input of record.files) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
    const file = input as Record<string, unknown>;
    if (
      Object.keys(file).some((key) => !["path", "role", "size", "sha256"].includes(key)) ||
      typeof file.path !== "string" ||
      typeof file.role !== "string" ||
      !Number.isSafeInteger(file.size) ||
      (file.size as number) <= 0 ||
      typeof file.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(file.sha256) ||
      paths.has(file.path)
    )
      return invalid();
    let limit: number,
      keep = false;
    if (file.role === "ui") {
      if (file.path !== "ui/desktop.html" && !uiPath.test(file.path)) return invalid();
      limit = file.path === "ui/desktop.html" ? maximum.html : maximum.ui;
      keep = true;
      total += file.size as number;
      if (total > 32_000_000) return invalid();
    } else {
      if (
        !Object.hasOwn(fixed, file.role) ||
        file.path !== fixed[file.role as keyof typeof fixed] ||
        roles.has(file.role)
      )
        return invalid();
      roles.add(file.role);
      limit = maximum[file.role as keyof typeof fixed];
    }
    if ((file.size as number) > limit) return invalid();
    const actual = readResource(root, file.path, limit, keep);
    if (
      actual.size !== file.size ||
      actual.sha256 !== file.sha256 ||
      actual.mode & 0o022 ||
      ((file.role === "server" || file.role === "browser") && !(actual.mode & 0o111))
    )
      return invalid();
    paths.add(file.path);
    if (keep) ui.set(file.path.slice(3), actual.bytes!);
  }
  if (
    roles.size !== 3 ||
    !ui.has("desktop.html") ||
    ui.size > 201 ||
    ![...ui.keys()].some((path) => path.endsWith(".js"))
  )
    return invalid();
  return {
    icon: [...ui].find(([path]) => path.endsWith(".png"))?.[1],
    preload: join(root, fixed.preload),
    serverExecutable: join(root, fixed.server),
    browserExecutable: join(root, fixed.browser),
    response(pathname: string): Response {
      const path = pathname === "/index.html" ? "desktop.html" : pathname.startsWith("/") ? pathname.slice(1) : "";
      const bytes = ui.get(path);
      return bytes
        ? new Response(new Uint8Array(bytes), {
            headers: {
              "Content-Type": path.endsWith(".html")
                ? "text/html; charset=utf-8"
                : path.endsWith(".js")
                  ? "text/javascript; charset=utf-8"
                  : path.endsWith(".png")
                    ? "image/png"
                    : "text/css; charset=utf-8",
            },
          })
        : new Response("Not found", { status: 404 });
    },
  };
}
