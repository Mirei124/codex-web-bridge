import { randomId } from "../../random-id";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { CreateProjectInput, Project, ProjectMutation, UpdateProjectInput, Conversation } from "@cwb/runtime-core";
import { errorMessage } from "../../client";
export type ProjectBridge = Pick<
  DesktopBridge,
  | "projects"
  | "project"
  | "projectOperation"
  | "createProject"
  | "updateProject"
  | "createConversation"
  | "snapshot"
  | "onRuntimeEvent"
>;
type Mutation =
  { kind: "create"; input: CreateProjectInput } | { kind: "update"; input: UpdateProjectInput & { id: string } };
export interface ProjectDraft {
  key: string;
  id: string;
  name: string;
  nameEdited?: boolean;
  group: string;
  cwd: string;
  defaultAgentId?: string;
  base?: Project;
  latest?: Project;
  pending?: Mutation;
  busy: boolean;
  error?: string;
  notice?: string;
}
export interface ProjectConversationDraft {
  id: string;
  projectId: string;
  agentId: string;
  title: string;
  cwd?: string;
  pending?: Parameters<DesktopBridge["createConversation"]>[0];
  busy: boolean;
  completed?: boolean;
  error?: string;
}
export interface ProjectState {
  projects: readonly Project[];
  drafts: ReadonlyMap<string, ProjectDraft>;
  conversations: ReadonlyMap<string, ProjectConversationDraft>;
  loading: boolean;
  error?: string;
}
const projectDirectoryName = (cwd: string) => {
  const basename = cwd.split("/").filter(Boolean).at(-1) ?? "/";
  const normalized = basename.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return normalized.slice(0, 100).replace(/[\uD800-\uDBFF]$/u, "") || "项目";
};
const rejected = (error: unknown) =>
  !!error &&
  typeof error === "object" &&
  "statusCode" in error &&
  [400, 401, 403, 404, 409, 413, 422].includes(error.statusCode as number);
