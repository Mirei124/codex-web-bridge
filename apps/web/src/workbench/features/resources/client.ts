import {
  IntentStore,
  knownIntentRejection,
  intentBlocked,
  casRevision,
  canFinishUnknown,
  retainDraft,
} from "../../store/intent-store";
import { randomId } from "../../random-id";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type {
  AgentResourceSelection,
  McpResourceInput,
  McpResourceSummary,
  McpResourceUpdate,
  SkillResourceSummary,
  SkillSourceInspection,
  NativeResourceDiscovery,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
import { McpImportClient, type McpImportBridge } from "./mcp-import-client";
export type ResourceBridge = Pick<
  DesktopBridge,
  | "skillResources"
  | "mcpResources"
  | "mcpDetails"
  | "testMcp"
  | "nativeResourceDiscovery"
  | "skillSource"
  | "agentResources"
  | "chooseSkillDirectory"
  | "createSkillResource"
  | "updateSkillResource"
  | "restoreDiscoveredSkill"
  | "deleteSkillResource"
  | "createMcpResource"
  | "updateMcpResource"
  | "deleteMcpResource"
  | "selectAgentResources"
> &
  McpImportBridge;
export type ResourceSummary = SkillResourceSummary | McpResourceSummary;
export interface PrivateRow {
  id: string;
  key: string;
  value: string;
  intent: "keep" | "set" | "remove";
  existing: boolean;
}
export interface ResourceDraft {
  id: string;
  kind: "skill" | "mcp";
  transport: "stdio" | "http";
  revision?: number;
  name: string;
  description?: string;
  sourceRoot: string;
  command: string;
  url: string;
  args: { id: string; value: string }[];
  replaceArgs: boolean;
  env: PrivateRow[];
  headers: PrivateRow[];
  dirty: boolean;
  busy: boolean;
  picking?: boolean;
  error?: string;
  notice?: string;
  latest?: ResourceSummary;
  unknown?: "save" | "delete";
  checked?: boolean;
}
export interface SelectionDraft {
  base: AgentResourceSelection;
  ids: string[];
  busy: boolean;
  dirty: boolean;
  loaded?: boolean;
  readError?: string;
  error?: string;
  notice?: string;
  latest?: AgentResourceSelection;
  unknown: boolean;
}
interface State {
  discovery?: NativeResourceDiscovery;
  skills: SkillResourceSummary[];
  mcp: McpResourceSummary[];
  loading: boolean;
  catalogRead: Record<"skill" | "mcp", "unread" | "ready" | "failed">;
  error?: string;
  selected?: string;
  drafts: ReadonlyMap<string, ResourceDraft>;
  sources: ReadonlyMap<string, SkillSourceInspection>;
  sourceErrors: ReadonlyMap<string, string>;
  loadingSources: ReadonlySet<string>;
  agents: ReadonlyMap<string, SelectionDraft>;
}
export const knownResourceRejection = knownIntentRejection;
const row = (key = "", existing = false): PrivateRow => ({
  id: randomId(),
  key,
  value: "",
  intent: existing ? "keep" : "set",
  existing,
});
const fresh = (kind: "skill" | "mcp", transport: "stdio" | "http" = "stdio"): ResourceDraft => ({
  id: randomId(),
  kind,
  transport,
  name: "",
  sourceRoot: "",
  command: "",
  url: "",
  args: [],
  replaceArgs: true,
  env: [],
  headers: [],
  dirty: false,
  busy: false,
});
const editing = (value: ResourceSummary): ResourceDraft => ({
  ...fresh(value.kind, value.kind === "mcp" ? value.transport : "stdio"),
  id: value.id,
  revision: value.revision,
  name: value.name,
  replaceArgs: false,
  ...(value.kind === "mcp"
    ? {
        description: value.description,
        env: value.environmentKeys.map((key) => row(key, true)),
        headers: value.headerNames.map((key) => row(key, true)),
      }
    : {}),
});
function mapPatch(
  rows: readonly PrivateRow[],
  editing: boolean,
  headers = false,
): Record<string, string | null> | undefined {
  const result: Record<string, string | null> = {},
    keys = new Set<string>();
  for (const item of rows) {
    const key = headers ? item.key.toLowerCase() : item.key;
    if (!item.key.trim() || keys.has(key))
      throw Object.assign(new Error("请填写不同的字段名称。"), { statusCode: 400 });
    keys.add(key);
    if (item.intent === "set")
      Object.defineProperty(result, item.key, {
        value: item.value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    else if (item.intent === "remove" && item.existing)
      Object.defineProperty(result, item.key, { value: null, enumerable: true, configurable: true, writable: true });
  }
  return Object.keys(result).length ? result : editing ? undefined : {};
}
/** Drafts and mutations belong to exact IDs; changing views never retargets a pending operation. */
export class ResourceClient extends IntentStore<State> {
  readonly imports: McpImportClient;
  protected state: State = {
    skills: [],
    mcp: [],
    loading: false,
    catalogRead: { skill: "unread", mcp: "unread" },
    drafts: new Map(),
    sources: new Map(),
    sourceErrors: new Map(),
    loadingSources: new Set(),
    agents: new Map(),
  };
  private read = 0;
  private restorePending = new Set<string>();
  private lifecycle = 0;
  private sourceReads = new Map<string, number>();
  private agentReads = new Map<string, number>();
  constructor(private readonly bridge: ResourceBridge) {
    super();
    this.imports = new McpImportClient(bridge, () => this.refresh());
  }
  start = () => {
    const life = ++this.lifecycle;
    return () => {
      if (life === this.lifecycle) {
        this.lifecycle++;
        this.read++;
        this.sourceReads.clear();
        this.agentReads.clear();
        this.update({ loading: false, loadingSources: new Set() });
      }
    };
  };
  private draft(value: ResourceDraft) {
    this.update({ drafts: retainDraft(this.state.drafts, value.id, value) });
  }
  private agent(id: string, value: SelectionDraft) {
    this.update({ agents: retainDraft(this.state.agents, id, value) });
  }
  summaries(): ResourceSummary[] {
    return [...this.state.skills, ...this.state.mcp];
  }
  async refresh(): Promise<boolean> {
    const read = ++this.read,
      life = this.lifecycle;
    this.update({ loading: true, error: undefined });
    const results = await Promise.allSettled([
      this.bridge.skillResources(),
      this.bridge.mcpResources(),
      this.bridge.nativeResourceDiscovery(),
    ]);
    if (read !== this.read || life !== this.lifecycle) return false;
    const skills = results[0].status === "fulfilled" ? results[0].value : this.state.skills,
      mcp = results[1].status === "fulfilled" ? results[1].value : this.state.mcp;
    this.update({
      skills,
      mcp,
      discovery: results[2].status === "fulfilled" ? results[2].value : this.state.discovery,
      loading: false,
      catalogRead: {
        skill: results[0].status === "fulfilled" ? "ready" : "failed",
        mcp: results[1].status === "fulfilled" ? "ready" : "failed",
      },
      error:
        [
          ...new Set(
            results.flatMap((result) =>
              result.status === "rejected"
                ? [
                    knownResourceRejection(result.reason)
                      ? errorMessage(result.reason, "无法读取资源库")
                      : "无法读取资源库，请检查服务连接与资源目录。",
                  ]
                : [],
            ),
          ),
        ].join("；") || undefined,
    });
    for (const summary of this.summaries()) {
      const draft = this.state.drafts.get(summary.id);
      if (!draft?.revision || draft.revision === summary.revision) continue;
      if (summary.kind === "skill") {
        this.invalidateSource(summary.id);
        if (this.state.selected === summary.id) void this.loadSource(summary.id);
      }
      this.draft(!draft.dirty && !draft.busy && !draft.unknown ? editing(summary) : { ...draft, latest: summary });
    }
    return results.every((result) => result.status === "fulfilled");
  }
  open(summary: ResourceSummary) {
    if (!this.state.drafts.has(summary.id)) this.draft(editing(summary));
    this.update({ selected: summary.id });
    if (summary.kind === "skill") void this.loadSource(summary.id);
  }
  create(kind: "skill" | "mcp", transport: "stdio" | "http" = "stdio") {
    const uncertain = [...this.state.drafts.values()].find((draft) => draft.kind === kind && draft.unknown);
    if (uncertain) {
      this.update({ selected: uncertain.id });
      return;
    }
    if (kind === "mcp") {
      const drafts = new Map(this.state.drafts);
      for (const [id, value] of drafts) {
        if (value.kind === "mcp" && value.transport !== transport && !value.revision && !value.dirty && !value.busy)
          drafts.delete(id);
      }
      this.update({ drafts });
    }
    const previous = [...this.state.drafts.values()].find(
      (draft) =>
        !draft.revision && !draft.unknown && draft.kind === kind && (kind === "skill" || draft.transport === transport),
    );
    const draft = previous ?? fresh(kind, transport);
    if (!previous) this.draft(draft);
    this.update({ selected: draft.id });
  }
  discard(id: string) {
    const draft = this.state.drafts.get(id);
    if (!draft || draft.revision || draft.busy || draft.picking || draft.unknown) return;
    const drafts = new Map(this.state.drafts);
    drafts.delete(id);
    this.update({ drafts, selected: this.state.selected === id ? undefined : this.state.selected });
  }
  selectDraft(id: string) {
    if (this.state.drafts.has(id)) this.update({ selected: id });
  }
  patch(id: string, patch: Partial<ResourceDraft>) {
    const draft = this.state.drafts.get(id);
    if (!draft || intentBlocked(draft.busy, draft.unknown)) return;
    this.draft({ ...draft, ...patch, dirty: true, error: undefined, notice: undefined });
  }
  addPrivate(id: string, field: "env" | "headers") {
    const draft = this.state.drafts.get(id);
    if (draft) this.patch(id, { [field]: [...draft[field], row()] });
  }
  async chooseSource(id: string) {
    const draft = this.state.drafts.get(id);
    if (!draft || intentBlocked(draft.busy, draft.unknown) || draft.picking) return;
    this.draft({ ...draft, picking: true, error: undefined });
    try {
      const path = await this.bridge.chooseSkillDirectory();
      if (path) this.patch(id, { sourceRoot: path });
    } catch (error) {
      const current = this.state.drafts.get(id);
      if (current)
        this.draft({
          ...current,
          error: knownResourceRejection(error)
            ? errorMessage(error, "无法选择目录")
            : "目录选择结果未确认，请重新打开选择器。",
        });
    } finally {
      const current = this.state.drafts.get(id);
      if (current) this.draft({ ...current, picking: false });
    }
  }
  private invalidateSource(id: string) {
    this.sourceReads.set(id, (this.sourceReads.get(id) ?? 0) + 1);
    const sources = new Map(this.state.sources);
    sources.delete(id);
    const loadingSources = new Set(this.state.loadingSources);
    loadingSources.delete(id);
    const sourceErrors = new Map(this.state.sourceErrors);
    sourceErrors.delete(id);
    this.update({ sources, loadingSources, sourceErrors });
  }
  async loadSource(id: string) {
    const read = (this.sourceReads.get(id) ?? 0) + 1,
      life = this.lifecycle;
    this.sourceReads.set(id, read);
    const sourceErrors = new Map(this.state.sourceErrors);
    sourceErrors.delete(id);
    this.update({ loadingSources: new Set([...this.state.loadingSources, id]), sourceErrors });
    try {
      const value = await this.bridge.skillSource(id);
      if (this.sourceReads.get(id) !== read || life !== this.lifecycle) return;
      const sources = new Map(this.state.sources),
        sourceErrors = new Map(this.state.sourceErrors);
      sources.set(id, value);
      sourceErrors.delete(id);
      this.update({ sources, sourceErrors });
    } catch (error) {
      if (this.sourceReads.get(id) === read && life === this.lifecycle) {
        const sources = new Map(this.state.sources),
          sourceErrors = new Map(this.state.sourceErrors);
        sources.delete(id);
        sourceErrors.set(
          id,
          knownResourceRejection(error) ? errorMessage(error, "无法读取来源") : "无法读取来源，请检查服务后重新读取。",
        );
        this.update({ sources, sourceErrors });
      }
    } finally {
      if (this.sourceReads.get(id) === read && life === this.lifecycle) {
        const loadingSources = new Set(this.state.loadingSources);
        loadingSources.delete(id);
        this.update({ loadingSources });
      }
    }
  }
  private upsert(summary: ResourceSummary) {
    this.read++;
    if (summary.kind === "skill")
      this.update({ loading: false, skills: [...this.state.skills.filter((item) => item.id !== summary.id), summary] });
    else this.update({ loading: false, mcp: [...this.state.mcp.filter((item) => item.id !== summary.id), summary] });
  }
  async save(id: string) {
    const draft = this.state.drafts.get(id);
    if (!draft || intentBlocked(draft.busy, draft.unknown) || draft.picking || draft.latest) return;
    this.draft({ ...draft, busy: true, error: undefined, notice: undefined });
    try {
      if (!draft.name.trim()) throw Object.assign(new Error("请填写资源名称。"), { statusCode: 400 });
      let summary: ResourceSummary;
      if (draft.kind === "skill") {
        if (!draft.revision && !draft.sourceRoot)
          throw Object.assign(new Error("请使用目录选择器选择 Skill 来源。"), { statusCode: 400 });
        summary = draft.revision
          ? await this.bridge.updateSkillResource({
              id,
              name: draft.name,
              ...casRevision(draft.revision),
              ...(draft.sourceRoot ? { sourceRoot: draft.sourceRoot } : {}),
            })
          : await this.bridge.createSkillResource({ id, name: draft.name, sourceRoot: draft.sourceRoot });
      } else {
        const env = mapPatch(draft.env, !!draft.revision),
          headers = mapPatch(draft.headers, !!draft.revision, true),
          args = draft.replaceArgs ? draft.args.map((item) => item.value) : undefined;
        if (draft.revision)
          summary = await this.bridge.updateMcpResource({
            id,
            ...casRevision(draft.revision),
            name: draft.name,
            ...(draft.description === undefined ? {} : { description: draft.description }),
            ...(draft.command ? { command: draft.command } : {}),
            ...(draft.url ? { url: draft.url } : {}),
            ...(args ? { args } : {}),
            ...(env ? { env } : {}),
            ...(headers ? { headers } : {}),
          } satisfies McpResourceUpdate);
        else
          summary = await this.bridge.createMcpResource(
            (draft.transport === "stdio"
              ? {
                  id,
                  name: draft.name,
                  ...(draft.description === undefined ? {} : { description: draft.description }),
                  transport: "stdio",
                  command: draft.command,
                  args: args ?? [],
                  env: env ?? {},
                }
              : {
                  id,
                  name: draft.name,
                  ...(draft.description === undefined ? {} : { description: draft.description }),
                  transport: "http",
                  url: draft.url,
                  headers: headers ?? {},
                }) as McpResourceInput,
          );
      }
      this.upsert(summary);
      this.draft({ ...editing(summary), notice: "已保存。Agent 的变更在下一轮生效。" });
      this.invalidateSource(id);
      if (summary.kind === "skill") void this.loadSource(id);
    } catch (error) {
      const current = this.state.drafts.get(id) ?? draft;
      this.draft({
        ...current,
        busy: false,
        error: knownResourceRejection(error)
          ? errorMessage(error, "保存失败，请核对输入")
          : "保存结果未确认，请先重新读取资源库核对。",
        unknown: knownResourceRejection(error) ? undefined : "save",
      });
      if (knownResourceRejection(error)) void this.refresh();
    }
  }
  async restoreDiscoveredSkill(id: string) {
    if (this.restorePending.has(id)) return;
    this.restorePending.add(id);
    try {
      await this.bridge.restoreDiscoveredSkill(id);
      await this.refresh();
    } catch (error) {
      await this.refresh();
      this.update({ error: errorMessage(error, "恢复结果待核对，请重新读取资源库。") });
    } finally {
      this.restorePending.delete(id);
    }
  }
  mcpDetails(id: string) {
    return this.bridge.mcpDetails(id);
  }
  testMcp(id: string, expectedRevision: number) {
    return this.bridge.testMcp({ id, expectedRevision });
  }
  async resourceRemovalImpact(id: string, agents: readonly { id: string; name?: string }[]) {
    const selections = await Promise.all(agents.map((agent) => this.bridge.agentResources(agent.id)));
    return agents.filter((_, index) => selections[index]?.resourceIds.includes(id));
  }
  async remove(id: string, agentIds?: readonly string[]) {
    const draft = this.state.drafts.get(id);
    if (!draft?.revision || intentBlocked(draft.busy, draft.unknown)) return;
    this.draft({ ...draft, busy: true, error: undefined });
    try {
      if (draft.kind === "skill") await this.bridge.deleteSkillResource(agentIds === undefined ? id : { id, agentIds });
      else await this.bridge.deleteMcpResource(agentIds === undefined ? id : { id, agentIds });
      this.read++;
      const drafts = new Map(this.state.drafts);
      drafts.delete(id);
      this.invalidateSource(id);
      this.update({
        loading: false,
        drafts,
        selected: this.state.selected === id ? undefined : this.state.selected,
        skills: this.state.skills.filter((item) => item.id !== id),
        mcp: this.state.mcp.filter((item) => item.id !== id),
      });
      if (this.state.discovery?.initialized) await this.refresh();
    } catch (error) {
      this.draft({
        ...draft,
        busy: false,
        error: knownResourceRejection(error)
          ? errorMessage(error, "无法删除登记")
          : "删除结果未确认，请先重新读取资源库核对。",
        unknown: knownResourceRejection(error) ? undefined : "delete",
      });
    }
  }
  async reconcile(id: string) {
    const confirmed = await this.refresh();
    const draft = this.state.drafts.get(id);
    if (draft)
      this.draft({
        ...draft,
        checked: confirmed,
        notice: !confirmed
          ? "暂时无法核对登记，请检查服务后重新读取；未重复提交。"
          : this.summaries().some((item) => item.id === id)
            ? "已读取同 ID 登记。请核对当前条目；未重复提交。"
            : "当前列表未发现该登记，请稍后重新核对。",
      });
  }
  abandon(id: string) {
    const current = this.state.drafts.get(id);
    if (!current || !canFinishUnknown(current.unknown, !!current.checked, current.busy)) return;
    const summary = this.summaries().find((item) => item.id === id);
    if (summary) this.draft({ ...editing(summary), notice: "已结束未确认编辑，请按当前登记继续核对。" });
    else {
      const drafts = new Map(this.state.drafts);
      drafts.delete(id);
      this.update({ drafts, selected: this.state.selected === id ? undefined : this.state.selected });
    }
  }
  rebase(id: string) {
    const draft = this.state.drafts.get(id);
    if (draft?.latest && !draft.busy && !draft.unknown)
      this.draft({
        ...draft,
        revision: draft.latest.revision,
        latest: undefined,
        error: undefined,
        notice: "已保留草稿，请核对后再次保存。",
      });
  }
  async loadAgent(id: string) {
    const read = (this.agentReads.get(id) ?? 0) + 1,
      life = this.lifecycle;
    this.agentReads.set(id, read);
    try {
      const value = await this.bridge.agentResources(id);
      if (value.agentId !== id) throw new Error("Agent 清单响应不匹配");
      if (this.agentReads.get(id) !== read || life !== this.lifecycle) return;
      const current = this.state.agents.get(id);
      if (!current || (!current.dirty && !current.busy && !current.unknown))
        this.agent(id, {
          base: value,
          ids: [...value.resourceIds],
          busy: false,
          dirty: false,
          unknown: false,
          loaded: true,
        });
      else if (value.revision !== current.base.revision || current.unknown)
        this.agent(id, { ...current, latest: value, readError: undefined });
      else if (current.readError) this.agent(id, { ...current, readError: undefined });
    } catch (error) {
      if (this.agentReads.get(id) === read && life === this.lifecycle) {
        const current = this.state.agents.get(id);
        this.agent(id, {
          ...(current ?? {
            base: { agentId: id, revision: 0, resourceIds: [] },
            ids: [],
            dirty: false,
            unknown: false,
            busy: false,
            loaded: false,
          }),
          readError: knownResourceRejection(error)
            ? errorMessage(error, "无法读取 Agent 资源清单")
            : "无法读取 Agent 资源清单，请检查服务后重新读取。",
        });
      }
    }
  }
  discardAgentDraft(id: string) {
    const value = this.state.agents.get(id);
    if (!value?.dirty || value.busy || value.unknown) return;
    const base = value.latest ?? value.base;
    this.agent(id, { ...value, base, ids: [...base.resourceIds], dirty: false, latest: undefined, error: undefined });
  }
  toggleAgent(id: string, resourceId: string) {
    const value = this.state.agents.get(id);
    if (!value?.loaded || value.busy || value.unknown) return;
    const ids = value.ids.includes(resourceId)
      ? value.ids.filter((item) => item !== resourceId)
      : [...value.ids, resourceId];
    this.agent(id, {
      ...value,
      ids,
      dirty: ids.length !== value.base.resourceIds.length || ids.some((item) => !value.base.resourceIds.includes(item)),
      error: undefined,
      notice: undefined,
    });
  }
  async saveAgent(id: string) {
    const value = this.state.agents.get(id);
    if (!value?.loaded || intentBlocked(value.busy, value.unknown, value.latest)) return;
    this.agent(id, { ...value, busy: true, error: undefined, notice: undefined });
    try {
      const saved = await this.bridge.selectAgentResources({
        agentId: id,
        ...casRevision(value.base.revision),
        resourceIds: [...value.ids],
      });
      if (
        saved.agentId !== id ||
        saved.revision !== value.base.revision + 1 ||
        saved.resourceIds.length !== value.ids.length ||
        saved.resourceIds.some((resourceId, index) => resourceId !== value.ids[index])
      )
        throw new Error("Agent 清单响应不匹配");
      this.agentReads.set(id, (this.agentReads.get(id) ?? 0) + 1);
      this.agent(id, {
        base: saved,
        ids: [...saved.resourceIds],
        dirty: false,
        busy: false,
        unknown: false,
        loaded: true,
        notice: "已保存，下轮启动时读取此清单。",
      });
    } catch (error) {
      this.agent(id, {
        ...value,
        busy: false,
        error: knownResourceRejection(error)
          ? errorMessage(error, "无法保存资源清单")
          : "启用结果未确认，请读取当前清单核对。",
        unknown: !knownResourceRejection(error),
      });
      void this.loadAgent(id);
    }
  }
  rebaseAgent(id: string, retain: boolean) {
    const value = this.state.agents.get(id);
    if (value?.latest && !value.busy)
      this.agent(id, {
        ...value,
        base: value.latest,
        ids: retain ? value.ids : [...value.latest.resourceIds],
        latest: undefined,
        unknown: false,
        dirty: retain,
        error: undefined,
        notice: retain ? "已保留草稿，请核对后保存。" : "已采用当前服务端清单。",
      });
  }
}
