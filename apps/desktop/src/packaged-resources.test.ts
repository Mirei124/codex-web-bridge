import { mkdtemp, mkdir, writeFile, readFile, rm, chmod, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { packagedResources, validatePackagedEnvironment } from "./packaged-resources.js";
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
async function fixture(
  run: (
    root: string,
    files: Array<{ role: string; path: string; size: number; sha256: string }>,
    save: () => Promise<string>,
  ) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), "cwb-resources-test-")),
    files = [];
  try {
    for (const [role, path, text] of [
      ["preload", "apps/desktop/dist/preload.cjs", "preload"],
      ["server", "bin/cwb-server", "server"],
      ["browser", "bin/agent-browser", "browser"],
      ["ui", "ui/desktop.html", "<html>workbench</html>"],
      ["ui", "ui/assets/desktop-abcdefgh.js", "export const app=1;"],
    ]) {
      await mkdir(dirname(join(root, path!)), { recursive: true, mode: 0o755 });
      await writeFile(join(root, path!), text!, { mode: role === "server" || role === "browser" ? 0o755 : 0o644 });
      files.push({ role: role!, path: path!, size: Buffer.byteLength(text!), sha256: hash(text!) });
    }
    const save = async () => {
      const bytes = Buffer.from(JSON.stringify({ version: 1, files }));
      await writeFile(join(root, "cwb-assets.json"), bytes, { mode: 0o644 });
      return hash(bytes);
    };
    await run(root, files, save);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
it("serves only pinned UI byte snapshots and exposes fixed native paths only to trusted main", () =>
  fixture(async (root, _files, save) => {
    const result = packagedResources(root, await save());
    expect(result.serverExecutable).toBe(join(root, "bin/cwb-server"));
    expect(result.preload).toBe(join(root, "apps/desktop/dist/preload.cjs"));
    const response = result.response("/index.html");
    expect(response.headers.get("Content-Type")).toContain("text/html");
    expect(await response.text()).toBe("<html>workbench</html>");
    await writeFile(join(root, "ui/desktop.html"), "mutated later");
    expect(await result.response("/index.html").text()).toBe("<html>workbench</html>");
    for (const path of [
      "/cwb-assets.json",
      "/bin/cwb-server",
      "/apps/desktop/dist/preload.cjs",
      "/../bin/cwb-server",
      "/assets/missing.js",
      "/dashboard.html",
    ]) {
      expect(result.response(path).status).toBe(404);
    }
    expect(await result.response("/assets/desktop-abcdefgh.js").text()).toContain("export");
  }));
it("rejects missing, duplicate, unknown or path-escaping index entries", () =>
  fixture(async (root, files, save) => {
    const original = structuredClone(files);
    for (const mutate of [
      (list: typeof files) => list.pop(),
      (list: typeof files) => list.push({ ...list[0]! }),
      (list: typeof files) => {
        list[0]!.path = "../outside";
      },
      (list: typeof files) => {
        list[0]!.role = "main";
      },
      (list: typeof files) => {
        Object.assign(list[0]!, { unexpected: true });
      },
      (list: typeof files) => {
        list[0]!.sha256 = "a".repeat(65);
      },
      (list: typeof files) => {
        list[0]!.size = 4_194_305;
      },
    ]) {
      files.splice(0, files.length, ...structuredClone(original));
      mutate(files);
      const awaitedHash = await save();
      expect(() => packagedResources(root, awaitedHash)).toThrow();
    }
  }));
it("rejects changed bytes, a wrong index digest and linked or shared-writable resource paths", () =>
  fixture(async (root, _files, save) => {
    const digest = await save();
    expect(() => packagedResources(root, "0".repeat(64))).toThrow();
    await chmod(join(root, "bin/cwb-server"), 0o644);
    expect(() => packagedResources(root, digest)).toThrow();
    await chmod(join(root, "bin/cwb-server"), 0o755);
    await chmod(join(root, "ui"), 0o777);
    expect(() => packagedResources(root, digest)).toThrow();
    await chmod(join(root, "ui"), 0o755);
    await rm(join(root, "bin/agent-browser"));
    await symlink(join(root, "bin/cwb-server"), join(root, "bin/agent-browser"));
    expect(() => packagedResources(root, digest)).toThrow();
  }));
it("rejects all explicit packaged development overrides but retains profile and user engine configuration", () => {
  for (const name of ["CWB_NODE_EXECUTABLE", "CWB_AGENT_BROWSER_EXECUTABLE", "CWB_DESKTOP_UI_URL"])
    for (const value of ["", "/private/dev/path"]) {
      expect(() => validatePackagedEnvironment({ [name]: value })).toThrow("开发路径覆盖");
    }
  expect(() =>
    validatePackagedEnvironment({
      CWB_DESKTOP_DATA_DIR: "/profile",
      CWB_CODEX_EXECUTABLE: "/codex",
      CWB_CLAUDE_EXECUTABLE: "/claude",
    }),
  ).not.toThrow();
});
it("rejects actual content changes even when filename and byte length are unchanged", () =>
  fixture(async (root, _files, save) => {
    const digest = await save(),
      path = join(root, "bin/cwb-server"),
      bytes = await readFile(path);
    bytes[0] ^= 1;
    await writeFile(path, bytes);
    expect(() => packagedResources(root, digest)).toThrow();
  }));

it("uses the integrity-checked Qitai icon for native windows and the local UI response", () =>
  fixture(async (root, files, save) => {
    const path = "ui/assets/qitai-abcdefgh.png";
    const png = await readFile(new URL("../../../assets/brand/web/qitai.png", import.meta.url));
    await writeFile(join(root, path), png);
    files.push({ role: "ui", path, size: png.length, sha256: hash(png) });
    const digest = await save();
    const resources = packagedResources(root, digest);
    expect(resources.icon).toEqual(png);
    const response = resources.response("/" + path.slice(3));
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    expect(resources.response("/assets/arbitrary-abcdefgh.png").status).toBe(404);
    await writeFile(join(root, path), Buffer.alloc(png.length));
    expect(() => packagedResources(root, digest)).toThrow();
  }));