/** Durable request identity belongs to each draft; page navigation does not replay an unknown mutation. */
export class ProjectClient {
  private state: ProjectState = { projects: [], drafts: new Map(), conversations: new Map(), loading: false };
  private listeners = new Set<() => void>();
  private lifecycle = 0;
  private loading = 0;
  private active = false;
  constructor(private readonly bridge: ProjectBridge) {}
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  start = (load = true) => {
    this.active = true;
    const lifecycle = ++this.lifecycle;
    const dispose = this.bridge.onRuntimeEvent((envelope) => {
      if (this.active && this.lifecycle === lifecycle && envelope.event.type === "project.updated")
        this.merge(envelope.event.project);
    });
    if (load) void this.refresh();
    return () => {
      dispose();
      if (this.lifecycle === lifecycle) {
        this.active = false;
        this.lifecycle++;
        this.loading++;
        this.set({ loading: false });
      }
    };
  };
  private set(patch: Partial<ProjectState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  private put(draft: ProjectDraft) {
    this.set({ drafts: new Map(this.state.drafts).set(draft.key, draft) });
  }
  private merge(project: Project) {
    const old = this.state.projects.find((x) => x.id === project.id);
    if (old && old.revision > project.revision) return;
    this.set({
      projects: old
        ? this.state.projects.map((x) => (x.id === project.id ? project : x))
        : [...this.state.projects, project],
    });
  }
  observe(projects: readonly Project[]) {
    for (const project of projects) this.merge(project);
  }
  async refresh() {
    if (!this.active) return;
    const generation = ++this.loading,
      lifecycle = this.lifecycle;
    this.set({ loading: true, error: undefined });
    try {
      const projects = await this.bridge.projects();
      if (!this.active || lifecycle !== this.lifecycle || generation !== this.loading) return;
      for (const project of projects) this.merge(project);
    } catch (error) {
      if (this.active && lifecycle === this.lifecycle && generation === this.loading)
        this.set({ error: errorMessage(error, "无法读取项目。") });
    } finally {
      if (this.active && lifecycle === this.lifecycle && generation === this.loading) this.set({ loading: false });
    }
  }
  createDraft() {
    const key = "create:new",
      old = this.state.drafts.get(key);
    if (!old || (old.base && !old.pending && !old.busy))
      this.put({ key, id: randomId(), name: "", group: "", cwd: "", busy: false });
    return key;
  }
  editDraft(project: Project) {
    const key = `edit:${project.id}`;
    const old = this.state.drafts.get(key);
    if (
      !old ||
      (!old.busy &&
        !old.pending &&
        !old.latest &&
        old.base &&
        old.base.revision < project.revision &&
        old.name === old.base.name &&
        old.cwd === old.base.cwd &&
        old.group === (old.base.group ?? "") &&
        old.defaultAgentId === old.base.defaultAgentId)
    )
      this.put(this.fromProject(project));
    return key;
  }
  private fromProject(project: Project): ProjectDraft {
    return {
      key: `edit:${project.id}`,
      id: project.id,
      name: project.name,
      group: project.group ?? "",
      cwd: project.cwd,
      defaultAgentId: project.defaultAgentId,
      base: project,
      busy: false,
    };
  }
  edit(key: string, patch: Partial<Pick<ProjectDraft, "name" | "group" | "cwd" | "defaultAgentId">>) {
    const draft = this.state.drafts.get(key);
    if (!draft || draft.busy || draft.pending) return;
    const defaultName =
      !draft.base && !draft.nameEdited && patch.name === undefined && patch.cwd
        ? projectDirectoryName(patch.cwd)
        : undefined;
    this.put({
      ...draft,
      ...patch,
      ...(defaultName !== undefined ? { name: defaultName } : {}),
      ...(patch.name !== undefined ? { nameEdited: true } : {}),
      error: undefined,
      notice: undefined,
    });
  }
  useLatest(key: string, keepDraft: boolean) {
    const draft = this.state.drafts.get(key);
    if (!draft?.latest || draft.busy || draft.pending) return;
    this.put(
      keepDraft
        ? {
            ...draft,
            base: draft.latest,
            latest: undefined,
            error: undefined,
            notice: "已采用最新版本；保留的草稿尚未保存。",
          }
        : { ...this.fromProject(draft.latest), key },
    );
  }
  private async compare(key: string, error: unknown) {
    const draft = this.state.drafts.get(key);
    if (!draft) return;
    let latest: Project | undefined;
    try {
      latest = await this.bridge.project(draft.id);
      this.merge(latest);
      latest = this.state.projects.find((value) => value.id === draft.id);
    } catch {}
    const current = this.state.drafts.get(key);
    if (current) this.put({ ...current, latest, error: errorMessage(error, "项目已变化，请重新读取比较。") });
  }
  async save(key: string): Promise<Project | undefined> {
    const draft = this.state.drafts.get(key);
    if (!draft || draft.busy || draft.pending || draft.latest || !draft.name.trim() || !draft.cwd) return;
    const requestId = randomId();
    const mutation: Mutation = draft.base
      ? {
          kind: "update",
          input: {
            id: draft.id,
            requestId,
            expectedRevision: draft.base.revision,
            name: draft.name.trim(),
            group: draft.group.trim() || null,
            ...(draft.cwd !== draft.base.cwd ? { cwd: draft.cwd } : {}),
            ...(draft.defaultAgentId !== draft.base.defaultAgentId
              ? { defaultAgentId: draft.defaultAgentId ?? null }
              : {}),
          },
        }
      : {
          kind: "create",
          input: {
            id: draft.id,
            requestId,
            name: draft.name.trim(),
            cwd: draft.cwd,
            ...(draft.group.trim() ? { group: draft.group.trim() } : {}),
            ...(draft.defaultAgentId ? { defaultAgentId: draft.defaultAgentId } : {}),
          },
        };
    this.put({ ...draft, pending: mutation, busy: true, error: undefined, notice: undefined });
    try {
      const result =
        mutation.kind === "create"
          ? await this.bridge.createProject(mutation.input)
          : await this.bridge.updateProject(mutation.input);
      return await this.applied(key, mutation, result);
    } catch (error) {
      const current = this.state.drafts.get(key);
      if (current)
        this.put({
          ...current,
          busy: false,
          ...(rejected(error) ? { pending: undefined } : {}),
          error: rejected(error)
            ? errorMessage(error, "项目操作被拒绝。")
            : "项目操作结果未知，请查询原操作记录，不要重复提交。",
        });
      if (
        rejected(error) &&
        draft.base &&
        typeof error === "object" &&
        error &&
        "statusCode" in error &&
        error.statusCode === 409
      )
        await this.compare(key, error);
    }
  }
  async check(key: string): Promise<Project | undefined> {
    const draft = this.state.drafts.get(key);
    if (!draft?.pending || draft.busy) return;
    const mutation = draft.pending;
    this.put({ ...draft, busy: true, error: undefined });
    try {
      return await this.applied(key, mutation, await this.bridge.projectOperation(mutation.input.requestId));
    } catch {
      const current = this.state.drafts.get(key);
      if (current) this.put({ ...current, busy: false, error: "原项目操作仍未核实，已保留原请求，不能重复提交。" });
    }
  }
  private async applied(key: string, mutation: Mutation, receipt: ProjectMutation): Promise<Project> {
    if (
      receipt.requestId !== mutation.input.requestId ||
      receipt.projectId !== mutation.input.id ||
      receipt.kind !== mutation.kind ||
      receipt.state !== "applied" ||
      receipt.project.id !== mutation.input.id ||
      receipt.project.revision !== (mutation.kind === "create" ? 1 : mutation.input.expectedRevision + 1)
    )
      throw Error("项目回执不匹配。");
    this.merge(receipt.project);
    const known = this.state.projects.find((x) => x.id === receipt.projectId)!;
    const current = this.state.drafts.get(key);
    if (current?.pending?.input.requestId === mutation.input.requestId)
      this.put({ ...this.fromProject(known), key, notice: "项目已保存。" });
    // A historical receipt cannot replace a newer catalog entry or a newly edited draft.
    try {
      const latest = await this.bridge.project(receipt.projectId);
      this.merge(latest);
      const currentProject = this.state.projects.find((x) => x.id === latest.id)!;
      const draft = this.state.drafts.get(key);
      if (
        draft &&
        !draft.pending &&
        !draft.busy &&
        draft.base?.revision === known.revision &&
        draft.name === known.name &&
        draft.group === (known.group ?? "") &&
        draft.cwd === known.cwd
      )
        this.put({ ...this.fromProject(currentProject), key, notice: "项目已保存。" });
      return currentProject;
    } catch {
      return known;
    }
  }
  async archive(project: Project): Promise<void> {
    const key = `archive:${project.id}`,
      draft = this.state.drafts.get(key) ?? { ...this.fromProject(project), key };
    if (draft.busy || draft.pending) return;
    // Keep a separate explicit mutation; archiving never silently saves a form draft.
    const mutation: Mutation = {
      kind: "update",
      input: {
        id: project.id,
        requestId: randomId(),
        expectedRevision: project.revision,
        archived: !project.archived,
      },
    };
    this.put({ ...draft, pending: mutation, busy: true, error: undefined, notice: undefined });
    try {
      const receipt = await this.bridge.updateProject(mutation.input);
      await this.applied(key, mutation, receipt);
    } catch (error) {
      const current = this.state.drafts.get(key);
      if (current)
        this.put({
          ...current,
          busy: false,
          ...(rejected(error) ? { pending: undefined } : {}),
          error: rejected(error)
            ? errorMessage(error, "归档操作被拒绝。")
            : "项目操作结果未知，请查询原操作记录，不要重复提交。",
        });
      if (rejected(error) && error && typeof error === "object" && "statusCode" in error && error.statusCode === 409)
        await this.compare(key, error);
    }
  }
  startConversation(project: Project, agentId: string) {
    const old = this.state.conversations.get(project.id);
    if (!old || old.completed)
      this.putConversation({ id: randomId(), projectId: project.id, agentId, title: "", busy: false });
  }
  private putConversation(draft: ProjectConversationDraft) {
    this.set({ conversations: new Map(this.state.conversations).set(draft.projectId, draft) });
  }
  editConversation(projectId: string, patch: Partial<Pick<ProjectConversationDraft, "agentId" | "title" | "cwd">>) {
    const draft = this.state.conversations.get(projectId);
    if (!draft || draft.busy || draft.pending) return;
    this.putConversation({ ...draft, ...patch, error: undefined });
  }
  async createConversation(projectId: string): Promise<Conversation | undefined> {
    const draft = this.state.conversations.get(projectId);
    if (!draft || draft.busy || draft.pending || !draft.agentId) return;
    const input = {
      id: draft.id,
      projectId,
      agentId: draft.agentId,
      title: draft.title.trim() || "新会话",
      ...(draft.cwd ? { cwd: draft.cwd } : {}),
    };
    this.putConversation({ ...draft, pending: input, busy: true, error: undefined });
    try {
      const conversation = await this.bridge.createConversation(input);
      this.confirmConversation(projectId, input, conversation);
      return conversation;
    } catch (error) {
      const current = this.state.conversations.get(projectId);
      if (current)
        this.putConversation({
          ...current,
          busy: false,
          ...(rejected(error) ? { pending: undefined } : {}),
          error: rejected(error)
            ? errorMessage(error, "会话创建被拒绝。")
            : "会话创建结果未知，请核对原会话，不要重复创建。",
        });
    }
  }
  private confirmConversation(
    projectId: string,
    input: Parameters<DesktopBridge["createConversation"]>[0],
    conversation: Conversation,
  ) {
    if (
      conversation.id !== input.id ||
      conversation.agentId !== input.agentId ||
      conversation.projectId !== projectId ||
      conversation.purpose ||
      !conversation.cwd ||
      (input.cwd && conversation.cwd !== input.cwd)
    )
      throw Error("会话结果身份不匹配。");
    const current = this.state.conversations.get(projectId);
    if (current?.pending?.id === input.id)
      this.putConversation({ ...current, pending: undefined, busy: false, completed: true, error: undefined });
  }
  async checkConversation(projectId: string): Promise<Conversation | undefined> {
    const draft = this.state.conversations.get(projectId);
    if (!draft?.pending || draft.busy) return;
    this.putConversation({ ...draft, busy: true, error: undefined });
    try {
      const snapshot = await this.bridge.snapshot(),
        conversation = snapshot.conversations.find((x) => x.id === draft.pending!.id);
      if (!conversation) throw Error("Original conversation not recorded");
      this.confirmConversation(projectId, draft.pending, conversation);
      return conversation;
    } catch {
      const current = this.state.conversations.get(projectId);
      if (current)
        this.putConversation({ ...current, busy: false, error: "原会话仍未核实，保留原创建请求，不能重复创建。" });
    }
  }
}
