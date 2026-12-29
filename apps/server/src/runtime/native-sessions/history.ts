import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { ClaudeNativeHistory, claudeNativeHistoryHome } from "@cwb/claude-runtime";
import { CodexNativeHistory } from "@cwb/codex-runtime";
import {
  nativeHistoryId,
  type NativeHistoryReader,
  type NativeHistorySummary,
  type NativeSessionEngine,
  type NativeSessionSource,
  type NativeSessionCacheTarget,
} from "@cwb/runtime-core";
import { selectRuntimeDirectory } from "../directories.js";
import { RuntimeServiceError } from "../service-errors.js";
import { inside } from "../workspaces/files.js";
import { watchNativeHistory, type NativeHistoryChange } from "./watch.js";
import type { NativeSessionService } from "./service.js";

interface ListInput {
  engine: NativeSessionEngine;
  query?: string;
  cwd?: string;
  archived?: boolean;
  limit?: number;
  cursor?: string;
}
interface Target {
  source: NativeSessionSource;
  nativeId: string;
  cwd: string;
}
interface ListCursor {
  binding: string;
  next?: string;
  pending: readonly NativeHistorySummary[];
  positions: ReadonlySet<string>;
  seen: ReadonlySet<string>;
  expiresAt: number;
}
const invalid = (message: string) => new RuntimeServiceError(message, 400);
const changed = (message: string) => new RuntimeServiceError(message, 409);
const sourceKey = ({ deviceId, engine, environmentId }: NativeSessionSource) => [deviceId, engine, environmentId];
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const directoryPath = (value: unknown): value is string =>
  typeof value === "string" && isAbsolute(value) && value.length <= 4096 && !/[\0\r\n]/.test(value);
const fields = (value: unknown, keys: readonly string[]) =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => keys.includes(key));
const unavailable = new Set(["EACCES", "EPERM"]);

