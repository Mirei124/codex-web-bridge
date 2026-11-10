import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { saveMarkdown, readMarkdown, MarkdownConflict } from "./markdown-files.js";
describe("shared bounded Markdown IO", () => {
  it("creates atomically without replacing an existing document and supports later hash-checked edits", () => {
    const directory = mkdtempSync(join(tmpdir(), "cwb-markdown-"));
    const path = join(directory, "document.md");
    try {
      const original = saveMarkdown(path, null, "# 创建");
      expect(() => saveMarkdown(path, null, "overwrite")).toThrow(MarkdownConflict);
      expect(readFileSync(path, "utf8")).toBe("# 创建");
      expect(saveMarkdown(path, original.hash, "# 编辑").text).toBe("# 编辑");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("refuses invalid UTF-8 instead of silently rewriting corrupted content", () => {
    const directory = mkdtempSync(join(tmpdir(), "cwb-markdown-"));
    const path = join(directory, "invalid.md");
    try {
      writeFileSync(path, Buffer.from([0xff]));
      expect(() => readMarkdown(path)).toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
