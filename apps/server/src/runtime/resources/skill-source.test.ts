import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it } from "vitest";
import { readSkillSource } from "./skill-source.js";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function source(text = '---\nname: fixture-skill\ndescription: "A quoted: description"\n---\nRead the script.\n') {
  const root = mkdtempSync(join(tmpdir(), "cwb-skill-source-"));
  roots.push(root);
  writeFileSync(join(root, "SKILL.md"), text);
  return root;
}
it("reads exact support bytes and executable flags, accepts quoted/multiline metadata and never writes the source", () => {
  const root = source();
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts/check.sh"), "#!/bin/sh\nprintf fixture\n");
  chmodSync(join(root, "scripts/check.sh"), 0o700);
  mkdirSync(join(root, "empty"));
  const original = readFileSync(join(root, "SKILL.md")),
    first = readSkillSource(root);
  expect(first.inspection).toMatchObject({
    nativeName: "fixture-skill",
    description: "A quoted: description",
    directories: ["empty", "scripts"],
  });
  expect(first.inspection.files).toContainEqual(
    expect.objectContaining({ path: "scripts/check.sh", executable: true }),
  );
  expect(first.contents.get("scripts/check.sh")).toEqual(readFileSync(join(root, "scripts/check.sh")));
  expect(readFileSync(join(root, "SKILL.md"))).toEqual(original);
  writeFileSync(
    join(root, "SKILL.md"),
    "---\nname: fixture-skill\ndescription: >-\n  Multiple lines\n  in YAML\n---\nChanged body\n",
  );
  const second = readSkillSource(root);
  expect(second.inspection.description).toBe("Multiple lines in YAML");
  expect(second.inspection.hash).not.toBe(first.inspection.hash);
  expect(first.inspection.markdown).not.toContain("Changed body");
});
it("keeps the original directory-link reference and notices retargeting while supporting safe internal links", () => {
  const first = source(),
    second = source("---\nname: other-skill\ndescription: Second\n---\nSecond body\n"),
    container = mkdtempSync(join(tmpdir(), "cwb-skill-link-"));
  roots.push(container);
  const reference = join(container, "reference");
  symlinkSync(first, reference, "dir");
  symlinkSync("SKILL.md", join(first, "inside.md"));
  expect(readSkillSource(reference).inspection).toMatchObject({
    sourceRoot: reference,
    canonicalRoot: first,
    nativeName: "fixture-skill",
  });
  rmSync(reference);
  symlinkSync(second, reference, "dir");
  expect(readSkillSource(reference).inspection).toMatchObject({
    sourceRoot: reference,
    canonicalRoot: second,
    nativeName: "other-skill",
  });
});
it("charges a shared discovery budget before reading and across failed metadata validation", () => {
  const first = source("not valid skill metadata"),
    second = source(),
    budget = { remainingBytes: 24 };
  expect(() => readSkillSource(first, budget)).toThrow("frontmatter");
  expect(budget.remainingBytes).toBe(0);
  expect(() => readSkillSource(second, budget)).toThrow("本轮读取预算");
});
it("rejects outside links and cycles rather than skipping them or reading their bytes", () => {
  const root = source(),
    outside = source();
  writeFileSync(join(outside, "secret"), "outside-secret-marker");
  symlinkSync(join(outside, "secret"), join(root, "outside"));
  expect(() => readSkillSource(root)).toThrow("越出来源目录");
  rmSync(join(root, "outside"));
  symlinkSync(root, join(root, "cycle"));
  expect(() => readSkillSource(root)).toThrow("循环符号链接");
});
it("rejects ambiguous YAML and unsupported execution semantics without revealing original metadata in errors", () => {
  const root = source();
  for (const extra of [
    "name: duplicate\n",
    "allowed-tools: Bash\n",
    "context: fork\n",
    "agent: hidden\n",
    "hooks: {}\n",
    "model: unsafe\n",
    "description: *missing\n",
    "description: !unknown private-parser-marker\n",
  ]) {
    writeFileSync(join(root, "SKILL.md"), "---\nname: fixture-skill\ndescription: valid\n" + extra + "---\nbody\n");
    try {
      readSkillSource(root);
      throw new Error("Expected rejection");
    } catch (error) {
      expect(String(error)).not.toContain("private-parser-marker");
      expect(error).toMatchObject({ statusCode: 422 });
    }
  }
  writeFileSync(
    join(root, "SKILL.md"),
    "---\nname: fixture-skill\ndescription: valid\n---\n!`touch should-not-execute`\n",
  );
  expect(() => readSkillSource(root)).toThrow("动态命令");
  writeFileSync(join(root, "SKILL.md"), "---\nname: &name fixture-skill\ndescription: *name\n---\nbody\n");
  expect(() => readSkillSource(root)).toThrow("别名");
});
it("bounds both file bytes and directory entries, including a tree made entirely of empty directories", () => {
  const root = source();
  writeFileSync(join(root, "large"), Buffer.alloc(2 * 1024 * 1024 + 1));
  expect(() => readSkillSource(root)).toThrow("大小限制");
  try {
    readSkillSource(root);
  } catch (error) {
    expect(error).toMatchObject({ statusCode: 413 });
  }
  rmSync(join(root, "large"));
  for (let n = 0; n < 2000; n++) mkdirSync(join(root, "empty-" + n));
  expect(() => readSkillSource(root)).toThrow("目录与文件总数限制");
});
