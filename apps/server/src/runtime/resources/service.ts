import type { RuntimeStorage } from "@cwb/storage/runtime";
import {
  maxAgentResources,
  type AgentResourceSelection,
  type AgentSetupResourceWarning,
  type NativeMcpServer,
  type NativeSkill,
  type ResourceVersion,
} from "@cwb/runtime-core";
import { McpTests } from "./mcp-test.js";
import { McpResourceStore } from "./mcp-store.js";
import { SkillResourceStore } from "./skill-store.js";
import { readSkillSource } from "./skill-source.js";
import { exceedsSkillStageLimits, SkillStager } from "./skill-stage.js";
import { NativeResourceDiscoveryService } from "./native-discovery.js";
import { NativeMcpImports } from "./native-imports.js";
import {
  mcpSecretValues,
  record,
  resolveMcpCommandSync,
  resourceId,
  ResourceError,
  type McpDefinition,
} from "./mcp-definition.js";

export class ResourceService {
  readonly store: McpResourceStore;
  readonly skills: SkillResourceStore;
  private readonly tests: McpTests;
  private readonly stages: SkillStager;
  private discovery?: NativeResourceDiscoveryService;
  private readonly imports: NativeMcpImports;
  constructor(
    directory: string,
    private readonly runtime: RuntimeStorage,
    private readonly assertWritable: () => void,
    private readonly write: <T>(operation: () => T) => T,
  ) {
    this.store = new McpResourceStore(directory);
    this.tests = new McpTests(directory);
    this.skills = new SkillResourceStore(directory);
    this.stages = new SkillStager(directory);
    this.imports = new NativeMcpImports(directory, this.store);
  }
  previewNativeMcp(input: unknown) {
    this.assertWritable();
    return this.imports.preview(input);
  }
  confirmNativeMcp(previewId: string) {
    this.assertWritable();
    return this.imports.confirm(previewId);
  }
  nativeMcpReceipt(previewId: string) {
    return this.imports.receipt(previewId);
  }
  nativeMcpRecords() {
    return this.imports.records();
  }
  initializeNative(home: string, environment: Readonly<NodeJS.ProcessEnv>) {
    this.assertWritable();
    const deleted = this.deletedResourceIds();
    if (deleted.size) for (const agent of this.runtime.agents()) this.normalizeResourceSelection(agent.id, deleted);
    this.discovery ??= new NativeResourceDiscoveryService(
      this.store.directory,
      home,
      environment,
      this.skills,
      this.store,
    );
    return this.discovery.refresh();
  }
  nativeDiscovery() {
    this.assertWritable();
    return this.discovery?.refresh() ?? { initialized: false, sources: [], items: [] };
  }
  restoreDiscoveredSkill(id: string) {
    this.assertWritable();
    if (!this.discovery) throw new ResourceError("此设备尚未初始化原生资源发现。", 409);
    this.discovery.restoreSkill(id);
    return { restored: true as const };
  }
  listSkills() {
    if (this.discovery) this.nativeDiscovery();
    return this.skills.list();
  }
  create(body: unknown) {
    this.assertWritable();
    if (!record(body)) throw new ResourceError("资源请求格式无效。");
    if (typeof body.id === "string" && this.skills.hasIdentity(body.id))
      throw new ResourceError("该资源 ID 已用于 Skill，不能用于 MCP。", 409);
    if (
      Object.keys(body).some(
        (key) => !["id", "name", "description", "transport", "command", "args", "env", "url", "headers"].includes(key),
      )
    )
      throw new ResourceError("资源请求包含当前不支持的字段。");
    this.checkUrl(body.url);
    return this.store.save({
      ...body,
      kind: "mcp",
      revision: 1,
      ...(body.transport === "stdio"
        ? { args: body.args ?? [], env: body.env ?? {} }
        : { headers: body.headers ?? {} }),
    } as McpDefinition);
  }
  edit(id: string, body: unknown) {
    this.assertWritable();
    if (!record(body) || !Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 1)
      throw new ResourceError("资源版本无效。");
    if (
      Object.keys(body).some(
        (key) => !["expectedRevision", "name", "description", "command", "args", "env", "url", "headers"].includes(key),
      )
    )
      throw new ResourceError("资源更新包含当前不支持的字段。");
    this.checkUrl(body.url);
    const previous = this.store.resolve(id, body.expectedRevision as number),
      { expectedRevision, ...changes } = body;
    const merge = (before: Record<string, string>, update: unknown) => {
      if (update === undefined) return before;
      if (!record(update)) throw new ResourceError("私密字段更新格式无效。");
      const result = { ...before };
      for (const [key, value] of Object.entries(update)) {
        if (value === null) delete result[key];
        else if (typeof value === "string")
          Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
        else throw new ResourceError("私密字段值必须是文本或 null。");
      }
      return result;
    };
    const value = {
      ...previous,
      ...changes,
      revision: (expectedRevision as number) + 1,
      ...(previous.transport === "stdio"
        ? { env: merge(previous.env, body.env) }
        : { headers: merge(previous.headers, body.headers) }),
    };
    return this.store.save(value as McpDefinition, expectedRevision as number);
  }
  mcpDetails(id: string): import("@cwb/runtime-core").McpResourceDetails {
    const resource = this.store.resolveLatest(id);
    return {
      id,
      revision: resource.revision,
      transport: resource.transport,
      ...(resource.transport === "stdio" ? { argumentCount: resource.args.length } : {}),
      lastTest: this.tests.read(id),
    };
  }
  testMcp(id: string, expectedRevision: number) {
    this.assertWritable();
    const configuration = this.store.resolveLatest(id);
    if (configuration.revision !== expectedRevision) throw new ResourceError("MCP 登记已变化，请重新读取后测试。", 409);
    return this.tests.run(configuration);
  }
  remove(id: string, expectedAgentIds?: readonly string[]): void {
    this.removeResource(id, this.store, "MCP", expectedAgentIds);
  }
  private deletedResourceIds() {
    return new Set([...this.skills.deletedIds(), ...this.store.deletedIds()]);
  }
  selection(agentId: string): AgentResourceSelection {
    if (!this.runtime.agents().some((agent) => agent.id === agentId)) throw new ResourceError("Agent 不存在。", 404);
    return this.normalizeResourceSelection(agentId);
  }
  private normalizeResourceSelection(agentId: string, deleted?: ReadonlySet<string>): AgentResourceSelection {
    const current = this.runtime.agentResources(agentId);
    if (!current.resourceIds.length) return current;
    const tombstones = deleted ?? this.deletedResourceIds();
    const resourceIds = current.resourceIds.filter((id) => !tombstones.has(id));
    if (resourceIds.length === current.resourceIds.length) return current;
    if (!this.write(() => this.runtime.saveAgentResources(agentId, current.revision, resourceIds)))
      throw new ResourceError("Agent 资源清单已变化，请重新读取。", 409);
    return { agentId, revision: current.revision + 1, resourceIds };
  }
  select(agentId: string, expectedRevision: number, ids: readonly string[]) {
    this.assertWritable();
    const previous = this.selection(agentId);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== previous.revision)
      throw new ResourceError("Agent 资源清单已变化，请重新读取后保存。", 409);
    this.validateSelection(ids);
    if (!this.write(() => this.runtime.saveAgentResources(agentId, expectedRevision, ids)))
      throw new ResourceError("Agent 资源清单已变化，请重新读取后保存。", 409);
    return this.selection(agentId);
  }
  validateSelection(ids: readonly string[]) {
    if (
      !Array.isArray(ids) ||
      ids.length > maxAgentResources ||
      !ids.every(resourceId) ||
      new Set(ids).size !== ids.length
    )
      throw new ResourceError("Agent 资源清单格式无效。");
    const known = new Set([...this.store.list(), ...this.skills.list()].map((item) => item.id));
    if (ids.some((id) => !known.has(id))) throw new ResourceError("选中的资源不存在。", 404);
    const names = new Set<string>();
    for (const id of ids)
      if (this.skills.hasIdentity(id)) {
        const name = readSkillSource(this.skills.resolve(id).sourceRoot).inspection.nativeName;
        if (names.has(name))
          throw new ResourceError("该 Agent 选择了重复的原生 Skill 名称，请保留一项或修改来源名称。", 409);
        names.add(name);
      }
  }
  initialAgentResources(): { ids: string[]; warning?: AgentSetupResourceWarning } {
    const warning: AgentSetupResourceWarning = { skippedSkills: 0, duplicateSkills: 0, skippedMcp: 0 };
    const groups = new Map<string, { id: string; bytes: number; entries: number }[]>();
    for (const skill of this.skills.list()) {
      try {
        const { nativeName, bytes, files, directories } = readSkillSource(skill.sourceRoot).inspection;
        const group = groups.get(nativeName) ?? [];
        group.push({ id: skill.id, bytes, entries: files.length + directories.length });
        groups.set(nativeName, group);
      } catch (failure) {
        if (!(failure instanceof ResourceError)) throw failure;
        warning.skippedSkills++;
      }
    }
    const ids: string[] = [];
    let bytes = 0,
      entries = 0;
    for (const group of groups.values()) {
      const [skill] = group;
      if (!skill || group.length !== 1) {
        warning.duplicateSkills += group.length;
        continue;
      }
      ids.push(skill.id);
      bytes += skill.bytes;
      entries += skill.entries;
    }
    for (const resource of this.store.currentDefinitions()) {
      if (resource.transport === "stdio") {
        try {
          resolveMcpCommandSync(resource.command, process.env.PATH ?? "");
        } catch (failure) {
          if (!(failure instanceof ResourceError)) throw failure;
          warning.skippedMcp++;
          continue;
        }
      }
      ids.push(resource.id);
    }
    if (ids.length > maxAgentResources) warning.limit = "tool-count";
    else if (exceedsSkillStageLimits(bytes, entries)) warning.limit = "skill-budget";
    return {
      ids: warning.limit ? [] : ids,
      ...(warning.skippedSkills || warning.duplicateSkills || warning.skippedMcp || warning.limit ? { warning } : {}),
    };
  }

  freeze(
    agentId: string,
    existing: readonly ResourceVersion[] | undefined,
    executionId: string,
  ): readonly ResourceVersion[] {
    if (existing !== undefined) {
      for (const ref of existing) {
        if (this.skills.hasIdentity(ref.id)) this.skills.resolve(ref.id, ref.revision);
        else this.store.resolve(ref.id, ref.revision);
      }
      this.nativeSkills(agentId, executionId, existing);
      return existing;
    }
    const ids = this.selection(agentId).resourceIds;
    const latest = new Map([...this.store.list(), ...this.skills.list()].map((item) => [item.id, item]));
    const refs = ids.map((id) => {
      const item = latest.get(id);
      if (!item) throw new ResourceError("Agent 已启用的资源不存在，未启动原生执行。", 422);
      return { id, revision: item.revision };
    });
    const staged = this.stages.prepare(
        agentId,
        executionId,
        refs.filter((ref) => this.skills.hasIdentity(ref.id)).map((ref) => this.skills.resolve(ref.id, ref.revision)),
      ),
      byId = new Map(staged.map((ref) => [ref.id, ref]));
    return refs.map((ref) => byId.get(ref.id) ?? ref);
  }
  native(refs: readonly ResourceVersion[]): Record<string, NativeMcpServer> {
    return Object.fromEntries(
      refs
        .filter((ref) => !this.skills.hasIdentity(ref.id))
        .map((ref) => {
          const item = this.store.resolve(ref.id, ref.revision);
          return [
            "r_" + item.id.replaceAll("-", ""),
            item.transport === "stdio"
              ? {
                  transport: "stdio",
                  command: resolveMcpCommandSync(item.command, process.env.PATH ?? ""),
                  args: item.args,
                  env: item.env,
                }
              : { transport: "http", url: item.url, headers: item.headers },
          ];
        }),
    );
  }
  secrets(refs?: readonly ResourceVersion[]): string[] {
    if (!refs) return this.store.secretValues();
    const values = refs
      .filter((ref) => !this.skills.hasIdentity(ref.id))
      .map((ref) => this.store.resolve(ref.id, ref.revision));
    return [...new Set(values.flatMap(mcpSecretValues))];
  }
  nativeSkills(agentId: string, executionId: string, refs: readonly ResourceVersion[]): readonly NativeSkill[] {
    const skills = refs.filter((ref) => this.skills.hasIdentity(ref.id));
    return skills.length ? this.stages.verify(agentId, executionId, skills) : [];
  }
  private checkUrl(url: unknown) {
    if (typeof url !== "string") return;
    try {
      if (new URL(url).search) throw new ResourceError("当前 MCP HTTP 地址暂不支持查询参数，请改用私密请求头认证。");
    } catch (error) {
      if (error instanceof ResourceError) throw error;
    }
  }
  createSkill(body: unknown) {
    this.assertWritable();
    if (
      !record(body) ||
      Object.keys(body).some((key) => !["id", "name", "sourceRoot"].includes(key)) ||
      typeof body.sourceRoot !== "string" ||
      !resourceId(body.id) ||
      typeof body.name !== "string" ||
      !body.name.trim() ||
      body.name.length > 200
    )
      throw new ResourceError("Skill 登记请求格式无效。");
    if (typeof body.id === "string" && this.store.hasIdentity(body.id))
      throw new ResourceError("该资源 ID 已用于 MCP，不能用于 Skill。", 409);
    if (this.skills.isDeleted(body.id)) throw new ResourceError("资源 ID 已删除，不能复用。", 410);
    const source = readSkillSource(body.sourceRoot).inspection;
    return this.skills.save({
      id: body.id as string,
      name: body.name as string,
      kind: "skill",
      revision: 1,
      sourceRoot: source.sourceRoot,
    });
  }
  editSkill(id: string, body: unknown) {
    this.assertWritable();
    if (
      !record(body) ||
      Object.keys(body).some((key) => !["expectedRevision", "name", "sourceRoot"].includes(key)) ||
      !Number.isSafeInteger(body.expectedRevision) ||
      (body.expectedRevision as number) < 1 ||
      typeof body.name !== "string" ||
      !body.name.trim() ||
      body.name.length > 200
    )
      throw new ResourceError("Skill 更新请求格式无效。");
    const previous = this.skills.resolve(id);
    if (previous.revision !== body.expectedRevision) throw new ResourceError("资源版本已变化，请重新读取后保存。", 409);
    const root = body.sourceRoot ?? previous.sourceRoot;
    if (typeof root !== "string") throw new ResourceError("Skill 来源目录格式无效。");
    const source = readSkillSource(root).inspection;
    return this.skills.save(
      {
        ...previous,
        name: body.name as string,
        revision: (body.expectedRevision as number) + 1,
        sourceRoot: source.sourceRoot,
      },
      body.expectedRevision as number,
    );
  }
  inspectSkill(id: string) {
    return readSkillSource(this.skills.resolve(id).sourceRoot).inspection;
  }
  removeSkill(id: string, expectedAgentIds?: readonly string[]): void {
    this.removeResource(id, this.skills, "Skill", expectedAgentIds);
  }
  private removeResource(
    id: string,
    store: SkillResourceStore | McpResourceStore,
    label: "Skill" | "MCP",
    expectedAgentIds?: readonly string[],
  ): void {
    this.assertWritable();
    if (label === "MCP" && this.tests.running(id)) throw new ResourceError("MCP 正在测试，请等待测试结束。", 409);
    if (expectedAgentIds === undefined) {
      store.remove(id, () => {
        if (this.runtime.resourceBound(id))
          throw new ResourceError(`${label} 仍被 Agent 引用，请先确认移除影响。`, 409);
        this.assertNoLiveResourceUse(id, label);
      });
      return;
    }
    const deleted = store.deletedIds().has(id);
    if (!deleted) {
      if (store instanceof SkillResourceStore) store.resolve(id);
      else store.resolveLatest(id);
    }
    const affected = this.runtime
      .agents()
      .filter((agent) => this.runtime.agentResources(agent.id).resourceIds.includes(id))
      .map((agent) => agent.id);
    if (deleted && !affected.length) return;
    if (affected.length !== expectedAgentIds.length || !affected.every((agentId) => expectedAgentIds.includes(agentId)))
      throw new ResourceError("受影响 Agent 已变化，请重新核对后删除。", 409);
    this.assertNoLiveResourceUse(id, label);
    this.write(() => this.runtime.removeResourceBindings(id, () => store.remove(id, () => {})));
  }
  private assertNoLiveResourceUse(id: string, label: "Skill" | "MCP") {
    if (
      this.runtime
        .executions()
        .some((e) => e.resources?.some((r) => r.id === id) && !["completed", "failed", "cancelled"].includes(e.status))
    )
      throw new ResourceError(`${label} 仍被未完成执行引用，请等待执行结束后移除。`, 409);
  }
}
