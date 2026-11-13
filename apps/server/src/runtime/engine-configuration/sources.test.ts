import { it, expect } from "vitest";
import { mkdtemp, writeFile, mkdir, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listEngineSources, selectEngineSource } from "./sources.js";
it("lists only bounded source metadata, excludes linked files and never returns credential contents", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-import-source-"));
  try {
    const file = join(root, "auth.json");
    await writeFile(file, '{"token":"SOURCE_PRIVATE_MARKER"}');
    await mkdir(join(root, "subdirectory"));
    await symlink(file, join(root, "linked.json"));
    const listing = await listEngineSources("codex-auth", root);
    expect(listing.entries).toHaveLength(2);
    expect(JSON.stringify(listing)).not.toContain("SOURCE_PRIVATE_MARKER");
    expect(selectEngineSource("codex-auth", file)).toEqual({ kind: "codex-auth", path: file });
    expect(() => selectEngineSource("codex-auth", join(root, "linked.json"))).toThrow();
    await writeFile(join(root, "invalid.json"), Buffer.from([255]));
    expect(() => selectEngineSource("codex-auth", join(root, "invalid.json"))).toThrow();
    expect(() => selectEngineSource("codex-auth", "relative.json")).toThrow();
    await expect(listEngineSources("codex-auth", root, "untrusted-cursor")).rejects.toMatchObject({ statusCode: 409 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
