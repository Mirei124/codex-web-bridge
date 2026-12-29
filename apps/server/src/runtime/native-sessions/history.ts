import type { NativeManagementChange } from "@cwb/runtime-core";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { parse } from "smol-toml";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  ClaudeNativeHistory,
  claudeNativeHistoryHome,
  readClaudeNativeDefaults,
  type ClaudeSkillCandidate,
} from "@cwb/claude-runtime";
import {
  CodexHistoryIndexMismatch,
  CodexNativeHistory,
  type CodexNativeUpdate,
  type CodexSkillCandidate,
} from "@cwb/codex-runtime";
import {
  nativeHistoryId,
  NativeSkillUnavailable,
  type NativeHistoryReader,
  type NativeHistoryImageReceiver,
  type NativeHistorySummary,
  type NativeSessionEngine,
  type NativeSessionSource,
  type NativeSessionCacheTarget,
  type NativeModelPreferences,
  type NativeSkillChoice,
} from "@cwb/runtime-core";
import { selectRuntimeDirectory } from "../directories.js";
import { RuntimeServiceError } from "../service-errors.js";
import { inside } from "../workspaces/files.js";
import { claudeOccupancy } from "./occupancy.js";
import { watchNativeHistory, type NativeHistoryChange, type NativeIndexObservation } from "./watch.js";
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
export interface NativeConfiguration extends NativeModelPreferences {
  endpointFingerprint?: string;
}

function endpointFingerprint(
  engine: NativeSessionEngine,
  endpoint: { selected: string; address: unknown; region?: unknown; nativeDefault?: boolean },
) {
  let address: string | undefined;
  if (endpoint.address != null) {
    if (typeof endpoint.address !== "string") return;
    try {
      const parsed = new URL(endpoint.address);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
      // Authentication and request query values are independent from destination identity.
      address = `${parsed.origin}${parsed.pathname.replace(/\/$/, "")}`;
    } catch {
      return;
    }
  } else if (engine === "codex" && !endpoint.nativeDefault) {
    return;
  }
  const region = typeof endpoint.region === "string" ? endpoint.region : undefined;
  return hash([engine, endpoint.selected, address ?? "native-default", region]);
}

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

export type VerifiedNativeSkill =
  { engine: "codex"; choice: CodexSkillCandidate } | { engine: "claude"; choice: ClaudeSkillCandidate };

