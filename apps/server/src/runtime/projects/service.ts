import { createHash } from "node:crypto";
import type {
  CreateProjectInput,
  Project,
  ProjectMutation,
  RuntimeEventEnvelope,
  UpdateProjectInput,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { selectRuntimeDirectory } from "../directories.js";
import { RuntimeServiceError } from "../service-errors.js";

const validId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const fields = (value: unknown, allowed: readonly string[]) => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new RuntimeServiceError("项目请求包含不支持的字段。", 400);
};
const label = (value: unknown, title: string): string => {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(value))
    throw new RuntimeServiceError(`${title}不能为空、过长或包含控制字符。`, 400);
  return value.trim();
};
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export const projectCreateRequestHash = (input: CreateProjectInput) =>
  hash([
    "create",
    input.id,
    label(input.name, "项目名称"),
    input.cwd,
    input.group === undefined ? undefined : label(input.group, "项目分组"),
    ...(input.defaultAgentId === undefined ? [] : [input.defaultAgentId]),
  ]);
export const projectUpdateRequestHash = (id: string, input: UpdateProjectInput) =>
  hash([
    "update",
    id,
    input.expectedRevision,
    input.name === undefined ? undefined : label(input.name, "项目名称"),
    input.cwd,
    input.group === undefined ? ["keep"] : input.group === null ? null : label(input.group, "项目分组"),
    input.archived,
    ...(input.defaultAgentId === undefined ? [] : [input.defaultAgentId]),
  ]);

/** Device-local organization only: archiving and default changes never dispatch lifecycle operations. */
export class ProjectService {
  constructor(
    private readonly options: {
      store: RuntimeStorage;
      assertWritable(): void;
      commit(operation: () => RuntimeEventEnvelope): void;
    },
  ) {}
  list(): Project[] {
    return this.options.store.projects.list();
  }
  read(id: string): Project {
    if (!validId(id)) throw new RuntimeServiceError("项目 ID 无效。", 400);
    const project = this.options.store.projects.get(id);
    if (!project) throw new RuntimeServiceError("项目不存在。", 404);
    return project;
  }
  receipt(requestId: string): ProjectMutation {
    if (!validId(requestId)) throw new RuntimeServiceError("项目请求 ID 无效。", 400);
    const value = this.options.store.projects.receipt(requestId);
    if (!value) throw new RuntimeServiceError("项目请求记录不存在；请核对原请求，不要使用新 ID 重放。", 404);
    return value;
  }
  private previous(requestId: string, projectId: string, kind: ProjectMutation["kind"], requestHash: string) {
    if (!validId(requestId) || !validId(projectId)) throw new RuntimeServiceError("项目或请求 ID 无效。", 400);
    const prior = this.options.store.projects.receipt(requestId);
    if (prior && (prior.projectId !== projectId || prior.kind !== kind || prior.requestHash !== requestHash))
      throw new RuntimeServiceError("原请求 ID 已用于不同项目操作，不能更改内容。", 409);
    return prior;
  }
  private validateAgent(value: unknown) {
    if (!validId(value)) throw new RuntimeServiceError("默认 Agent ID 无效。", 400);
    if (!this.options.store.agents().some((agent) => agent.id === value && !agent.archived))
      throw new RuntimeServiceError("默认 Agent 在此设备不可用，请重新选择。", 409);
  }
  async create(input: CreateProjectInput): Promise<ProjectMutation> {
    fields(input, ["requestId", "id", "name", "cwd", "group", "defaultAgentId"]);
    const name = label(input.name, "项目名称"),
      group = input.group === undefined ? undefined : label(input.group, "项目分组");
    const requestHash = projectCreateRequestHash(input);
    const prior = this.previous(input.requestId, input.id, "create", requestHash);
    if (prior) return prior; // A historical ACK never revalidates or replays filesystem work.
    this.options.assertWritable();
    const { path: cwd } = await selectRuntimeDirectory(input.cwd);
    this.options.assertWritable();
    const raced = this.previous(input.requestId, input.id, "create", requestHash);
    if (raced) return raced;
    if (this.options.store.projects.get(input.id)) throw new RuntimeServiceError("项目 ID 已存在。", 409);
    if (input.defaultAgentId !== undefined) this.validateAgent(input.defaultAgentId);
    const project: Project = {
      id: input.id,
      name,
      cwd,
      ...(group ? { group } : {}),
      ...(input.defaultAgentId ? { defaultAgentId: input.defaultAgentId } : {}),
      archived: false,
      revision: 1,
    };
    const result: ProjectMutation = {
      requestId: input.requestId,
      projectId: input.id,
      kind: "create",
      requestHash,
      state: "applied",
      project,
    };
    this.options.commit(() => this.options.store.projects.apply(result));
    return result;
  }
  async update(id: string, input: UpdateProjectInput): Promise<ProjectMutation> {
    fields(input, ["requestId", "expectedRevision", "name", "cwd", "group", "archived", "defaultAgentId"]);
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)
      throw new RuntimeServiceError("项目版本无效。", 400);
    if (
      ![input.name, input.cwd, input.group, input.archived, input.defaultAgentId].some((value) => value !== undefined)
    )
      throw new RuntimeServiceError("请提供要修改的项目内容。", 400);
    const name = input.name === undefined ? undefined : label(input.name, "项目名称");
    const group = input.group === undefined || input.group === null ? input.group : label(input.group, "项目分组");
    if (input.archived !== undefined && typeof input.archived !== "boolean")
      throw new RuntimeServiceError("归档状态无效。", 400);
    const requestHash = projectUpdateRequestHash(id, input);
    const prior = this.previous(input.requestId, id, "update", requestHash);
    if (prior) return prior;
    this.options.assertWritable();
    // No directory revalidation is required for a rename/group/archive-only operation.
    const cwd = input.cwd === undefined ? undefined : (await selectRuntimeDirectory(input.cwd)).path;
    this.options.assertWritable();
    const raced = this.previous(input.requestId, id, "update", requestHash);
    if (raced) return raced;
    const previous = this.read(id);
    if (previous.revision !== input.expectedRevision)
      throw new RuntimeServiceError("项目已变化，请重新读取比较后保存。", 409);
    if (input.defaultAgentId !== undefined && input.defaultAgentId !== null) this.validateAgent(input.defaultAgentId);
    const { group: previousGroup, defaultAgentId: previousAgent, ...rest } = previous;
    const chosenGroup = group === undefined ? previousGroup : group;
    const defaultAgentId = input.defaultAgentId === undefined ? previousAgent : input.defaultAgentId;
    const project: Project = {
      ...rest,
      ...(chosenGroup ? { group: chosenGroup } : {}),
      ...(defaultAgentId ? { defaultAgentId } : {}),
      ...(name === undefined ? {} : { name }),
      ...(cwd === undefined ? {} : { cwd }),
      ...(input.archived === undefined ? {} : { archived: input.archived }),
      revision: previous.revision + 1,
    };
    const result: ProjectMutation = {
      requestId: input.requestId,
      projectId: id,
      kind: "update",
      requestHash,
      state: "applied",
      project,
    };
    this.options.commit(() => this.options.store.projects.apply(result));
    return result;
  }
}