export class NativeHistoryService {
  private readonly cursors = new Map<string, ListCursor>();
  constructor(
    private readonly options: {
      links: NativeSessionService;
      instanceId: string;
      cwd: string;
      managedRoots: readonly string[];
      executable(engine: NativeSessionEngine): string | undefined;
      managedNativeIds(engine: NativeSessionEngine): ReadonlySet<string>;
    },
  ) {}
  private async environment(engine: NativeSessionEngine) {
    if (engine !== "codex" && engine !== "claude") throw invalid("原生会话引擎无效。");
    const executable = this.options.executable(engine);
    if (
      !executable ||
      !isAbsolute(executable) ||
      !(await stat(executable).then(
        (value) => value.isFile(),
        () => false,
      )) ||
      !(await access(executable, constants.X_OK).then(
        () => true,
        () => false,
      ))
    )
      throw new RuntimeServiceError("当前设备未安装可用的原生 CLI。", 503);
    const configured =
      engine === "codex" ? (process.env.CODEX_HOME ?? join(homedir(), ".codex")) : claudeNativeHistoryHome();
    if (!directoryPath(configured)) throw invalid("原生历史配置目录无效。");
    const canonical = await this.io(() =>
      realpath(configured).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return;
        throw error;
      }),
    );
    const root = canonical ?? resolve(configured);
    for (const managed of this.options.managedRoots) {
      const managedRoot = await realpath(managed).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return resolve(managed);
        throw error;
      });
      if (inside(managedRoot, root)) throw changed("托管 Agent 目录不能用作原生会话来源。");
    }
    if (canonical) await this.io(() => access(canonical, constants.R_OK | constants.X_OK));
    const info = canonical && (await this.io(() => stat(canonical, { bigint: true })));
    if (info && !info.isDirectory()) throw invalid("原生历史配置目录无效。");
    const source = {
      engine,
      deviceId: this.options.links.deviceId,
      environmentId: hash([engine, root, info ? String(info.ino) : null]),
    };
    const reader: NativeHistoryReader | undefined = !canonical
      ? undefined
      : engine === "codex"
        ? new CodexNativeHistory({
            executable,
            home: root,
            cwd: this.options.cwd,
            environment: { PATH: process.env.PATH, HOME: homedir(), CODEX_HOME: root },
          })
        : new ClaudeNativeHistory(root);
    return { source, reader, root: canonical };
  }
  private async io<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof RuntimeServiceError) throw error;
      if (unavailable.has((error as NodeJS.ErrnoException)?.code ?? ""))
        throw new RuntimeServiceError("当前服务没有读取原生历史的权限。", 403);
      throw new RuntimeServiceError("无法从原生引擎读取历史，请核对当前来源。", 422);
    }
  }

  async list(input: ListInput) {
    if (!fields(input, ["engine", "query", "cwd", "archived", "limit", "cursor"]))
      throw invalid("原生会话查询字段无效。");
    const { engine, query = "", limit = 20, cursor, archived = false } = input;
    if (
      typeof query !== "string" ||
      query.length > 240 ||
      /\0/.test(query) ||
      typeof archived !== "boolean" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 40 ||
      (input.cwd !== undefined && !directoryPath(input.cwd)) ||
      (cursor !== undefined && !nativeHistoryId(cursor))
    )
      throw invalid("原生会话查询参数无效。");
    const cwd = input.cwd === undefined ? undefined : (await selectRuntimeDirectory(input.cwd)).path;
    const { source, reader } = await this.environment(engine);
    const needle = query.trim().toLowerCase();
    const binding = hash([sourceKey(source), cwd, needle, archived, limit]);
    const current = cursor && this.cursors.get(cursor);
    if (cursor && (!current || current.expiresAt < Date.now() || current.binding !== binding))
      throw changed("原生会话列表游标已失效，请重新查询。");
    const entries: Array<NativeHistorySummary & { associationId?: string }> = [];
    if (!reader) return { source, entries };
    const seen = new Set(current ? current.seen : []);
    const positions = new Set(current ? current.positions : []);
    const pending = current ? [...current.pending] : [];
    const associations = new Map(this.options.links.list(source).map(({ nativeId, id }) => [nativeId, id]));
    const managed = this.options.managedNativeIds(engine);
    let next = current ? current.next : undefined;
    let more = !current || !!next;
    for (let step = 0; more && pending.length < limit && step < 8; step++) {
      const page = await this.io(() => reader.list({ cwd, archived, cursor: next, limit: 40 }));
      next = page.nextCursor;
      more = !!next;
      if (next) {
        if (positions.has(next)) throw changed("原生会话列表页未推进，请重新查询。");
        positions.add(next);
      }
      for (const entry of page.entries) {
        if (
          seen.has(entry.nativeId) ||
          managed.has(entry.nativeId) ||
          (cwd && entry.cwd !== cwd) ||
          entry.archived !== archived ||
          (needle && ![entry.title, entry.firstPrompt, entry.cwd].some((value) => value.toLowerCase().includes(needle)))
        )
          continue;
        seen.add(entry.nativeId);
        pending.push(entry);
      }
    }
    for (const entry of pending.splice(0, limit)) {
      if (managed.has(entry.nativeId)) continue;
      const associationId = associations.get(entry.nativeId);
      entries.push({ ...entry, ...(associationId ? { associationId } : {}) });
    }
    if (!next && !pending.length) return { source, entries };
    const nextCursor = randomUUID();
    // Opaque upstream cursors and lightweight summaries are kept only for recent queries.
    if (this.cursors.size >= 64) this.cursors.delete(this.cursors.keys().next().value!);
    this.cursors.set(nextCursor, { binding, next, pending, positions, seen, expiresAt: Date.now() + 5 * 60_000 });
    return { source, entries, nextCursor };
  }

  private async verified({ source, nativeId, cwd }: Target, strict = false) {
    if (!fields(source, ["deviceId", "engine", "environmentId"]) || !nativeHistoryId(nativeId) || !directoryPath(cwd))
      throw invalid("原生会话读取目标无效。");
    const current = await this.environment(source.engine);
    if (source.deviceId !== current.source.deviceId || source.environmentId !== current.source.environmentId)
      throw changed("原生会话已不属于当前执行环境。");
    const raw =
      current.reader && !this.options.managedNativeIds(source.engine).has(nativeId)
        ? await this.io(() => current.reader!.read(nativeId, cwd, strict))
        : undefined;
    if (!raw || raw.session.cwd !== cwd || raw.session.nativeId !== nativeId)
      throw new RuntimeServiceError("当前目录的原生会话不存在或元数据无法核实。", 404);
    return raw;
  }
  /** The cache supplies only an association identity; the reader takes its target from the ledger. */
  readAssociated({ source, associationId }: NativeSessionCacheTarget) {
    const { nativeId, cwd } = this.options.links.read(source, associationId);
    return this.verified({ source, nativeId, cwd }, true);
  }

  async watchAssociated(
    { source, associationId }: NativeSessionCacheTarget,
    changed: (kind: NativeHistoryChange) => void,
    lost: () => void,
    path?: string,
  ) {
    const association = this.options.links.read(source, associationId);
    const current = await this.environment(source.engine);
    if (!current.root || current.source.environmentId !== source.environmentId)
      throw new RuntimeServiceError("当前原生来源不再可用。", 409);
    return watchNativeHistory(current.root, association, path, changed, lost);
  }

  async preview(input: Target & { before?: string }) {
    if (!fields(input, ["source", "nativeId", "cwd", "before"])) throw invalid("原生历史预览字段无效。");
    const { source, nativeId, cwd, before } = input;
    const token =
      before === undefined
        ? undefined
        : typeof before === "string" && /^\d{1,8}\.[a-f0-9]{64}$/.test(before)
          ? before.split(".")
          : null;
    if (token === null) throw invalid("原生历史游标无效。");
    const { session, turns } = await this.verified({ source, nativeId, cwd });
    const end = token ? Number(token[0]) : turns.length;
    if (
      token &&
      (end < 1 || end > turns.length || token[1] !== hash([sourceKey(source), nativeId, cwd, end, turns.slice(0, end)]))
    )
      throw changed("原生历史已改变，请重新预览。");
    const start = Math.max(0, end - 10);
    return {
      source,
      session,
      turns: turns.slice(start, end),
      ...(start
        ? { before: `${start}.${hash([sourceKey(source), nativeId, cwd, start, turns.slice(0, start)])}` }
        : {}),
    };
  }
  async associate(input: Target & { requestId: string; projectId: string | null }) {
    if (!fields(input, ["source", "nativeId", "cwd", "requestId", "projectId"])) throw invalid("原生关联字段无效。");
    const { source, nativeId, cwd, requestId, projectId } = input;
    const { session } = await this.verified({ source, nativeId, cwd });
    const proof = await this.options.links.confirmDiscovered({
      ...source,
      nativeId: session.nativeId,
      cwd: session.cwd,
      instanceId: this.options.instanceId,
      kind: "top-level",
    });
    return this.options.links.associate({ source, requestId, projectId, proof });
  }
}