export class NativeHistoryService {
  private readonly observedCodexSkills = new Map<string, NativeSkillChoice[]>();
  private readonly observedClaudeSkills = new Map<string, readonly ClaudeSkillCandidate[]>();
  private readonly cursors = new Map<string, ListCursor>();
  constructor(
    private readonly options: {
      links: NativeSessionService;
      instanceId: string;
      managedRoots: readonly string[];
      executable(engine: NativeSessionEngine): string | undefined;
      managedNativeIds(engine: NativeSessionEngine): ReadonlySet<string>;
    },
  ) {}
  private async location(path: string, create: boolean): Promise<{ path: string; inode?: string }> {
    if (!directoryPath(path)) throw invalid("原生历史配置目录无效。");
    const canonicalize = async (candidate: string): Promise<string> =>
      realpath(candidate).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT" || candidate === dirname(candidate)) throw error;
        return join(await canonicalize(dirname(candidate)), basename(candidate));
      });
    const canonical = await this.io(() => canonicalize(resolve(path)));
    for (const managed of this.options.managedRoots) {
      const managedRoot = await this.io(() => canonicalize(resolve(managed)));
      if (inside(managedRoot, canonical)) throw changed("托管 Agent 目录不能用作原生会话来源。");
    }
    if (create) await this.io(() => mkdir(canonical, { recursive: true, mode: 0o700 }));
    const info = await this.io(() =>
      stat(canonical, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      }),
    );
    if (info && !info.isDirectory()) throw invalid("原生历史配置目录无效。");
    if (info) await this.io(() => access(canonical, constants.R_OK | constants.X_OK));
    return { path: canonical, inode: info && String(info.ino) };
  }
  private async codexIndex(root: string) {
    return this.io(async () => {
      const file = await readFile(join(root, "config.toml"), "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      const value = file === undefined ? undefined : parse(file).sqlite_home;
      if (value === undefined) return process.env.CODEX_SQLITE_HOME;
      if (typeof value !== "string" || !value || value.includes("\0")) throw invalid("原生 Codex 索引目录无效。");
      if (value === "~") return homedir();
      if (value.startsWith("~/")) return resolve(homedir(), `.${value.slice(1)}`);
      return resolve(root, value);
    });
  }
  private async environment(
    engine: NativeSessionEngine,
    create = false,
    cwd?: string,
  ): Promise<{
    source: NativeSessionSource;
    reader?: NativeHistoryReader;
    root?: string;
    indexRoot?: string;
    indexFingerprint?: string;
    executable: string;
  }> {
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
    const location = await this.location(configured, false);
    const customIndex = engine === "codex" ? await this.codexIndex(location.path) : undefined;
    const userIndex = customIndex === undefined ? undefined : await this.location(customIndex, false);
    const home = create && !location.inode ? await this.location(configured, true) : location;
    const root = home.inode ? home.path : undefined;
    const sourceIdentity = [engine, home.path, home.inode ?? null];
    if (userIndex && userIndex.path !== home.path) sourceIdentity.push(userIndex.path);
    let index = userIndex;
    const baseEnv = { PATH: process.env.PATH, HOME: homedir(), CODEX_HOME: root, CODEX_SQLITE_HOME: userIndex?.path };
    if (engine === "codex" && root && cwd && (await this.hasProjectConfiguration(cwd, root))) {
      // A neutral process asks Codex to resolve trust and its configuration layers for this directory.
      // It never starts from the candidate project or uses the candidate index to resolve configuration.
      const neutral = resolve(root, "/");
      if (await this.hasProjectConfiguration(neutral, root)) throw changed("无法安全核对原生 Codex 项目配置。");
      const resolver = new CodexNativeHistory({ executable, home: root, cwd: neutral, environment: baseEnv });
      const selected = await this.io(() => resolver.readIndexHome(cwd)).catch(() => {
        throw changed("无法核对原生 Codex 项目的索引来源。");
      });
      if (selected !== undefined && selected !== null) {
        if (!directoryPath(selected)) throw changed("无法核对原生 Codex 项目的索引目录。");
        index = await this.location(selected, false);
      }
    }
    const indexRoot = engine === "codex" ? (index?.path ?? root) : undefined;
    if (index && index.path !== home.path && !index.inode) {
      if (!create) throw changed("原生 Codex 索引目录不可用。");
      await this.location(index.path, true);
    }
    const source = {
      engine,
      deviceId: this.options.links.deviceId,
      environmentId: hash(sourceIdentity),
    };
    const reader: NativeHistoryReader | undefined = !root
      ? undefined
      : engine === "codex"
        ? new CodexNativeHistory({
            executable,
            home: root,
            cwd: cwd ?? resolve(root, "/"),
            indexRoot,
            environment: { ...baseEnv, CODEX_SQLITE_HOME: indexRoot },
          })
        : new ClaudeNativeHistory(root, home.inode);
    return { source, reader, root, indexRoot, indexFingerprint: indexRoot && hash(indexRoot), executable };
  }
  private async hasProjectConfiguration(cwd: string, nativeRoot: string) {
    for (let directory = cwd; ; directory = dirname(directory)) {
      if (
        join(directory, ".codex") !== nativeRoot &&
        (await this.io(() =>
          lstat(join(directory, ".codex", "config.toml")).then(
            () => true,
            (error: NodeJS.ErrnoException) => {
              if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
              throw error;
            },
          ),
        ))
      )
        return true;
      if (directory === dirname(directory)) return false;
    }
  }

  async executionEnvironment(engine: NativeSessionEngine, create: boolean, cwd?: string) {
    const current = await this.environment(engine, create, cwd);
    if (!current.root) throw new RuntimeServiceError("原生引擎配置目录不可用。", 409);
    return {
      source: current.source,
      executable: current.executable,
      ...(current.indexRoot ? { indexRoot: current.indexRoot } : {}),
      ...(current.indexFingerprint ? { indexFingerprint: current.indexFingerprint } : {}),
      root: current.root,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("CWB_"))),
        HOME: homedir(),
        ...(engine === "codex"
          ? { CODEX_HOME: current.root, CODEX_SQLITE_HOME: current.indexRoot }
          : { CLAUDE_CONFIG_DIR: current.root }),
      },
    };
  }

  private async io<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof RuntimeServiceError) throw error;
      if (error instanceof CodexHistoryIndexMismatch)
        throw changed("无法从当前 Codex 索引核实原生会话历史，请核对原来的索引配置。");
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
    const { source, reader, indexFingerprint } = await this.environment(engine, false, cwd);
    const needle = query.trim().toLowerCase();
    const binding = hash([sourceKey(source), cwd, needle, archived, limit, indexFingerprint]);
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
    const claudePages =
      reader instanceof ClaudeNativeHistory
        ? (() => {
            const canRead = (nativeId: string) => !managed.has(nativeId) && !seen.has(nativeId);
            const visible = (nativeId: string) => {
              const associationId = associations.get(nativeId);
              return canRead(nativeId) && (!associationId || !this.options.links.isArchived(associationId));
            };
            return reader.discoveryPages(needle, needle ? visible : canRead, visible);
          })()
        : undefined;
    let next = current ? current.next : undefined;
    let more = !current || !!next;
    for (let step = 0; more && pending.length < limit && step < 8; step++) {
      const previous = next;
      const page = await this.io(() => {
        const input = { cwd, archived, cursor: next, limit: 40 };
        return claudePages ? claudePages(input) : reader.list(input);
      });
      next = page.nextCursor;
      more = !!next;
      if (next) {
        if (positions.has(next) && !("budgetReached" in page && next === previous))
          throw changed("原生会话列表页未推进，请重新查询。");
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
      if ("budgetReached" in page) break;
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

  private async verified(
    { source, nativeId, cwd }: Target,
    strict = false,
    associationId?: string,
    receiveImage?: NativeHistoryImageReceiver,
  ) {
    if (!fields(source, ["deviceId", "engine", "environmentId"]) || !nativeHistoryId(nativeId) || !directoryPath(cwd))
      throw invalid("原生会话读取目标无效。");
    if (source.engine === "codex" && (await selectRuntimeDirectory(cwd)).path !== cwd)
      throw changed("原生会话工作目录已变化。");
    const current = await this.environment(source.engine, false, cwd);
    if (source.deviceId !== current.source.deviceId || source.environmentId !== current.source.environmentId)
      throw changed("原生会话已不属于当前执行环境。");
    const existing = strict ? undefined : this.options.links.list(source).find((link) => link.nativeId === nativeId);
    if (associationId || existing)
      this.options.links.checkIndex(source, associationId ?? existing!.id, current.indexFingerprint);
    const raw =
      current.reader && !this.options.managedNativeIds(source.engine).has(nativeId)
        ? await this.io(() => current.reader!.read(nativeId, cwd, strict, receiveImage))
        : undefined;
    if (!raw || raw.session.cwd !== cwd || raw.session.nativeId !== nativeId)
      throw new RuntimeServiceError("当前目录的原生会话不存在或元数据无法核实。", 404);
    if (associationId)
      this.options.links.checkIndex(source, associationId, current.indexFingerprint, raw.turns.length > 0);
    return { ...raw, ...(current.indexFingerprint ? { indexFingerprint: current.indexFingerprint } : {}) };
  }
  /** The cache supplies only an association identity; the reader takes its target from the ledger. */
  readAssociated({ source, associationId }: NativeSessionCacheTarget, receiveImage?: NativeHistoryImageReceiver) {
    const { nativeId, cwd } = this.options.links.read(source, associationId);
    return this.verified({ source, nativeId, cwd }, true, associationId, receiveImage);
  }

  async readDefaults(source: NativeSessionSource, cwd: string, provider?: string): Promise<NativeConfiguration> {
    const current = await this.environment(source.engine, false, cwd);
    if (hash(sourceKey(current.source)) !== hash(sourceKey(source))) throw changed("原生会话已不属于当前执行环境。");
    const codex = current.reader instanceof CodexNativeHistory ? current.reader : undefined;
    if (source.engine === "codex" && !codex) throw changed("原生 Codex 配置目录不可用。");
    const { endpoint, ...defaults } = codex
      ? await this.io(() => codex.readDefaults(cwd, provider))
      : await this.io(() => readClaudeNativeDefaults(cwd));
    return { ...defaults, endpointFingerprint: endpointFingerprint(source.engine, endpoint) };
  }

  observeClaudeSkills(associationId: string, skills: readonly ClaudeSkillCandidate[]) {
    this.observedClaudeSkills.delete(associationId);
    if (this.observedClaudeSkills.size >= 128)
      this.observedClaudeSkills.delete(this.observedClaudeSkills.keys().next().value!);
    this.observedClaudeSkills.set(associationId, skills.slice(0, 300));
  }

  cachedSkills(target: NativeSessionCacheTarget): NativeSkillChoice[] | undefined {
    const association = this.options.links.read(target.source, target.associationId);
    if (association.engine === "codex") return this.observedCodexSkills.get(association.id);
    return this.observedClaudeSkills
      .get(association.id)
      ?.map((choice) => this.skillChoice(association.id, { engine: "claude", choice }));
  }

  releaseSkills(associationId: string) {
    this.observedClaudeSkills.delete(associationId);
    this.observedCodexSkills.delete(associationId);
  }

  async skills(target: NativeSessionCacheTarget): Promise<NativeSkillChoice[] | undefined> {
    if (target.source.engine === "claude") return this.cachedSkills(target);
    const skills = (await this.codexSkills(target))
      .slice(0, 300)
      .map((choice) => this.skillChoice(target.associationId, { engine: "codex", choice }));
    this.options.links.read(target.source, target.associationId);
    this.observedCodexSkills.delete(target.associationId);
    if (this.observedCodexSkills.size >= 128)
      this.observedCodexSkills.delete(this.observedCodexSkills.keys().next().value!);
    this.observedCodexSkills.set(target.associationId, skills);
    return skills;
  }

  async resolveSkill(target: NativeSessionCacheTarget, skillId: string): Promise<VerifiedNativeSkill> {
    const link = this.options.links.read(target.source, target.associationId);
    const candidates: VerifiedNativeSkill[] =
      link.engine === "codex"
        ? (await this.codexSkills(target)).map((choice) => ({ engine: "codex", choice }))
        : (this.observedClaudeSkills.get(link.id) ?? []).map((choice) => ({ engine: "claude", choice }));
    const matches = candidates.filter((candidate) => this.skillChoice(link.id, candidate).id === skillId);
    if (matches.length !== 1) throw new NativeSkillUnavailable();
    return matches[0]!;
  }

  private skillChoice(associationId: string, skill: VerifiedNativeSkill): NativeSkillChoice {
    const { name, scope } = skill.choice;
    const id = hash([
      associationId,
      skill.engine,
      name,
      scope,
      skill.engine === "codex" ? [skill.choice.path, skill.choice.stamp] : null,
    ]);
    return { id, name, scope, via: "native" };
  }

  private async codexSkills(target: NativeSessionCacheTarget) {
    const link = this.options.links.read(target.source, target.associationId);
    const reader = await this.codexReader(target.source, link.cwd, link.id);
    return this.io(() => reader.skills(link.cwd));
  }

  async codexMcp(target: NativeSessionCacheTarget) {
    const link = this.options.links.read(target.source, target.associationId);
    const reader = await this.codexReader(target.source, link.cwd, link.id);
    return this.io(() => reader.mcpNames(link.cwd));
  }

  private async codexReader(source: NativeSessionSource, cwd: string, associationId: string) {
    if (source.engine !== "codex") throw invalid("需要原生 Codex 来源。");
    const current = await this.environment("codex", false, cwd);
    if (hash(sourceKey(current.source)) !== hash(sourceKey(source)) || !(current.reader instanceof CodexNativeHistory))
      throw changed("当前原生来源不再可用。");
    this.options.links.checkIndex(source, associationId, current.indexFingerprint);
    return current.reader;
  }

  async compactCodex(target: NativeSessionCacheTarget, verify: () => Promise<void>, signal: AbortSignal) {
    const { reader, input } = await this.codexWriteTarget(target);
    return reader.compact(input, verify, signal);
  }

  async updateCodexSettings(target: NativeSessionCacheTarget, change: CodexNativeUpdate, verify: () => Promise<void>) {
    const { reader, input } = await this.codexWriteTarget(target);
    return reader.updateSettings({ ...input, change }, async () => {
      if ((await selectRuntimeDirectory(input.cwd)).path !== input.cwd) throw changed("原生工作目录已改变。");
      await verify();
    });
  }

  private async codexWriteTarget(target: NativeSessionCacheTarget, allowArchived = false) {
    const link = this.options.links.read(target.source, target.associationId);
    const environment = await this.executionEnvironment("codex", false, link.cwd);
    if (hash(sourceKey(environment.source)) !== hash(sourceKey(target.source)))
      throw changed("原生会话已不属于当前执行环境。");
    this.options.links.checkIndex(target.source, link.id, environment.indexFingerprint);
    const records = await this.readAssociated(target);
    if (records.indexFingerprint !== environment.indexFingerprint)
      throw changed("原生 Codex 索引来源已变化，请恢复原配置后重新读取。");
    if (!records.session.provider || (!allowArchived && records.session.archived))
      throw changed("不能确认原生会话当前 Provider 或状态。");
    const reader = new CodexNativeHistory({
      executable: environment.executable,
      home: environment.root,
      cwd: link.cwd,
      indexRoot: environment.indexRoot,
      environment: environment.env,
    });
    return { reader, input: { nativeId: link.nativeId, cwd: link.cwd, provider: records.session.provider } };
  }

  async manage(target: NativeSessionCacheTarget, change: NativeManagementChange, verify: () => Promise<void>) {
    if (target.source.engine === "codex") {
      const { reader, input } = await this.codexWriteTarget(target, true);
      return reader.manage({ ...input, change }, verify);
    }
    const link = this.options.links.read(target.source, target.associationId);
    const current = await this.environment(link.engine, false, link.cwd);
    if (current.source.environmentId !== link.environmentId || !current.reader) throw changed("当前原生来源不再可用。");
    const reader = current.reader;
    if (reader instanceof ClaudeNativeHistory && change.type === "rename")
      return this.io(() => reader.rename(link.nativeId, link.cwd, change.title, verify));
    throw changed("当前引擎不支持这项原生操作。");
  }

  async occupancy({ source, associationId }: NativeSessionCacheTarget, ownedPid?: number) {
    const association = this.options.links.read(source, associationId);
    if (source.engine === "codex") return "available" as const;
    const current = await this.environment(source.engine);
    if (!current.root || current.source.environmentId !== source.environmentId) throw changed("当前原生来源不再可用。");
    return claudeOccupancy(current.root, association.nativeId, ownedPid);
  }

  async watchAssociated(
    { source, associationId }: NativeSessionCacheTarget,
    changed: (kind: NativeHistoryChange) => void,
    lost: () => void,
    path?: string,
    recover = false,
    indexObservation?: NativeIndexObservation,
  ) {
    const association = this.options.links.read(source, associationId);
    const current = await this.environment(source.engine, false, association.cwd);
    if (!current.root || current.source.environmentId !== source.environmentId)
      throw new RuntimeServiceError("当前原生来源不再可用。", 409);
    this.options.links.checkIndex(source, associationId, current.indexFingerprint);
    return watchNativeHistory(
      current.root,
      association,
      path,
      changed,
      lost,
      current.indexRoot,
      recover,
      indexObservation,
    );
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
      turns: turns.slice(start, end).map(({ items }) => ({
        items: items.map((item) => {
          if (item.kind === "tool") return item;
          const { embeddedImages: _, ...preview } = item;
          return preview;
        }),
      })),
      ...(start
        ? { before: `${start}.${hash([sourceKey(source), nativeId, cwd, start, turns.slice(0, start)])}` }
        : {}),
    };
  }
  async associate(input: Target & { requestId: string; projectId: string | null }) {
    if (!fields(input, ["source", "nativeId", "cwd", "requestId", "projectId"])) throw invalid("原生关联字段无效。");
    const { source, nativeId, cwd, requestId, projectId } = input;
    const { session, nativePreferences, indexFingerprint } = await this.verified({ source, nativeId, cwd });
    const alreadyLinked = this.options.links.list(source).some((entry) => entry.nativeId === nativeId);
    const defaults = alreadyLinked
      ? undefined
      : await this.readDefaults(source, cwd, session.provider).catch(() => undefined);
    const proof = await this.options.links.confirmDiscovered({
      ...source,
      nativeId: session.nativeId,
      cwd: session.cwd,
      instanceId: this.options.instanceId,
      kind: "top-level",
      indexFingerprint,
    });
    const { endpointFingerprint, ...defaultPreferences } = defaults ?? {};
    return this.options.links.associate(
      { source, requestId, projectId, proof },
      {
        defaults: defaults ? defaultPreferences : undefined,
        session: nativePreferences,
        endpointFingerprint,
      },
    );
  }
}
