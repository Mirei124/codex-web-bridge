import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, chmod, access, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { shellQuote } from "@cwb/remote-runtime";
import { WorkspaceGit, unsupportedReadonlyGitMessage } from "./git.js";
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-safe-git-")),
    cwd = join(root, "work"),
    bin = join(root, "bin");
  await mkdir(cwd);
  await mkdir(bin);
  const reader = new WorkspaceGit();
  cleanups.push(async () => {
    reader.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, cwd, bin, reader, scope: { conversationId: "c", cwd, root: cwd, scopeId: "0".repeat(64) } };
}
// POSIX wrappers model old Git parser/environment behavior; they are not historical Git binaries.
describe.skipIf(process.platform === "win32")("Git readonly capability enforcement", () => {
  it("rejects an unsupported global safety flag before a repository command can run", async () => {
    const f = await setup(),
      marker = join(f.root, "inspected");
    await writeFile(
      join(f.bin, "git"),
      '#!/bin/sh\nfor arg in "$@"; do\nif [ "$arg" = "--no-lazy-fetch" ]; then printf "unknown option: --no-lazy-fetch\\n" >&2; exit 129; fi\ndone\nprintf inspected > "$CWB_UNSAFE_GIT_COMMAND"\nexit 0\n',
    );
    await chmod(join(f.bin, "git"), 0o700);
    vi.stubEnv("PATH", f.bin + delimiter + process.env.PATH);
    vi.stubEnv("CWB_UNSAFE_GIT_COMMAND", marker);
    await expect(f.reader.status(f.scope)).rejects.toMatchObject({
      statusCode: 422,
      message: unsupportedReadonlyGitMessage,
    });
    await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("never invokes a promisor helper or fetches missing objects even when the environment guard is ignored", async () => {
    const f = await setup(),
      gitPath = execFileSync("which", ["git"], { encoding: "utf8" }).trim(),
      origin = join(f.root, "origin.git"),
      partial = join(f.root, "partial"),
      marker = join(f.root, "upload-pack-called");
    const git = (...args: string[]) =>
      execFileSync(gitPath, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      }).trim();
    git("init", "-q", f.cwd);
    await writeFile(join(f.cwd, "hello.txt"), "promisor fixture\n");
    git("-C", f.cwd, "add", ".");
    git("-C", f.cwd, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Initial");
    git("clone", "--bare", "--quiet", f.cwd, origin);
    git("-C", origin, "config", "uploadpack.allowFilter", "true");
    git("clone", "--filter=blob:none", "--no-checkout", "--quiet", pathToFileURL(origin).href, partial);
    const head = git("-C", partial, "rev-parse", "HEAD"),
      blob = git("-C", f.cwd, "rev-parse", "HEAD:hello.txt");
    expect(() => git("--no-lazy-fetch", "-C", partial, "cat-file", "-e", blob)).toThrow();
    const uploadPack = join(f.root, "owned-upload-pack");
    await writeFile(
      uploadPack,
      `#!/bin/sh\nprintf called > "$CWB_PROMISOR_CANARY"\nexec ${shellQuote(gitPath)} upload-pack "$@"\n`,
    );
    await chmod(uploadPack, 0o700);
    git("-C", partial, "config", "remote.origin.uploadpack", uploadPack);
    await writeFile(join(f.bin, "git"), `#!/bin/sh\nunset GIT_NO_LAZY_FETCH\nexec ${shellQuote(gitPath)} "$@"\n`);
    await chmod(join(f.bin, "git"), 0o700);
    vi.stubEnv("PATH", f.bin + delimiter + process.env.PATH);
    vi.stubEnv("CWB_PROMISOR_CANARY", marker);
    await expect(
      f.reader.diff({ ...f.scope, cwd: partial, root: partial }, "hello.txt", "commit", head),
    ).rejects.toMatchObject({ statusCode: 422 });
    await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });
    expect(() => git("--no-lazy-fetch", "-C", partial, "cat-file", "-e", blob)).toThrow();
  });
});
