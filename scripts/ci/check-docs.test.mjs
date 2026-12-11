import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkDocs } from "../check-docs.mjs";

async function fixture(t, files) {
  const root = await mkdtemp(join(tmpdir(), "cwb-check-docs-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "docs"));
  for (const [name, source] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, source);
  }
  return root;
}

test("checks root, current and archived Markdown with encoded paths, headings, HTML and references", async (t) => {
  const root = await fixture(t, {
    "README.md": "# Home\n[doc](/docs/example%20notes.md#准备-1)\n[asset][logo]\n\n[logo]: docs/picture.png\n",
    "docs/example notes.md":
      '# Example\n## 准备\n## 准备\n<div id="manual-anchor"></div>\n[manual](#manual-anchor)\n`[code](missing.md)`\n',
    "docs/picture.png": "",
    "docs/developer/archive/old.md": "[home](../../../README.md#home)\n",
    "docs/developer/modules/runtime.md":
      "# Runtime\n\n> 状态：现行 | 最后核对：2026-12-11\n>\n> 对应代码：`packages/runtime/index.ts`\n>\n> 历史记录：[记录](../archive/old.md)\n",
    "docs/developer/modules/README.md":
      "# Modules\n\n> 状态：现行 | 最后核对：2026-12-11\n> 对应代码：`packages/runtime/index.ts`\n> 历史记录：[记录][record]\n\n[record]: ../archive/old.md\n",
    "packages/runtime/index.ts": "",
  });
  assert.deepEqual(await checkDocs(root), []);
});

test("reports broken archive and root links and invalid module metadata together", async (t) => {
  const root = await fixture(t, {
    "README.md": "# Home\n[missing](docs/no.md)\n",
    "docs/developer/archive/old.md": "[bad anchor](../../../README.md#no)\n",
    "docs/developer/modules/bad-date.md":
      "# Date\n\n> 状态：现行 | 最后核对：2026-02-31\n>\n> 对应代码：`packages/runtime.ts`\n> 历史记录：[记录](../archive/old.md)\n",
    "docs/developer/modules/bad-code.md":
      "# Runtime\n\n> 状态：现行 | 最后核对：2026-12-11\n>\n> 对应代码：`packages/missing.ts`\n> 历史记录：[记录](../archive/old.md)\n",
  });
  assert.deepEqual(
    (await checkDocs(root)).map((problem) => problem.split(": ").at(0)),
    [
      "README.md:2",
      "docs/developer/archive/old.md:1",
      "docs/developer/modules/bad-code.md:5",
      "docs/developer/modules/bad-date.md:1",
    ],
  );
});

test("requires module index metadata and validates every listed history target", async (t) => {
  const root = await fixture(t, {
    "README.md": "# Home\n",
    "docs/developer/modules/README.md": "# Modules\n",
    "docs/developer/modules/missing-history.md":
      "# Runtime\n\n> 状态：现行 | 最后核对：2026-12-11\n> 对应代码：`packages/runtime.ts`\n",
    "docs/developer/modules/wrong-history.md":
      "# Runtime\n\n> 状态：现行 | 最后核对：2026-12-11\n> 对应代码：`packages/runtime.ts`\n> 历史记录：[root](../../../README.md)、[不存在](../archive/absent.md)\n",
    "packages/runtime.ts": "",
  });
  const issues = await checkDocs(root);
  assert.equal(issues.length, 5);
  assert.match(issues[0], /modules\/README\.md:1: Module requires/);
  assert.match(issues[1], /missing-history\.md:1: Module requires/);
  assert.match(issues[2], /Missing internal target: \.\.\/archive\/absent\.md/);
  assert.match(issues[3], /Module history must point into the archive: \.\.\/\.\.\/\.\.\/README\.md/);
  assert.match(issues[4], /Module history must point into the archive: \.\.\/archive\/absent\.md/);
});
