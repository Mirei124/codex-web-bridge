import { it, expect, vi } from "vitest";
import { mkdtemp, writeFile, mkdir, symlink, rm } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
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

vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), homedir: vi.fn() }));
it("uses the execution user's purpose directory only for an implicit initial listing", async () => {
  const home = await mkdtemp(join(tmpdir(), "cwb-source-default-"));
  vi.mocked(homedir).mockReturnValue(home);
  try {
    expect((await listEngineSources("codex-config")).path).toBe(home);
    await mkdir(join(home, ".codex"));
    await mkdir(join(home, ".claude"));
    await writeFile(join(home, ".codex", "auth.json"), "SOURCE_PRIVATE_MARKER");
    for (const kind of ["codex-config", "codex-auth", "codex-mcp"] as const) {
      const listing = await listEngineSources(kind);
      expect(listing.path).toBe(join(home, ".codex"));
      expect(JSON.stringify(listing)).not.toContain("SOURCE_PRIVATE_MARKER");
    }
    expect((await listEngineSources("claude-config")).path).toBe(join(home, ".claude"));
    expect((await listEngineSources("claude-mcp")).path).toBe(home);
    expect((await listEngineSources("codex-auth", home)).path).toBe(home);
    await expect(listEngineSources("codex-auth", join(home, "missing"))).rejects.toMatchObject({ statusCode: 422 });
    await expect(listEngineSources("codex-auth", undefined, "stale-page")).rejects.toMatchObject({ statusCode: 409 });
    await rm(join(home, ".claude"), { recursive: true });
    await writeFile(join(home, ".claude"), "not a directory");
    expect((await listEngineSources("claude-config")).path).toBe(home);
  } finally {
    vi.mocked(homedir).mockReset();
    await rm(home, { recursive: true, force: true });
  }
});
