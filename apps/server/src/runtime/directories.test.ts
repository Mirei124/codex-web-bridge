import { afterEach, it, expect } from "vitest";
import { mkdtemp, mkdir, rm, symlink, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listRuntimeDirectories, selectRuntimeDirectory } from "./directories.js";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
it("lists actual directories and symlinks without disclosing file contents and canonicalizes a selected directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-dirs-"));
  roots.push(root);
  await mkdir(join(root, "folder space"));
  await symlink(join(root, "folder space"), join(root, "linked"));
  await writeFile(join(root, "secret-file"), "not visible");
  const listing = await listRuntimeDirectories(root);
  expect(listing.entries.map((item) => item.name)).toEqual(["folder space", "linked"]);
  expect(listing.entries[1].symlink).toBe(true);
  expect(await selectRuntimeDirectory(join(root, "linked"))).toEqual({ path: join(root, "folder space") });
  await expect(selectRuntimeDirectory(join(root, "secret-file"))).rejects.toMatchObject({ statusCode: 422 });
  await expect(listRuntimeDirectories("relative")).rejects.toMatchObject({ statusCode: 400 });
});
it("pages directory names without duplicates and rejects a cursor after directory mutation", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-dir-page-"));
  roots.push(root);
  await Promise.all(Array.from({ length: 205 }, (_, n) => mkdir(join(root, `d-${String(n).padStart(3, "0")}`))));
  const first = await listRuntimeDirectories(root),
    second = await listRuntimeDirectories(root, first.cursor);
  expect(first.entries).toHaveLength(200);
  expect(second.entries).toHaveLength(5);
  expect(new Set([...first.entries, ...second.entries].map((entry) => entry.name)).size).toBe(205);
  await utimes(root, new Date(), new Date(Date.now() + 5000));
  await expect(listRuntimeDirectories(root, first.cursor)).rejects.toMatchObject({ statusCode: 409 });
});
