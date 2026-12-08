import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, rename, chmod } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import type { Conversation } from "@cwb/runtime-core";
import { WorkspaceService } from "./service.js";
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-workspace-test-")),
    cwd = join(root, "workspace");
  await mkdir(cwd);
  let conversation = { id: "c", agentId: "a", cwd } as Conversation;
  const service = new WorkspaceService(() => [conversation]);
  cleanups.push(async () => {
    await service.close();
    await rm(root, { recursive: true, force: true });
  });
  return {
    root,
    cwd,
    service,
    set: (value: Conversation) => {
      conversation = value;
    },
    conversation,
    scope: await service.scope("c"),
  };
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    },
  })
    .toString()
    .trim();
async function repository(cwd: string) {
  git(cwd, "init", "-q");
  await writeFile(join(cwd, "first.txt"), "old\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "First");
  return git(cwd, "rev-parse", "HEAD");
}
describe("conversation scoped readonly workspace", () => {
  it("reads native filenames and paginates while binding cursors to directory and scope", async () => {
    const f = await setup();
    await writeFile(join(f.cwd, "tab\tline\n.txt"), "中文\n");
    await mkdir(join(f.cwd, "nested"));
    for (let i = 0; i < 205; i++) await writeFile(join(f.cwd, `file-${String(i).padStart(3, "0")}`), "");
    const first = await f.service.tree("c", f.scope.scopeId);
    expect(first.entries).toHaveLength(200);
    expect(first.cursor).toBeTruthy();
    const second = await f.service.tree("c", f.scope.scopeId, "", first.cursor);
    expect(second.entries.map((e) => e.name)).toContain("tab\tline\n.txt");
    expect(await f.service.file("c", f.scope.scopeId, "tab\tline\n.txt")).toMatchObject({
      kind: "text",
      text: "中文\n",
    });
    await expect(f.service.tree("c", f.scope.scopeId, "nested", first.cursor)).rejects.toMatchObject({
      statusCode: 409,
    });
    await writeFile(join(f.cwd, "new"), "");
    await expect(f.service.tree("c", f.scope.scopeId, "", first.cursor)).rejects.toMatchObject({ statusCode: 409 });
  });
  it("rejects traversal, outside symlinks, special files, invalid UTF8, SVG and oversized input", async () => {
    const f = await setup();
    await writeFile(join(f.root, "outside"), "private");
    await symlink(join(f.root, "outside"), join(f.cwd, "escape"));
    for (const path of ["../outside", "/etc/passwd", "nested/../outside"])
      await expect(f.service.file("c", f.scope.scopeId, path)).rejects.toMatchObject({ statusCode: 400 });
    await expect(f.service.file("c", f.scope.scopeId, "escape")).rejects.toMatchObject({ statusCode: 403 });
    await writeFile(join(f.cwd, "bad"), Buffer.from([255, 254]));
    await expect(f.service.file("c", f.scope.scopeId, "bad")).rejects.toMatchObject({ statusCode: 415 });
    await writeFile(join(f.cwd, "active.svg"), "<svg/>");
    await expect(f.service.file("c", f.scope.scopeId, "active.svg")).rejects.toMatchObject({ statusCode: 415 });
    await writeFile(join(f.cwd, "big"), Buffer.alloc(2_097_153));
    await expect(f.service.file("c", f.scope.scopeId, "big")).rejects.toMatchObject({ statusCode: 413 });
    execFileSync("mkfifo", [join(f.cwd, "pipe")]);
    await expect(f.service.file("c", f.scope.scopeId, "pipe")).rejects.toMatchObject({ statusCode: 415 });
  });
  it("uses positive image formats within the remote JSON response limit", async () => {
    const f = await setup();
    await writeFile(
      join(f.cwd, "image"),
      Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(2_097_144)]),
    );
    const result = await f.service.file("c", f.scope.scopeId, "image");
    expect(result).toMatchObject({ kind: "image", mimeType: "image/png" });
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(4_194_304);
  });
  it("rejects old scopes after directory switches/root replacement and seals before draining", async () => {
    const f = await setup();
    await mkdir(join(f.root, "other"));
    f.set({ ...f.conversation, cwd: join(f.root, "other") });
    await expect(f.service.tree("c", f.scope.scopeId)).rejects.toMatchObject({ statusCode: 409 });
    f.set(f.conversation);
    await rename(f.cwd, join(f.root, "previous"));
    await mkdir(f.cwd);
    await expect(f.service.tree("c", f.scope.scopeId)).rejects.toMatchObject({ statusCode: 409 });
    await f.service.close();
    await expect(f.service.scope("c")).rejects.toMatchObject({ statusCode: 503 });
  });
  it("compares raw working/index/HEAD without executing repository filters, fsmonitor or signature programs", async () => {
    const f = await setup(),
      first = await repository(f.cwd),
      canary = join(f.root, "must-not-exist");
    for (const [key, value] of [
      ["filter.evil.clean", `touch '${canary}'; cat`],
      ["filter.evil.process", `touch '${canary}'`],
      ["core.fsmonitor", `touch '${canary}'`],
      ["gpg.program", `touch '${canary}'`],
      ["log.showSignature", "true"],
    ])
      git(f.cwd, "config", key, value);
    await writeFile(join(f.cwd, ".gitattributes"), "* filter=evil\n");
    await writeFile(join(f.cwd, "first.txt"), "new\n");
    const before = await readFile(join(f.cwd, ".git/index"));
    const status = await f.service.status("c", f.scope.scopeId);
    expect(status.changes).toContainEqual({
      path: "first.txt",
      staged: undefined,
      working: "modified",
      warning: undefined,
    });
    const working = await f.service.diff("c", f.scope.scopeId, "first.txt", "working");
    expect(working.text).toContain("-old\n+new");
    const history = await f.service.history("c", f.scope.scopeId);
    expect(history.commits[0]).toMatchObject({ id: first, subject: "First" });
    expect((await f.service.commit("c", f.scope.scopeId, first)).changes).toContainEqual({
      path: "first.txt",
      kind: "added",
    });
    await expect(readFile(canary)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(f.cwd, ".git/index"))).toEqual(before);
  });
  it("handles staged additions/deletions/renames and literal tabs/newlines/leading dashes", async () => {
    const f = await setup();
    await repository(f.cwd);
    await rename(join(f.cwd, "first.txt"), join(f.cwd, "-renamed\tline\n.txt"));
    await writeFile(join(f.cwd, "untracked"), "untracked");
    git(f.cwd, "add", "-A");
    await writeFile(join(f.cwd, "untracked"), "changed");
    const status = await f.service.status("c", f.scope.scopeId);
    expect(status.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "first.txt", staged: "deleted" }),
        expect.objectContaining({ path: "-renamed\tline\n.txt", staged: "added" }),
        expect.objectContaining({ path: "untracked", staged: "added", working: "modified" }),
      ]),
    );
    expect((await f.service.diff("c", f.scope.scopeId, "-renamed\tline\n.txt", "staged")).text).toContain("+old");
    expect((await f.service.diff("c", f.scope.scopeId, "first.txt", "staged")).text).toContain("-old");
  });
  it("limits parent repository history/commit/blob views to conversation cwd and detects nested repositories", async () => {
    const f = await setup();
    await repository(f.cwd);
    await mkdir(join(f.cwd, "sub"));
    await writeFile(join(f.cwd, "sub", "inside"), "inside");
    git(f.cwd, "add", ".");
    git(f.cwd, "commit", "-qm", "Subtree");
    f.set({ ...f.conversation, cwd: join(f.cwd, "sub") });
    const scope = await f.service.scope("c");
    const history = await f.service.history("c", scope.scopeId);
    expect(history.commits.map((c) => c.subject)).toEqual(["Subtree"]);
    expect(history).toMatchObject({
      repositoryRoot: f.cwd,
      scope: { cwd: join(f.cwd, "sub"), root: join(f.cwd, "sub") },
    });
    expect(await f.service.status("c", scope.scopeId)).toMatchObject({
      repositoryRoot: f.cwd,
      scope: { root: join(f.cwd, "sub") },
    });
    const commit = await f.service.commit("c", scope.scopeId, history.commits[0].id);
    expect(commit.changes).toEqual([{ path: "inside", kind: "added" }]);
    expect((await f.service.diff("c", scope.scopeId, "first.txt", "commit", history.commits[0].id)).text).toBe("");
    await repository(join(f.cwd, "sub"));
    expect((await f.service.history("c", scope.scopeId)).commits[0].subject).toBe("First");
  });
  it("shows both directories of a repository without widening file or arbitrary diff reads after a project move", async () => {
    const f = await setup();
    const first = await repository(f.cwd);
    const left = join(f.cwd, "left"),
      right = join(f.cwd, "right");
    await mkdir(left);
    await mkdir(right);
    await writeFile(join(left, "empty"), "");
    await writeFile(join(right, "tracked"), "base\n");
    await writeFile(join(f.cwd, ".gitignore"), "ignored\n");
    git(f.cwd, "add", ".");
    git(f.cwd, "commit", "-qm", "Both directories");
    await writeFile(join(right, "tracked"), "staged\n");
    git(f.cwd, "add", "right/tracked");
    await writeFile(join(right, "tracked"), "working\n");
    await writeFile(join(right, "new"), "new\n");
    await writeFile(join(left, "ignored"), "left ignored");
    await writeFile(join(right, "ignored"), "right ignored");
    await writeFile(join(f.root, "outside"), "outside");
    await symlink(join(f.root, "outside"), join(right, "escape"));
    await symlink(join(f.cwd, ".git", "config"), join(right, "metadata-link"));
    const leftConversation = { ...f.conversation, cwd: left, projectId: "original" };
    f.set(leftConversation);
    const scope = await f.service.scope("c");
    f.set({ ...leftConversation, projectId: "moved" });
    expect(await f.service.scope("c")).toEqual(scope);
    expect((await f.service.tree("c", scope.scopeId)).entries.map((entry) => entry.name)).toEqual(["empty", "ignored"]);
    expect(await f.service.file("c", scope.scopeId, "empty")).toMatchObject({ text: "" });
    await expect(f.service.file("c", scope.scopeId, "../right/tracked")).rejects.toMatchObject({ statusCode: 400 });
    expect((await f.service.status("c", scope.scopeId, "conversation")).changes).toEqual([]);
    expect(await f.service.status("c", scope.scopeId, "repository")).toMatchObject({
      scope,
      repositoryRoot: f.cwd,
      changes: expect.arrayContaining([
        expect.objectContaining({ path: "right/tracked", staged: "modified", working: "modified" }),
        expect.objectContaining({ path: "right/new", untracked: true }),
      ]),
    });
    const diff = (path: string, kind: "working" | "staged" | "commit" = "working", commit?: string) =>
      f.service.diff("c", scope.scopeId, path, kind, commit, "repository");
    expect((await diff("right/tracked", "staged")).text).toContain("-base\n+staged");
    expect((await diff("right/tracked")).text).toContain("-staged\n+working");
    expect((await diff("right/new")).text).toContain("+new");
    await expect(diff("right/ignored")).rejects.toMatchObject({ statusCode: 404 });
    await expect(diff("left/empty")).rejects.toMatchObject({ statusCode: 404 });
    await expect(diff(".git/config")).rejects.toMatchObject({ statusCode: 403 });
    await expect(diff("../outside")).rejects.toMatchObject({ statusCode: 400 });
    await expect(diff("right/escape")).rejects.toMatchObject({ statusCode: 403 });
    await expect(diff("right/metadata-link")).rejects.toMatchObject({ statusCode: 415 });
    const history = await f.service.history("c", scope.scopeId, 0, "repository");
    expect(history.commits.map((entry) => entry.subject)).toEqual(["Both directories", "First"]);
    expect((await diff("first.txt", "commit", first)).text).toContain("+old");
    await expect(diff("right/tracked", "commit", first)).rejects.toMatchObject({ statusCode: 404 });
    expect((await f.service.commit("c", scope.scopeId, history.commits[0]!.id, "repository")).changes).toContainEqual({
      path: "right/tracked",
      kind: "added",
    });
    f.set({ ...leftConversation, cwd: right });
    const rightScope = await f.service.scope("c");
    expect(rightScope.scopeId).not.toBe(scope.scopeId);
    expect(await f.service.file("c", rightScope.scopeId, "ignored")).toMatchObject({ text: "right ignored" });
    await expect(f.service.tree("c", scope.scopeId)).rejects.toMatchObject({ statusCode: 409 });
  });
  it("supports unborn repositories and does not invent Git availability for plain folders", async () => {
    const f = await setup();
    expect((await f.service.status("c", f.scope.scopeId)).available).toBe(false);
    git(f.cwd, "init", "-q");
    await writeFile(join(f.cwd, "new"), "new");
    git(f.cwd, "add", "new");
    expect((await f.service.status("c", f.scope.scopeId)).changes).toEqual([
      { path: "new", staged: "added", working: undefined, warning: undefined },
    ]);
    expect((await f.service.history("c", f.scope.scopeId)).commits).toEqual([]);
  });
  it("reports executable-only changes and binary/missing/oversized working files without claiming a complete comparison", async () => {
    const f = await setup();
    await repository(f.cwd);
    await chmod(join(f.cwd, "first.txt"), 0o755);
    expect((await f.service.status("c", f.scope.scopeId)).changes).toContainEqual(
      expect.objectContaining({ path: "first.txt", working: "type-changed" }),
    );
    expect((await f.service.diff("c", f.scope.scopeId, "first.txt", "working")).diagnostic).toContain(
      "100644 → 100755",
    );
    await writeFile(join(f.cwd, "first.txt"), Buffer.from([0, 1, 2]));
    expect((await f.service.diff("c", f.scope.scopeId, "first.txt", "working")).binary).toBe(true);
    await writeFile(join(f.cwd, "first.txt"), Buffer.alloc(2_097_153));
    expect(await f.service.status("c", f.scope.scopeId)).toMatchObject({
      partial: true,
      changes: [expect.objectContaining({ path: "first.txt", working: "unverified" })],
    });
    await rm(join(f.cwd, "first.txt"));
    expect((await f.service.status("c", f.scope.scopeId)).changes).toContainEqual(
      expect.objectContaining({ path: "first.txt", working: "deleted" }),
    );
  });
  it("preserves conflict stages and does not execute filters for unmerged index entries", async () => {
    const f = await setup();
    await repository(f.cwd);
    const originalBranch = git(f.cwd, "branch", "--show-current");
    git(f.cwd, "checkout", "-qb", "other");
    await writeFile(join(f.cwd, "first.txt"), "other\n");
    git(f.cwd, "commit", "-am", "Other");
    git(f.cwd, "checkout", "-q", originalBranch);
    await writeFile(join(f.cwd, "first.txt"), "main\n");
    git(f.cwd, "commit", "-am", "Main");
    expect(() => git(f.cwd, "merge", "other")).toThrow();
    expect((await f.service.status("c", f.scope.scopeId)).changes).toContainEqual(
      expect.objectContaining({ path: "first.txt", staged: "conflict", working: "unverified" }),
    );
    await expect(f.service.diff("c", f.scope.scopeId, "first.txt", "staged")).rejects.toMatchObject({
      statusCode: 415,
    });
  });
  it("invalidates an old scope even when an explicit cwd switch returns to the same directory", async () => {
    const f = await setup();
    f.service.invalidate("c");
    f.service.invalidate("c");
    await expect(f.service.tree("c", f.scope.scopeId)).rejects.toMatchObject({ statusCode: 409 });
    expect((await f.service.scope("c")).scopeId).not.toBe(f.scope.scopeId);
  });
  it("supports SHA-256 object repositories without reporting clean raw files as modified", async () => {
    const f = await setup();
    git(f.cwd, "init", "-q", "--object-format=sha256");
    await writeFile(join(f.cwd, "sha.txt"), "sha256\n");
    git(f.cwd, "add", ".");
    git(f.cwd, "commit", "-qm", "SHA256");
    const status = await f.service.status("c", f.scope.scopeId);
    expect(status.head).toHaveLength(64);
    expect(status.changes).toEqual([]);
    await writeFile(join(f.cwd, "sha.txt"), "changed\n");
    expect((await f.service.diff("c", f.scope.scopeId, "sha.txt", "working")).text).toContain("-sha256\n+changed");
  });
});
