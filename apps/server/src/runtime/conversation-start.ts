import { validFirstConversationImages, validFirstConversationPathReferences } from "@cwb/runtime-core";
import { isAbsolute } from "node:path";
import { realpath, stat } from "node:fs/promises";
import type {
  Conversation,
  StoredExecution,
  Runtime,
  RuntimeEventEnvelope,
  WorkbenchPreferences,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { ProjectService } from "./projects/service.js";
import { RuntimeServiceError } from "./service-errors.js";
import { validateExecutionPreferences } from "./execution-preferences/service.js";
import { verifyFirstConversationPaths } from "./conversation-start-paths.js";
interface ConversationStartContext {
  instanceId: string;
  store: RuntimeStorage;
  available: ReadonlySet<string>;
  projects: Pick<ProjectService, "read">;
  runtime: Pick<Runtime, "createConversation" | "submit">;
  liveIds: Set<string>;
  assertWritable(): void;
  workbenchPreferences(): WorkbenchPreferences;
  agentConfiguration(id: string): unknown;
  agentDocuments(id: string): { prompt: { hash: string; text: string } };
  projectConversation(value: Conversation): Conversation;
  write<T>(work: () => T): T;
  commit(work: () => RuntimeEventEnvelope | undefined): void;
}
export class ConversationStarts {
  constructor(private readonly context: ConversationStartContext) {}
  receipt(id: string): import("@cwb/runtime-core").ConversationStartReceipt {
    const record = this.context.store.conversationStart(id);
    if (!record) return { state: "not_found" };
    const execution = this.context.store.execution(record.request.executionId);
    const conversation = this.context.store.conversations().find((value) => value.id === record.request.conversationId);
    if (!execution || !conversation) throw new RuntimeServiceError("首消息记录需要核对", 503);
    return {
      state: "accepted",
      intent: { ...record.request, input: execution.input },
      resolved: record.resolved,
      conversation: this.context.projectConversation(conversation),
      execution,
    };
  }
  async start(
    input: import("@cwb/runtime-core").ConversationStartInput,
  ): Promise<import("@cwb/runtime-core").ConversationStartReceipt> {
    this.context.assertWritable();
    const validId = (value: unknown): value is string =>
      typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(
        (key) =>
          ![
            "id",
            "conversationId",
            "executionId",
            "agentId",
            "projectId",
            "cwd",
            "preferencesRevision",
            "input",
            "images",
            "initialExecutionPreferences",
            "pathReferences",
          ].includes(key),
      ) ||
      ![input.id, input.conversationId, input.executionId].every(validId) ||
      (input.agentId !== undefined && !validId(input.agentId)) ||
      (input.projectId !== undefined && !validId(input.projectId)) ||
      typeof input.input !== "string" ||
      (input.pathReferences !== undefined && !validFirstConversationPathReferences(input.pathReferences)) ||
      (input.images !== undefined && !validFirstConversationImages(input.images)) ||
      (!input.input.trim() && !input.images?.length) ||
      input.input.length > 1_000_000 ||
      (input.preferencesRevision !== undefined &&
        (!Number.isSafeInteger(input.preferencesRevision) || input.preferencesRevision < 0))
    )
      throw new RuntimeServiceError("首消息参数无效", 400);
    if (this.context.store.browsers.forExecution(input.executionId))
      throw new RuntimeServiceError("执行身份已被系统保留", 409);
    if (
      this.context.store.conversationStart(input.id) ||
      this.context.store.execution(input.executionId) ||
      this.context.store.conversations().some((value) => value.id === input.conversationId)
    )
      throw new RuntimeServiceError("原首消息身份已存在，请只读核对；不会再次创建或发送", 409);
    const defaults =
      !input.agentId || (!input.cwd && !input.projectId) || input.preferencesRevision !== undefined
        ? this.context.workbenchPreferences()
        : undefined;
    if (input.preferencesRevision !== undefined && input.preferencesRevision !== defaults?.revision)
      throw new RuntimeServiceError("默认设置已改变，请重新核对首消息的 Agent 和工作目录", 409);
    const agentId = input.agentId ?? defaults?.defaultAgentId;
    const agent = this.context.store.agents().find((value) => value.id === agentId);
    if (!agent || !this.context.available.has(agent.engine))
      throw new RuntimeServiceError("请先设置可用的默认 Agent", 409);
    if (agent.archived) throw new RuntimeServiceError("Agent 已归档，请改选或恢复后发送首条消息。", 409);
    this.context.agentConfiguration(agent.id);
    if (input.initialExecutionPreferences !== undefined)
      validateExecutionPreferences(agent.engine, input.initialExecutionPreferences);
    // Caller-owned objects must not change the initial proof while directory IO is pending.
    input = {
      ...input,
      ...(input.pathReferences
        ? {
            pathReferences: {
              scopeId: input.pathReferences.scopeId,
              entries: input.pathReferences.entries.map((entry) => ({ ...entry })),
            },
          }
        : {}),
      ...(input.images?.length ? { images: input.images.map((image) => ({ ...image })) } : {}),
      ...(input.initialExecutionPreferences
        ? { initialExecutionPreferences: { ...input.initialExecutionPreferences } }
        : {}),
    };
    if (this.context.store.hasUnknown(agent.id))
      throw new RuntimeServiceError("Agent 尚有结果未知的执行，请先核对", 409);
    const project = input.projectId ? this.context.projects.read(input.projectId) : undefined;
    const requestedCwd = input.cwd ?? project?.cwd ?? defaults?.defaultCwd;
    if (
      typeof requestedCwd !== "string" ||
      !isAbsolute(requestedCwd) ||
      requestedCwd.length > 4096 ||
      /[\0\r\n]/.test(requestedCwd)
    )
      throw new RuntimeServiceError("工作目录必须是执行设备上的绝对目录", 400);
    let cwd: string;
    try {
      cwd = await realpath(requestedCwd);
      if (!(await stat(cwd)).isDirectory()) throw Error();
    } catch {
      throw new RuntimeServiceError("工作目录不存在或不可访问", 400);
    }
    if (
      input.pathReferences &&
      (await verifyFirstConversationPaths(
        this.context.instanceId,
        { ...input, cwd: requestedCwd },
        input.pathReferences,
        input.input,
      )) !== cwd
    )
      throw new RuntimeServiceError("工作目录已变化，请重新查找路径。", 409);
    this.context.assertWritable();
    if (this.context.store.agents().some((value) => value.id === agent.id && value.archived))
      throw new RuntimeServiceError("Agent 已归档，请改选或恢复后发送首条消息。", 409);
    if (project && this.context.projects.read(project.id).revision !== project.revision)
      throw new RuntimeServiceError("项目默认目录已改变，请重新核对", 409);
    if (defaults && this.context.workbenchPreferences().revision !== defaults.revision)
      throw new RuntimeServiceError("默认设置已改变，请重新核对", 409);
    // No IO or await after this preflight: all durable rows commit together before core scheduling.
    if (
      this.context.store.conversationStart(input.id) ||
      this.context.store.execution(input.executionId) ||
      this.context.store.conversations().some((value) => value.id === input.conversationId)
    )
      throw new RuntimeServiceError("首消息身份已存在，请只读核对", 409);
    if (this.context.store.hasUnknown(agent.id))
      throw new RuntimeServiceError("Agent 尚有结果未知的执行，请先核对", 409);
    this.context.agentConfiguration(agent.id);
    if (
      input.images?.some(
        ({ id }) =>
          !this.context.store.conversationImages.hasStaged(
            {
              requestId: input.id,
              executionId: input.executionId,
              conversationId: input.conversationId,
            },
            id,
          ),
      )
    )
      throw new RuntimeServiceError("首消息的图片尚未就绪或属于其它草稿。", 400);
    const prompt = this.context.agentDocuments(agent.id).prompt;
    const conversation: Conversation = {
      id: input.conversationId,
      agentId: agent.id,
      cwd,
      ...(input.initialExecutionPreferences
        ? { executionPreferences: { revision: 0, ...input.initialExecutionPreferences } }
        : {}),
      ...(project ? { projectId: project.id } : {}),
      title:
        Array.from(
          input.input
            .trim()
            .replace(/[\x00-\x1f\x7f]/g, " ")
            .replace(/\s+/g, " ")
            .trim(),
        )
          .slice(0, 40)
          .join("") || "新会话",
      titleRevision: 0,
      titleSource: "provisional",
      promptSnapshot: { hash: prompt.hash, text: prompt.text },
    };
    const execution: StoredExecution = {
      humanMessage: true,
      id: input.executionId,
      conversationId: conversation.id,
      agentId: agent.id,
      input: input.input,
      ...(input.images?.length ? { images: input.images } : {}),
      status: "queued",
      attempts: 0,
    };
    const { input: _message, ...request } = input;
    const resolved = {
      id: conversation.id,
      agentId: conversation.agentId,
      cwd: conversation.cwd,
      title: conversation.title,
      ...(conversation.executionPreferences ? { executionPreferences: conversation.executionPreferences } : {}),
      ...(conversation.projectId ? { projectId: conversation.projectId } : {}),
    };
    const events = this.context.write(() =>
      this.context.store.createConversationStart({ request, resolved }, conversation, execution),
    );
    this.context.write(() => this.context.runtime.createConversation(conversation));
    for (const event of events) this.context.commit(() => event);
    this.context.liveIds.add(execution.id);
    this.context.write(() =>
      this.context.runtime.submit({
        id: execution.id,
        conversationId: conversation.id,
        input: execution.input,
        ...(execution.images?.length ? { images: execution.images } : {}),
      }),
    );
    return this.receipt(input.id);
  }
}
