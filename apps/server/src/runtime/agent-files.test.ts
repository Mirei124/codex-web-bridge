import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AgentFiles, AgentFileConflict, contentHash } from "./agent-files.js";
const directories: string[] = [];
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
function setup() {
  const root = mkdtempSync(join(tmpdir(), "cwb-agent-files-"));
  directories.push(root);
  const files = new AgentFiles(root);
  files.ensure("a");
  return { root, files };
}
describe("authoritative Agent Markdown", () => {
  it("reads external edits, initializes without overwriting and atomically saves one field", () => {
    const { root, files } = setup();
    const prompt = files.read("a", "prompt");
    files.save("a", "prompt", prompt.hash, "提示词");
    writeFileSync(join(root, "a", "memory.md"), "external memory");
    files.ensure("a");
    expect(files.read("a", "prompt").text).toBe("提示词");
    expect(files.read("a", "memory").text).toBe("external memory");
    expect(files.read("a", "prompt").hash).toBe(contentHash("提示词"));
  });
  it("rejects a stale hash without overwriting external content", () => {
    const { root, files } = setup();
    const before = files.read("a", "memory");
    writeFileSync(join(root, "a", "memory.md"), "external");
    expect(() => files.save("a", "memory", before.hash, "draft")).toThrow(AgentFileConflict);
    expect(readFileSync(join(root, "a", "memory.md"), "utf8")).toBe("external");
  });
  it("rejects path escape, symbolic-link documents/directories and oversized files", () => {
    const { root, files } = setup();
    expect(() => files.ensure("../escape")).toThrow("identity");
    const target = join(root, "outside");
    writeFileSync(target, "private");
    rmSync(join(root, "a", "prompt.md"));
    symlinkSync(target, join(root, "a", "prompt.md"));
    expect(() => files.read("a", "prompt")).toThrow("symbolic");
    mkdirSync(join(root, "real"));
    symlinkSync(join(root, "real"), join(root, "linked"));
    expect(() => files.ensure("linked")).toThrow("directory");
    writeFileSync(join(root, "a", "memory.md"), "x".repeat(1_000_001));
    expect(() => files.read("a", "memory")).toThrow("size limit");
  });
});
