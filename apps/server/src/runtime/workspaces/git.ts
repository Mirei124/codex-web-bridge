import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import type {
  WorkspaceScope,
  WorkspaceGitChangeKind,
  WorkspaceGitStatus,
  WorkspaceGitScope,
  WorkspaceGitHistory,
  WorkspaceGitCommit,
  WorkspaceGitDiff,
} from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
import { decodeText, readWorkspaceSnapshot, textLimit, workspacePath, inside } from "./files.js";
export const unsupportedReadonlyGitMessage = "Git 不支持安全只读模式，请升级 Git 后重试。";
const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
interface Entry {
  oid: string;
  mode: string;
  conflict?: boolean;
}
interface Repository {
  root: string;
  prefix: string;
  head?: string;
  algorithm: "sha1" | "sha256";
  metadata: string[];
}
const nullPath = process.platform === "win32" ? "NUL" : "/dev/null";
/** Never ask Git to inspect working files: clean/process attributes can execute programs even with --no-textconv. */
class GitReadError extends RuntimeServiceError {
  constructor(readonly detail: string) {
    super("Git 读取失败；仓库或对象可能不可用。", 422);
  }
}
export class WorkspaceGit {
  private readonly controller = new AbortController();
  close() {
    this.controller.abort();
  }
  private async run(cwd: string, args: string[], allowed = [0], isolated = false): Promise<Buffer> {
    if (this.controller.signal.aborted) throw new RuntimeServiceError("工作区已关闭。", 503);
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_")),
    );
    Object.assign(env, {
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: nullPath,
      GIT_ATTR_NOSYSTEM: "1",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_PAGER: "cat",
      LC_ALL: "C",
      GIT_CEILING_DIRECTORIES: cwd,
    });
    if (isolated) Object.assign(env, { GIT_DIR: join(cwd, "no-repository"), GIT_WORK_TREE: cwd });
    return new Promise((resolve, reject) => {
      const child = spawn(
        "git",
        [
          "--no-pager",
          "--no-optional-locks",
          "--no-lazy-fetch",
          "--literal-pathspecs",
          "-c",
          "core.fsmonitor=false",
          "-c",
          `core.attributesFile=${nullPath}`,
          "-c",
          "log.showSignature=false",
          ...args,
        ],
        { cwd, env, stdio: ["ignore", "pipe", "pipe"], signal: this.controller.signal },
      );
      const parts: Buffer[] = [];
      let size = 0,
        failure: RuntimeServiceError | undefined;
      const fail = (message: string, status = 422) => {
        if (!failure) {
          failure = new RuntimeServiceError(message, status);
          child.kill("SIGKILL");
        }
      };
      const timer = setTimeout(() => fail("Git 读取超时。", 504), 5000);
      child.stdout.on("data", (part: Buffer) => {
        size += part.length;
        if (size > 2_097_152) fail("Git 结果过大，请缩小工作目录。", 413);
        else parts.push(part);
      });
      let errorBytes = 0;
      const errors: Buffer[] = [];
      child.stderr.on("data", (part: Buffer) => {
        errorBytes += part.length;
        if (errorBytes <= 65536) errors.push(part);
        if (errorBytes > 65536) fail("Git 错误输出过多。", 413);
      });
      child.on("error", () => fail("Git 不可用或读取已取消。", 503));
      child.on("close", (code) => {
        clearTimeout(timer);
        if (failure) reject(failure);
        else if (!allowed.includes(code ?? -1)) {
          const detail = Buffer.concat(errors).toString("utf8");
          reject(
            /^unknown option: --no-lazy-fetch(?:\r?\n|$)/.test(detail)
              ? new RuntimeServiceError(unsupportedReadonlyGitMessage, 422)
              : new GitReadError(detail),
          );
        } else resolve(Buffer.concat(parts));
      });
    });
  }
  private async repository(
    scope: Pick<WorkspaceScope, "root">,
    gitScope?: WorkspaceGitScope,
  ): Promise<Repository | undefined> {
    let root: string;
    try {
      root = (await this.run(scope.root, ["rev-parse", "--show-toplevel"])).toString("utf8").replace(/\r?\n$/, "");
    } catch (error) {
      // Distinguish an ordinary non-repository from missing Git, abort, timeout, or inaccessible repository.
      if (!(error instanceof GitReadError) || !error.detail.startsWith("fatal: not a git repository")) throw error;
      return undefined;
    }
    const prefix = relative(root, scope.root).split(sep).join("/");
    if (prefix === ".." || prefix.startsWith("../")) throw new RuntimeServiceError("Git 仓库不包含工作目录。", 409);
    const algorithm = (await this.run(root, ["rev-parse", "--show-object-format"])).toString().trim();
    if (algorithm !== "sha1" && algorithm !== "sha256") throw new RuntimeServiceError("不支持此仓库对象格式。", 415);
    const head =
      (await this.run(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], [0, 1])).toString().trim() ||
      undefined;
    if (head && !oidPattern.test(head)) throw new RuntimeServiceError("Git 返回了无效对象。", 422);
    const metadata = await Promise.all(
      ["--absolute-git-dir", "--git-common-dir"].map(async (flag) =>
        resolve(root, (await this.run(root, ["rev-parse", flag])).toString("utf8").replace(/\r?\n$/, "")),
      ),
    );
    return { root, prefix: gitScope === "repository" ? "" : prefix, head, algorithm, metadata };
  }
  private required(repo: Repository | undefined): Repository {
    if (!repo) throw new RuntimeServiceError("当前工作目录不在 Git 仓库内。", 422);
    return repo;
  }
  private pathspec(repo: Repository) {
    return repo.prefix ? ["--", `${repo.prefix}/`] : ["--", "."];
  }
  private gitPath(name: string) {
    workspacePath(name);
    if (name.split("/").some((part) => part.replace(/[. ]+$/, "").toLowerCase() === ".git"))
      throw new RuntimeServiceError("Git 元数据不支持差异预览。", 403);
    return name;
  }
  private scopedName(repo: Repository, name: string): string | undefined {
    if (name.endsWith("/") || repo.metadata.some((dir) => inside(dir, resolve(repo.root, name)))) return;
    if (repo.prefix) {
      if (!name.startsWith(`${repo.prefix}/`)) return;
      name = name.slice(repo.prefix.length + 1);
    }
    return this.gitPath(name);
  }
  private records(bytes: Buffer): string[] {
    let decoded: string;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new RuntimeServiceError("Git 文件名不是 UTF-8，无法显示。", 415);
    }
    return decoded.split("\0").filter(Boolean);
  }
  private async index(repo: Repository): Promise<Map<string, Entry>> {
    const entries = new Map<string, Entry>();
    for (const row of this.records(await this.run(repo.root, ["ls-files", "--stage", "-z", ...this.pathspec(repo)]))) {
      const tab = row.indexOf("\t"),
        metadata = row.slice(0, tab).split(" "),
        path = this.scopedName(repo, row.slice(tab + 1));
      if (tab < 0 || !oidPattern.test(metadata[1] ?? "") || !/^[0-3]$/.test(metadata[2] ?? ""))
        throw new RuntimeServiceError("Git 索引格式无效。", 422);
      if (path)
        entries.set(path, {
          mode: metadata[0],
          oid: metadata[1],
          conflict: metadata[2] !== "0" || entries.get(path)?.conflict,
        });
    }
    return entries;
  }
  private async tree(repo: Repository, commit?: string): Promise<Map<string, Entry>> {
    const entries = new Map<string, Entry>();
    if (!commit) return entries;
    for (const row of this.records(
      await this.run(repo.root, ["ls-tree", "-r", "-z", commit, ...this.pathspec(repo)]),
    )) {
      const tab = row.indexOf("\t"),
        metadata = row.slice(0, tab).split(" "),
        path = this.scopedName(repo, row.slice(tab + 1));
      if (tab < 0 || !oidPattern.test(metadata[2] ?? "")) throw new RuntimeServiceError("Git 树格式无效。", 422);
      if (path) entries.set(path, { mode: metadata[0], oid: metadata[2] });
    }
    return entries;
  }
  private change(before?: Entry, after?: Entry): WorkspaceGitChangeKind | undefined {
    if (after?.conflict) return "conflict";
    if (!before) return after ? "added" : undefined;
    if (!after) return "deleted";
    if (before.mode !== after.mode) return "type-changed";
    return before.oid !== after.oid ? "modified" : undefined;
  }
  async status(scope: WorkspaceScope, gitScope?: WorkspaceGitScope): Promise<WorkspaceGitStatus> {
    const repo = await this.repository(scope, gitScope),
      base: WorkspaceGitStatus = {
        scope,
        available: !!repo,
        comparison: "raw",
        changes: [],
        partial: false,
        diagnostics: [],
      };
    if (!repo) return base;
    const worktree = gitScope === "repository" ? { ...scope, root: repo.root } : scope;
    base.repositoryRoot = repo.root;
    base.head = repo.head;
    base.branch =
      (await this.run(repo.root, ["symbolic-ref", "--quiet", "--short", "HEAD"], [0, 1])).toString().trim() ||
      undefined;
    const index = await this.index(repo),
      tree = await this.tree(repo, repo.head);
    let budget = 33_554_432,
      count = 0;
    for (const path of new Set([...tree.keys(), ...index.keys()])) {
      if (++count > 2000) {
        base.partial = true;
        base.diagnostics.push("已达到 2000 个跟踪文件的扫描上限。");
        break;
      }
      const entry = index.get(path),
        staged = this.change(tree.get(path), entry);
      let working: WorkspaceGitChangeKind | undefined, warning: string | undefined;
      if (entry) {
        if (entry.conflict || !["100644", "100755"].includes(entry.mode)) {
          working = "unverified";
          warning = "冲突、符号链接及子模块不做工作区原文比较。";
        } else if (budget <= 0) {
          working = "unverified";
          base.partial = true;
          warning = "已达到 32 MiB 原文扫描预算。";
        } else {
          try {
            const { bytes, mode } = await readWorkspaceSnapshot(worktree, path, Math.min(2_097_152, budget), false);
            budget -= bytes.length;
            const hash = createHash(repo.algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
            if (process.platform !== "win32" && (mode & 0o100 ? "100755" : "100644") !== entry.mode)
              working = "type-changed";
            else if (hash !== entry.oid) working = "modified";
          } catch (error) {
            const info = await lstat(join(worktree.root, path)).catch(() => undefined);
            if (!info) working = "deleted";
            else {
              working = "unverified";
              warning = error instanceof RuntimeServiceError ? error.message : "文件不可读取。";
            }
          }
        }
      }
      if (working === "unverified") base.partial = true;
      if (staged || working) base.changes.push({ path, staged, working, warning });
    }
    const others = this.records(
      await this.run(repo.root, ["ls-files", "--others", "--exclude-standard", "-z", ...this.pathspec(repo)]),
    );
    for (const raw of others) {
      if (++count > 2000) {
        base.partial = true;
        if (!base.diagnostics.length) base.diagnostics.push("已达到 2000 个文件的扫描上限。");
        break;
      }
      const path = this.scopedName(repo, raw);
      if (path) base.changes.push({ path, working: "added", untracked: true });
    }
    base.changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    await this.stable(repo, index);
    return base;
  }
  private async stable(repo: Repository, index?: Map<string, Entry>) {
    const current = await this.repository({ root: repo.root });
    if (
      current?.head !== repo.head ||
      (index && JSON.stringify([...(await this.index(repo))]) !== JSON.stringify([...index]))
    )
      throw new RuntimeServiceError("Git 引用或索引读取期间已变化。", 409);
  }
  async history(scope: WorkspaceScope, offset = 0, gitScope?: WorkspaceGitScope): Promise<WorkspaceGitHistory> {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000)
      throw new RuntimeServiceError("历史分页无效。", 400);
    const repo = await this.repository(scope, gitScope);
    if (!repo?.head) return { scope, repositoryRoot: repo?.root, commits: [], offset, hasMore: false };
    const bytes = await this.run(repo.root, [
      "log",
      "--no-show-signature",
      "--no-notes",
      "--no-use-mailmap",
      "--no-color",
      "-z",
      "--format=%H%x00%P%x00%an%x00%at%x00%s",
      "-31",
      `--skip=${offset}`,
      repo.head,
      ...(repo.prefix ? this.pathspec(repo) : []),
    ]);
    let fields: string[];
    try {
      fields = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split("\0");
    } catch {
      throw new RuntimeServiceError("Git 历史不是 UTF-8，无法显示。", 415);
    }
    const commits: WorkspaceGitHistory["commits"] = [];
    for (let i = 0; i + 4 < fields.length; i += 5) {
      const [id, parents, author, time, subject] = fields.slice(i, i + 5);
      if (
        !oidPattern.test(id) ||
        !Number.isSafeInteger(Number(time)) ||
        (parents && !parents.split(" ").every((value) => oidPattern.test(value)))
      )
        throw new RuntimeServiceError("Git 历史格式无效。", 422);
      commits.push({ id, parents: parents ? parents.split(" ") : [], author, timestamp: Number(time), subject });
    }
    return { scope, repositoryRoot: repo.root, commits: commits.slice(0, 30), offset, hasMore: commits.length > 30 };
  }
  private async commitObjects(repo: Repository, commit: string, gitScope?: WorkspaceGitScope) {
    if (!oidPattern.test(commit)) throw new RuntimeServiceError("提交必须为完整对象 ID。", 400);
    if (gitScope === "repository") {
      if (!repo.head) throw new RuntimeServiceError("当前分支没有此提交。", 404);
      const base = await this.run(repo.root, ["merge-base", commit, repo.head], [0, 1]);
      if (base.toString().trim() !== commit) throw new RuntimeServiceError("当前分支没有此提交。", 404);
    }
    const metadata = (
      await this.run(repo.root, ["show", "--no-show-signature", "--no-notes", "--no-patch", "--format=%H %P", commit])
    )
      .toString()
      .trim()
      .split(" ");
    if (metadata[0] !== commit || metadata.slice(1).some((id) => !oidPattern.test(id)))
      throw new RuntimeServiceError("提交不可用。", 422);
    return {
      firstParent: metadata[1],
      before: await this.tree(repo, metadata[1]),
      after: await this.tree(repo, commit),
    };
  }
  async commit(scope: WorkspaceScope, commit: string, gitScope?: WorkspaceGitScope): Promise<WorkspaceGitCommit> {
    const repo = this.required(await this.repository(scope, gitScope)),
      objects = await this.commitObjects(repo, commit, gitScope),
      changes: WorkspaceGitCommit["changes"] = [];
    for (const path of new Set([...objects.before.keys(), ...objects.after.keys()])) {
      const kind = this.change(objects.before.get(path), objects.after.get(path));
      if (kind) changes.push({ path, kind });
    }
    return { scope, commit, firstParent: objects.firstParent, changes };
  }
  private async blob(repo: Repository, entry?: Entry): Promise<Buffer> {
    if (!entry) return Buffer.alloc(0);
    if (entry.conflict || !["100644", "100755"].includes(entry.mode))
      throw new RuntimeServiceError("此条目不支持文本差异预览。", 415);
    const size = Number((await this.run(repo.root, ["cat-file", "-s", entry.oid])).toString().trim());
    if (!Number.isSafeInteger(size) || size > textLimit)
      throw new RuntimeServiceError("对象超过 1 MiB 差异预览限制。", 413);
    return this.run(repo.root, ["cat-file", "blob", entry.oid]);
  }
  async diff(
    scope: WorkspaceScope,
    path: string,
    kind: WorkspaceGitDiff["kind"],
    commit?: string,
    gitScope?: WorkspaceGitScope,
  ): Promise<WorkspaceGitDiff> {
    this.gitPath(path);
    const repo = this.required(await this.repository(scope, gitScope));
    const worktree = gitScope === "repository" ? { ...scope, root: repo.root } : scope;
    if (repo.metadata.some((dir) => inside(dir, resolve(worktree.root, path))))
      throw new RuntimeServiceError("Git 元数据不支持差异预览。", 403);
    let before: Buffer, after: Buffer;
    let diagnostic: string | undefined;
    const modes = (before?: Entry, after?: Entry) => {
      if (before && after && before.mode !== after.mode)
        diagnostic = `文件模式已变化（${before.mode} → ${after.mode}）。`;
    };
    const index = await this.index(repo);
    if (kind === "commit") {
      if (!commit) throw new RuntimeServiceError("缺少提交对象 ID。", 400);
      const objects = await this.commitObjects(repo, commit, gitScope);
      if (gitScope && !this.change(objects.before.get(path), objects.after.get(path)))
        throw new RuntimeServiceError("此路径不在所选提交的变更中。", 404);
      before = await this.blob(repo, objects.before.get(path));
      after = await this.blob(repo, objects.after.get(path));
      modes(objects.before.get(path), objects.after.get(path));
    } else if (kind === "staged") {
      const original = (await this.tree(repo, repo.head)).get(path);
      if (gitScope && !this.change(original, index.get(path)))
        throw new RuntimeServiceError("此路径没有已暂存变更。", 404);
      before = await this.blob(repo, original);
      after = await this.blob(repo, index.get(path));
      modes(original, index.get(path));
    } else if (kind === "working") {
      if (!index.has(path)) {
        const name = repo.prefix ? `${repo.prefix}/${path}` : path;
        const untracked = this.records(
          await this.run(repo.root, ["ls-files", "--others", "--exclude-standard", "-z", "--", name]),
        );
        if (!untracked.includes(name)) throw new RuntimeServiceError("此路径没有可显示的未暂存变更。", 404);
      }
      before = await this.blob(repo, index.get(path));
      if (await lstat(join(worktree.root, path)).catch(() => undefined)) {
        const snapshot = await readWorkspaceSnapshot(worktree, path, textLimit, false);
        after = snapshot.bytes;
        const beforeMode = index.get(path)?.mode,
          afterMode = snapshot.mode & 0o100 ? "100755" : "100644";
        if (process.platform !== "win32" && beforeMode && beforeMode !== afterMode)
          diagnostic = `执行权限已变化（${beforeMode} → ${afterMode}）。`;
      } else after = Buffer.alloc(0);
      if (
        gitScope &&
        index.has(path) &&
        after.equals(before) &&
        !diagnostic &&
        (await lstat(join(worktree.root, path)).catch(() => undefined))
      )
        throw new RuntimeServiceError("此路径没有可显示的未暂存变更。", 404);
    } else throw new RuntimeServiceError("差异类型无效。", 400);
    await this.stable(repo, index);
    const result: WorkspaceGitDiff = { scope, path, kind, commit, text: "", binary: false, diagnostic };
    try {
      decodeText(before);
      decodeText(after);
    } catch {
      return { ...result, binary: true, diagnostic: "二进制或非 UTF-8 文件不显示文本差异。" };
    }
    const temporary = await mkdtemp(join(tmpdir(), "cwb-readonly-diff-"));
    try {
      await writeFile(join(temporary, "before"), before, { mode: 0o600 });
      await writeFile(join(temporary, "after"), after, { mode: 0o600 });
      const output = await this.run(
        temporary,
        [
          "diff",
          "--no-index",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "--no-renames",
          "--text",
          "--",
          "before",
          "after",
        ],
        [0, 1],
        true,
      );
      if (output.length > textLimit) throw new RuntimeServiceError("差异超过 1 MiB 预览限制。", 413);
      return { ...result, text: output.toString("utf8") };
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
}
