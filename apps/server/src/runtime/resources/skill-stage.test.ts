import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { SkillStager } from "./skill-stage.js";
import type { SkillDefinition } from "./skill-store.js";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function setup() {
  const root = mkdtempSync(join(tmpdir(), "cwb-skill-stage-"));
  roots.push(root);
  const stager = new SkillStager(join(root, "resources"));
  const sourceRoot = join(root, "source");
  mkdirSync(sourceRoot);
  mkdirSync(join(sourceRoot, "scripts"));
  mkdirSync(join(sourceRoot, "empty"));
  writeFileSync(join(sourceRoot, "SKILL.md"), "---\nname: fixture-skill\ndescription: Fixture\n---\nOriginal body\n");
  writeFileSync(join(sourceRoot, "scripts/check.sh"), "#!/bin/sh\nprintf original\n");
  chmodSync(join(sourceRoot, "scripts/check.sh"), 0o755);
  const definition: SkillDefinition = { id: randomUUID(), revision: 1, kind: "skill", name: "Fixture", sourceRoot };
  return { root, stager, definition };
}
it("materializes exact executable/support files and only a generated minimal plugin at stable per-Agent paths", () => {
  const { stager, definition } = setup(),
    source = readFileSync(join(definition.sourceRoot, "SKILL.md")),
    refs = stager.prepare("a", "first", [definition]),
    first = stager.verify("a", "first", refs)[0]!;
  expect(readFileSync(first.path)).toEqual(source);
  expect(readFileSync(join(dirname(first.path), "scripts/check.sh"), "utf8")).toContain("original");
  expect(statSync(join(dirname(first.path), "empty")).isDirectory()).toBe(true);
  expect(statSync(join(dirname(first.path), "scripts/check.sh")).mode & 0o111).toBeTruthy();
  expect(JSON.parse(readFileSync(join(first.pluginPath, ".claude-plugin/plugin.json"), "utf8"))).toEqual({
    name: first.pluginName,
    version: "1.0.0",
  });
  writeFileSync(join(definition.sourceRoot, "SKILL.md"), source.toString().replace("Original body", "Updated body"));
  expect(readFileSync(stager.verify("a", "first", refs)[0]!.path, "utf8")).toContain("Original body");
  const secondRefs = stager.prepare("a", "second", [definition]),
    second = stager.verify("a", "second", secondRefs)[0]!;
  expect(second.path).toBe(first.path);
  expect(secondRefs[0]!.contentHash).not.toBe(refs[0]!.contentHash);
  expect(readFileSync(second.path, "utf8")).toContain("Updated body");
  expect(() => stager.verify("a", "first", refs)).toThrow("本轮固定");
});
it("keeps safe retries on their pinned snapshot, but rejects a missing source for every new execution", () => {
  const { stager, definition } = setup(),
    refs = stager.prepare("a", "first", [definition]);
  rmSync(definition.sourceRoot, { recursive: true });
  expect(stager.verify("a", "first", refs)).toHaveLength(1);
  expect(() => stager.prepare("a", "next", [definition])).toThrow("不会使用旧副本");
  expect(() => stager.verify("a", "next", refs)).toThrow("本轮固定");
});
it("isolates Agent stages and rejects duplicate native names without publishing a partial replacement", () => {
  const { stager, definition } = setup(),
    refs = stager.prepare("a", "first", [definition]),
    other = stager.prepare("b", "other", [definition]);
  const a = stager.verify("a", "first", refs)[0]!,
    b = stager.verify("b", "other", other)[0]!;
  expect(a.path).not.toBe(b.path);
  expect(() => stager.prepare("a", "invalid", [definition, { ...definition, id: randomUUID() }])).toThrow(
    "重复的原生 Skill 名称",
  );
  expect(stager.verify("a", "first", refs)[0]!.path).toBe(a.path);
  const empty = stager.prepare("a", "empty", []);
  expect(empty).toEqual([]);
  expect(() => readFileSync(a.path)).toThrow();
  expect(stager.verify("b", "other", other)).toHaveLength(1);
});
it("detects tampered stage contents or plugin manifests before a retry can run", () => {
  const { stager, definition } = setup(),
    refs = stager.prepare("a", "first", [definition]),
    native = stager.verify("a", "first", refs)[0]!;
  writeFileSync(native.path, "tampered");
  expect(() => stager.verify("a", "first", refs)).toThrow("不会读取当前来源替代");
  const next = stager.prepare("a", "second", [definition]),
    plugin = stager.verify("a", "second", next)[0]!;
  writeFileSync(
    join(plugin.pluginPath, ".claude-plugin/plugin.json"),
    JSON.stringify({ name: plugin.pluginName, version: "1.0.0", hooks: {} }),
  );
  expect(() => stager.verify("a", "second", next)).toThrow("本轮固定");
});
it("rejects added wrapper commands/MCP files and symlinked generated parent directories", () => {
  const { root, stager, definition } = setup();
  const first = stager.prepare("a", "first", [definition]),
    native = stager.verify("a", "first", first)[0]!;
  mkdirSync(join(native.pluginPath, "commands"));
  writeFileSync(join(native.pluginPath, "commands/extra.md"), "unselected command");
  expect(() => stager.verify("a", "first", first)).toThrow("本轮固定");
  const second = stager.prepare("a", "second", [definition]),
    current = stager.verify("a", "second", second)[0]!;
  writeFileSync(join(current.pluginPath, ".mcp.json"), "{}");
  expect(() => stager.verify("a", "second", second)).toThrow("本轮固定");
  const third = stager.prepare("a", "third", [definition]),
    latest = stager.verify("a", "third", third)[0]!,
    resources = dirname(latest.pluginPath),
    held = join(root, "held-resources");
  renameSync(resources, held);
  symlinkSync(held, resources, "dir");
  expect(() => stager.verify("a", "third", third)).toThrow("本轮固定");
});
