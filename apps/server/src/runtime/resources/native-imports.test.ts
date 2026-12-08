import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { NativeMcpImports } from "./native-imports.js";
import { McpResourceStore } from "./mcp-store.js";
import { ResourceError } from "./mcp-definition.js";
const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "cwb-mcp-import-"));
  roots.push(root);
  const directory = join(root, "private"),
    path = join(root, "native.json"),
    store = new McpResourceStore(directory);
  writeFileSync(
    path,
    JSON.stringify({
      mcpServers: {
        supported: {
          type: "http",
          url: "https://example.test/private/path",
          headers: { Authorization: "Bearer ${TOKEN}" },
        },
        limited: { command: "must-not-run", disabled_tools: ["hidden"] },
      },
    }),
  );
  const create = () => new NativeMcpImports(directory, store, () => ({ TOKEN: "private-import-token" }));
  return { root, path, directory, store, create };
}
it("previews without registration, explicitly copies once, preserves original receipt and clears confirmed preview secrets", () => {
  const f = fixture(),
    imports = f.create(),
    preview = imports.preview({ source: "claude", path: f.path });
  expect(f.store.list()).toEqual([]);
  expect(imports.records()).toEqual([]);
  expect(preview.items.map((item) => item.supported)).toEqual([true, false]);
  expect(JSON.stringify(preview)).not.toMatch(/private-import-token|private\/path|must-not-run/);
  expect(imports.receipt(preview.id).state).toBe("not_found");
  const result = imports.confirm(preview.id);
  expect(result.state).toBe("confirmed");
  const item = f.store.list()[0]!,
    definition = f.store.resolve(item.id, 1);
  expect(definition).toMatchObject({ headers: { Authorization: "Bearer private-import-token" } });
  expect(() => imports.confirm(preview.id)).toThrow("不能重复提交");
  f.store.save({ ...definition, name: "Managed change", revision: 2 }, 1);
  expect(imports.receipt(preview.id)).toEqual(result);
  f.store.remove(item.id, () => {});
  expect(f.create().receipt(preview.id)).toEqual({ ...result, unavailableResourceIds: [item.id] });
  const privateFile = join(f.directory, "native-mcp-imports.json"),
    before = readFileSync(privateFile);
  expect(before.toString()).not.toMatch(/private-import-token|private\/path/);
  for (let index = 0; index < 3; index++) imports.receipt(preview.id);
  expect(imports.records()).toEqual([
    expect.objectContaining({ id: preview.id, source: "claude", state: "confirmed" }),
  ]);
  expect(JSON.stringify(imports.records())).not.toMatch(/private-import-token|native.json|Authorization/);
  expect(readFileSync(privateFile)).toEqual(before);
});
it("rejects changed sources before submission and reimport creates a new copy without overwriting app revisions", () => {
  const f = fixture(),
    imports = f.create(),
    first = imports.preview({ source: "claude", path: f.path });
  writeFileSync(f.path, JSON.stringify({ mcpServers: { replacement: { command: "must-not-launch" } } }));
  expect(() => imports.confirm(first.id)).toThrow("来源已变化");
  expect(f.store.list()).toEqual([]);
  const second = imports.preview({ source: "claude", path: f.path });
  imports.confirm(second.id);
  const original = f.store.list()[0]!,
    definition = f.store.resolve(original.id, 1);
  f.store.save({ ...definition, revision: 2, name: "App edit" }, 1);
  const third = imports.preview({ source: "claude", path: f.path });
  imports.confirm(third.id);
  expect(f.store.list()).toHaveLength(2);
  expect(f.store.list()).toContainEqual(expect.objectContaining({ id: original.id, revision: 2, name: "App edit" }));
});
it("persists a pending original identity after an accepted write loses acknowledgement and never replays it", () => {
  const f = fixture(),
    imports = f.create(),
    preview = imports.preview({ source: "claude", path: f.path }),
    save = f.store.saveImport.bind(f.store);
  const spy = vi.spyOn(f.store, "saveImport").mockImplementation((values) => {
    save(values);
    throw new ResourceError("synthetic lost ACK", 503);
  });
  expect(() => imports.confirm(preview.id)).toThrow("结果尚未确认");
  expect(f.store.list()).toHaveLength(1);
  expect(imports.receipt(preview.id)).toEqual({ state: "pending", previewId: preview.id, source: "claude" });
  expect(imports.records()[0]).toMatchObject({ id: preview.id, state: "pending" });
  expect(() => f.create().confirm(preview.id)).toThrow("不能重复提交");
  expect(spy).toHaveBeenCalledTimes(1);
});
it("rejects symlink sources and malformed extra input safely", () => {
  const f = fixture(),
    imports = f.create(),
    link = join(f.root, "link.json");
  symlinkSync(f.path, link);
  expect(() => imports.preview({ source: "claude", path: link })).toThrow("无法安全读取");
  expect(() => imports.preview({ source: "claude", path: f.path, ignored: "private-value" })).toThrow("导入文件无效");
});

it("rechecks name ownership at confirmation and records late conflicts without replay", () => {
  const { create, store } = fixture();
  const imports = create();
  const preview = imports.preview({ source: "json", json: '{"Name":{"command":"late-must-not-run"}}' });
  const existing = imports.preview({ source: "json", json: '{"name":{"command":"kept-must-not-run"}}' });
  imports.confirm(existing.id);
  const receipt = imports.confirm(preview.id);
  expect(receipt).toMatchObject({ state: "confirmed", resources: [], skippedNameConflicts: 1 });
  expect(imports.receipt(preview.id)).toEqual(receipt);
  expect(store.list()).toMatchObject([{ name: "name" }]);
});
