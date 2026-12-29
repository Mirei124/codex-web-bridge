import { NativeNavigationRow } from "../native-sessions/navigation";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { NativeSelect } from "../../components/ui/native-select";
import { AgentAvatar } from "../agent-profile";
import { NavigationRow } from "../../navigation/row";
import {
  ConversationStatusLabels,
  conversationStatus,
  pendingConversationIds,
  recentConversations,
} from "../../navigation/conversation-status";
import type { BrowserTakeoverRequest, StoredExecution, StoredPendingRequest } from "@cwb/runtime-core";
import { useWorkbenchClients } from "../../clients-context";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, Conversation, KnowledgeList, Project } from "@cwb/runtime-core";
import { PanelHeader } from "../../components/ui/panel";
import { ManagementBody } from "../../components/ui/management";
import { Field, FieldContent, FieldError } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationDisclosure,
  ConfirmationSummary,
} from "../../components/ui/confirmation";
import { ItemButton, ItemContent, ItemTitle } from "../../components/ui/item";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { ProjectClient } from "./client";

export function ProjectEditor({
  client,
  draftKey,
  bridge,
  ready,
  onSaved,
  onCancel,
  backLabel = "返回",
  deviceLabel = "主 Server",
  headingLevel = 1,
  idPrefix = "project",
  agents = [],
}: {
  client: ProjectClient;
  draftKey: string;
  bridge: Pick<DesktopBridge, "chooseDirectory">;
  ready: boolean;
  onSaved: (project: Project) => void;
  onCancel: () => void;
  backLabel?: string;
  deviceLabel?: string;
  headingLevel?: 1 | 2;
  idPrefix?: string;
  agents?: readonly Agent[];
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    draft = state.drafts.get(draftKey);
  const [picking, setPicking] = useState(false),
    [pickerError, setPickerError] = useState<string>();
  const alive = useRef(true);
  const identity = useRef("");
  identity.current = JSON.stringify(["editor", draftKey, draft?.id]);
  useEffect(() => {
    setPicking(false);
    setPickerError(undefined);
  }, [draftKey, draft?.id]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const uniqueId = useId();
  const fieldId = (part: string) => `${idPrefix}-${uniqueId}-${part}`;
  if (!draft) return null;
  const fieldsBlocked = !ready || draft.busy || !!draft.pending;
  const blocked = fieldsBlocked || picking;
  const done = async (check = false) => {
    const basis = identity.current;
    const project = await (check ? client.check(draftKey) : client.save(draftKey));
    const current = client.getState().drafts.get(draftKey);
    if (
      project &&
      alive.current &&
      identity.current === basis &&
      current &&
      !current.pending &&
      !current.busy &&
      current.name === project.name &&
      current.cwd === project.cwd &&
      current.group === (project.group ?? "") &&
      current.defaultAgentId === project.defaultAgentId
    )
      onSaved(project);
  };
  return (
    <section className="min-h-0 min-w-0 w-full flex-1 overflow-y-auto">
      <ManagementBody>
        <PanelHeader back={{ label: backLabel, onBack: onCancel }}>
          <Heading id={fieldId("form-title")}>{draft.base ? "项目设置" : "新建项目"}</Heading>
          <FieldDescription>
            {deviceLabel} · 项目
            {draft.base ? "，Agent 可在不同项目中复用。" : "：选择目录即可创建，名称默认使用目录名，也可自行修改。"}
          </FieldDescription>
        </PanelHeader>
        <form
          className="grid grid-cols-1 gap-2 py-3"
          aria-labelledby={fieldId("form-title")}
          onSubmit={(event) => {
            event.preventDefault();
            if (!blocked) void done();
          }}
        >
          <Field>
            <Label htmlFor={fieldId("cwd")}>默认工作目录</Label>
            <FieldContent>
              <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
                <Input
                  id={fieldId("cwd")}
                  className="min-w-0 flex-1 basis-40"
                  name="project-cwd"
                  value={draft.cwd}
                  readOnly
                  placeholder={`选择 ${deviceLabel} 文件夹`}
                  aria-describedby={[fieldId("cwd-hint"), pickerError && fieldId("cwd-error")]
                    .filter(Boolean)
                    .join(" ")}
                  aria-invalid={pickerError ? true : undefined}
                />
                <Button
                  type="button"
                  variant="outline"
                  autoFocus={!draft.base}
                  disabled={blocked}
                  onClick={() => {
                    const basis = identity.current;
                    setPicking(true);
                    setPickerError(undefined);
                    void bridge
                      .chooseDirectory()
                      .then(
                        (cwd) => {
                          if (cwd && alive.current && identity.current === basis) client.edit(draftKey, { cwd });
                        },
                        () => {
                          if (alive.current && identity.current === basis) setPickerError("无法选择目录，请重试。");
                        },
                      )
                      .finally(() => {
                        if (alive.current && identity.current === basis) setPicking(false);
                      });
                  }}
                >
                  选择项目目录
                </Button>
              </div>
              <FieldDescription id={fieldId("cwd-hint")}>
                仅作为新会话的默认目录；修改不会切换已有会话。
              </FieldDescription>
              {pickerError && <FieldError id={fieldId("cwd-error")}>{pickerError}</FieldError>}
            </FieldContent>
          </Field>
          <Field>
            <Label htmlFor={fieldId("name")}>项目名称</Label>
            <Input
              id={fieldId("name")}
              name="project-name"
              value={draft.name}
              maxLength={100}
              required
              disabled={fieldsBlocked}
              onChange={(event) => client.edit(draftKey, { name: event.target.value })}
            />
          </Field>
          <Field>
            <Label htmlFor={fieldId("default-agent")}>默认 Agent（可选）</Label>
            <NativeSelect
              id={fieldId("default-agent")}
              disabled={fieldsBlocked}
              value={draft.defaultAgentId ?? ""}
              onChange={(event) => client.edit(draftKey, { defaultAgentId: event.currentTarget.value || undefined })}
            >
              <option value="">不指定</option>
              {draft.defaultAgentId &&
                !agents.some((agent) => agent.id === draft.defaultAgentId && !agent.archived) && (
                  <option value={draft.defaultAgentId} disabled>
                    原默认 Agent 不可用，请重新选择
                  </option>
                )}
              {agents
                .filter((agent) => !agent.archived)
                .map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name ?? agent.id}
                  </option>
                ))}
            </NativeSelect>
          </Field>
          <Field>
            <Label htmlFor={fieldId("group")}>分组（可选）</Label>
            <Input
              id={fieldId("group")}
              name="project-group"
              value={draft.group}
              maxLength={100}
              disabled={fieldsBlocked}
              onChange={(event) => client.edit(draftKey, { group: event.target.value })}
            />
          </Field>
          {draft.latest && (
            <Confirmation>
              <p>
                项目已有更新。当前版本：{draft.latest.name} · {draft.latest.cwd} · 第 {draft.latest.revision} 版
              </p>
              <FieldDescription>草稿已保留，请比较后选择。</FieldDescription>
              <ConfirmationActions>
                <Button
                  type="button"
                  variant="outline"
                  disabled={blocked}
                  onClick={() => client.useLatest(draftKey, true)}
                >
                  保留草稿并采用最新版本
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={blocked}
                  onClick={() => client.useLatest(draftKey, false)}
                >
                  放弃草稿，读取最新
                </Button>
              </ConfirmationActions>
            </Confirmation>
          )}
          {draft.error && <FormError>{draft.error}</FormError>}
          {draft.notice && <FieldDescription role="status">{draft.notice}</FieldDescription>}
          <div className="flex flex-wrap items-center gap-2">
            {draft.pending ? (
              <Button type="button" variant="outline" disabled={!ready || draft.busy} onClick={() => void done(true)}>
                查询原项目操作
              </Button>
            ) : (
              <Button type="submit" disabled={blocked || !draft.cwd || !!draft.latest}>
                {draft.busy ? "正在保存…" : draft.base ? "保存项目" : "创建项目"}
              </Button>
            )}
          </div>
        </form>
      </ManagementBody>
    </section>
  );
}

const projectExecutionStatus: Partial<Record<StoredExecution["status"], { label: string; priority: number }>> = {
  running: { label: "执行中", priority: 3 },
  retrying: { label: "重试中", priority: 3 },
  unknown: { label: "执行待核对", priority: 4 },
  queued: { label: "排队中", priority: 2 },
  paused: { label: "已暂停", priority: 2 },
};
export function ProjectPage({
  client,
  project,
  conversations,
  nativeConversations = [],
  onNativeConversation,
  pending = [],
  executions = [],
  agents,
  ready,
  onEdit,
  onNewConversation,
  onNewNativeConversation,
  canResumeDraft = false,
  takeovers = [],
  onConversation,
  deviceLabel = "主 Server",
  knowledge,
  headingLevel = 1,
}: {
  client: ProjectClient;
  project: Project;
  conversations: readonly Conversation[];
  nativeConversations?: readonly NativeSessionDirectoryEntry[];
  onNativeConversation?(entry: NativeSessionDirectoryEntry): void;
  pending?: readonly StoredPendingRequest[];
  executions?: readonly StoredExecution[];
  agents: readonly Agent[];
  ready: boolean;
  onEdit: () => void;
  onNewConversation: () => void;
  onNewNativeConversation?(): void;
  canResumeDraft?: boolean;
  takeovers?: readonly BrowserTakeoverRequest[];
  onConversation: (conversation: Conversation) => void;
  deviceLabel?: string;
  knowledge?: { read(offset: number): Promise<KnowledgeList>; open(id: string): void };
  headingLevel?: 1 | 2;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    action = state.drafts.get(`archive:${project.id}`);
  const pendingIds = pendingConversationIds(pending, executions, takeovers);
  const executionLabels = new Map<string, { label: string; priority: number }>();
  for (const execution of executions) {
    const status = projectExecutionStatus[execution.status];
    if (status && status.priority > (executionLabels.get(execution.conversationId)?.priority ?? 0))
      executionLabels.set(execution.conversationId, status);
  }
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const defaultAgent = project.defaultAgentId ? agentsById.get(project.defaultAgentId) : undefined;
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section className="min-h-0 min-w-0 w-full flex-1 overflow-y-auto">
      <PanelHeader
        actions={
          <Button type="button" size="sm" variant="outline" disabled={!ready} onClick={onEdit}>
            项目设置
          </Button>
        }
      >
        <Heading>{project.name}</Heading>
        <FieldDescription>
          {project.group ? `${project.group} · ` : ""}
          {deviceLabel}
          {project.archived ? " · 已归档" : ""}
        </FieldDescription>
      </PanelHeader>
      <ManagementBody className="grid grid-cols-1 gap-4">
        <FieldDescription title={project.cwd}>{project.cwd}</FieldDescription>
        <p className="wrap-anywhere">
          默认 Agent：
          {project.defaultAgentId
            ? defaultAgent && !defaultAgent.archived
              ? (defaultAgent.name ?? defaultAgent.id)
              : "不可用，请重新选择"
            : "未指定"}
        </p>
        {knowledge && ready && <ProjectKnowledge key={project.id} {...knowledge} />}
        <FieldDescription>新会话默认使用此目录，已有会话保持各自的工作目录。</FieldDescription>
        <div className="flex flex-wrap items-center gap-2">
          {(!project.archived || canResumeDraft) && (
            <Button
              type="button"
              disabled={!ready || (!agents.length && !onNativeConversation)}
              onClick={onNewConversation}
            >
              {project.archived ? "继续已有草稿" : "项目中新建会话"}
            </Button>
          )}
          {onNewNativeConversation && !project.archived && (
            <Button type="button" variant="outline" disabled={!ready} onClick={onNewNativeConversation}>
              项目中新建原生会话
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"

            disabled={!ready || action?.busy || !!action?.pending}
            onClick={() => void client.archive(project)}
          >
            {project.archived ? "恢复项目" : "归档项目"}
          </Button>
        </div>
        {project.archived && <FieldDescription>归档仅整理列表；已有会话、执行与计划继续运行。</FieldDescription>}
        {action?.error && <FormError>{action.error}</FormError>}
        {action?.pending && (
          <Button
            type="button"
            variant="outline"

            disabled={!ready || action.busy}
            onClick={() => void client.check(`archive:${project.id}`)}
          >
            查询原归档操作
          </Button>
        )}
        <section className="grid min-w-0 grid-cols-1 gap-2" aria-label="项目会话">
          <PanelHeader>
            <h2>项目会话</h2>
          </PanelHeader>
          {conversations.length || nativeConversations.length ? (
            <ul className="min-w-0 space-y-1">
              {onNativeConversation &&
                nativeConversations.map((entry) => (
                  <li key={entry.id}>
                    <NativeNavigationRow entry={entry} onOpen={onNativeConversation} />
                  </li>
                ))}
              {recentConversations(conversations).map((conversation) => {
                const agent = agentsById.get(conversation.agentId);
                return (
                  <li key={conversation.id}>
                    <NavigationRow
                      icon={<AgentAvatar size="small" agent={agent ?? { name: conversation.agentId }} />}
                      primary={conversation.title ?? "会话"}
                      secondary={`${agent?.name ?? conversation.agentId} · ${conversation.cwd}`}
                      badges={
                        <>
                          {executionLabels.has(conversation.id) && (
                            <span className="inline-flex shrink-0 flex-wrap gap-1 ms-1.5">
                              {executionLabels.get(conversation.id)?.label}
                            </span>
                          )}
                          <ConversationStatusLabels {...conversationStatus(conversation, pendingIds)} />
                        </>
                      }
                      onClick={() => onConversation(conversation)}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <FieldDescription>还没有会话。选择一个 Agent，开始这个项目的工作。</FieldDescription>
          )}
        </section>
      </ManagementBody>
    </section>
  );
}

export function ProjectConversationForm({
  client,
  project,
  agents,
  bridge,
  ready,
  onCreated,
  onCancel,
  headingLevel = 1,
  idPrefix = "project-conversation",
}: {
  client: ProjectClient;
  project: Project;
  agents: readonly Agent[];
  bridge: Pick<DesktopBridge, "chooseDirectory">;
  ready: boolean;
  onCreated: (conversation: Conversation) => void;
  onCancel: () => void;
  headingLevel?: 1 | 2;
  idPrefix?: string;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    draft = state.conversations.get(project.id);
  const [picking, setPicking] = useState(false),
    [pickerError, setPickerError] = useState<string>();
  const alive = useRef(true);
  const identity = useRef("");
  identity.current = JSON.stringify(["conversation", project.id, draft?.id]);
  useEffect(() => {
    setPicking(false);
    setPickerError(undefined);
  }, [project.id, draft?.id]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const uniqueId = useId();
  const fieldId = (part: string) => `${idPrefix}-${uniqueId}-${part}`;
  if (!draft) return null;
  const blocked = !ready || draft.busy || !!draft.pending || picking;
  const done = async (check = false) => {
    const basis = identity.current;
    const conversation = await (check ? client.checkConversation(project.id) : client.createConversation(project.id));
    if (conversation && alive.current && identity.current === basis) onCreated(conversation);
  };
  return (
    <section className="min-h-0 min-w-0 w-full flex-1 overflow-y-auto">
      <ManagementBody>
        <PanelHeader back={{ label: "返回项目", onBack: onCancel }}>
          <Heading id={fieldId("title")}>新建项目会话</Heading>
          <FieldDescription>{project.name} · 创建后固定使用所选 Agent。</FieldDescription>
        </PanelHeader>
        <form
          className="grid grid-cols-1 gap-2 py-3"
          aria-labelledby={fieldId("title")}
          onSubmit={(event) => {
            event.preventDefault();
            void done();
          }}
        >
          <Field>
            <Label htmlFor={fieldId("agent")}>Agent</Label>
            <NativeSelect
              id={fieldId("agent")}
              name="project-conversation-agent"
              value={draft.agentId}
              disabled={blocked}
              required
              onChange={(event) => client.editConversation(project.id, { agentId: event.target.value })}
            >
              {!draft.agentId && <option value="">选择 Agent</option>}
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name ?? agent.id} · {agent.engine}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <Label htmlFor={fieldId("name")}>会话名称</Label>
            <Input
              id={fieldId("name")}
              name="project-conversation-name"
              autoFocus
              value={draft.title}
              maxLength={100}
              disabled={blocked}
              onChange={(event) => client.editConversation(project.id, { title: event.target.value })}
            />
          </Field>
          <Field>
            <Label htmlFor={fieldId("cwd")}>工作目录</Label>
            <FieldContent>
              <Input
                id={fieldId("cwd")}
                name="project-conversation-cwd"
                value={draft.cwd ?? project.cwd}
                readOnly
                aria-describedby={[fieldId("cwd-hint"), pickerError && fieldId("cwd-error")].filter(Boolean).join(" ")}
                aria-invalid={pickerError ? true : undefined}
              />
              <FieldDescription id={fieldId("cwd-hint")}>
                {draft.cwd ? "本次会话使用单独选择的目录。" : "使用项目在服务端保存的当前默认目录。"}
              </FieldDescription>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"

                  disabled={blocked}
                  onClick={() => {
                    const basis = identity.current;
                    setPicking(true);
                    setPickerError(undefined);
                    void bridge
                      .chooseDirectory()
                      .then(
                        (cwd) => {
                          if (cwd && alive.current && identity.current === basis)
                            client.editConversation(project.id, { cwd });
                        },
                        () => {
                          if (alive.current && identity.current === basis) setPickerError("无法选择目录，请重试。");
                        },
                      )
                      .finally(() => {
                        if (alive.current && identity.current === basis) setPicking(false);
                      });
                  }}
                >
                  选择其他目录
                </Button>
                {draft.cwd && (
                  <Button
                    type="button"
                    variant="ghost"

                    disabled={blocked}
                    onClick={() => client.editConversation(project.id, { cwd: undefined })}
                  >
                    使用项目默认目录
                  </Button>
                )}
              </div>
              {pickerError && <FieldError id={fieldId("cwd-error")}>{pickerError}</FieldError>}
            </FieldContent>
          </Field>
          {draft.error && <FormError>{draft.error}</FormError>}
          <div className="flex flex-wrap items-center gap-2">
            {draft.pending ? (
              <Button
                type="button"
                variant="outline"

                disabled={!ready || draft.busy}
                onClick={() => void done(true)}
              >
                核对原会话
              </Button>
            ) : (
              <Button type="submit" disabled={blocked || !draft.agentId}>
                创建项目会话
              </Button>
            )}
          </div>
        </form>
      </ManagementBody>
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
function ProjectKnowledge({ read, open }: { read(offset: number): Promise<KnowledgeList>; open(id: string): void }) {
  const [listing, setListing] = useState<KnowledgeList>();
  const [openList, setOpenList] = useState(false);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState(false);
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    if (!openList) return;
    let current = true;
    setError(false);
    setListing(undefined);
    void reader.current(offset).then(
      (value) => {
        if (current) setListing(value);
      },
      () => {
        if (current) setError(true);
      },
    );
    return () => {
      current = false;
    };
  }, [openList, offset]);
  return (
    <ConfirmationDisclosure onToggle={(event) => setOpenList(event.currentTarget.open)}>
      <ConfirmationSummary>关联知识库</ConfirmationSummary>
      <div className="grid min-w-0 grid-cols-1 gap-2 p-2">
        {error ? (
          <FormError>无法读取项目固定的文档。</FormError>
        ) : !listing ? (
          <FieldDescription role="status">正在读取关联文档…</FieldDescription>
        ) : !listing.documents.length ? (
          <FieldDescription>此项目暂无固定文档。</FieldDescription>
        ) : (
          <ul>
            {listing.documents.map((doc) => (
              <li key={doc.id}>
                <ItemButton size="compact" title={doc.title} onClick={() => open(doc.id)}>
                  <ItemContent>
                    <ItemTitle>{doc.title}</ItemTitle>
                  </ItemContent>
                </ItemButton>
              </li>
            ))}
          </ul>
        )}
        {(offset > 0 || listing?.hasMore) && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={offset === 0}
              onClick={() => setOffset((value) => value - 20)}
            >
              上一页
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!listing?.hasMore}
              onClick={() => setOffset((value) => value + 20)}
            >
              下一页
            </Button>
          </div>
        )}
      </div>
    </ConfirmationDisclosure>
  );
}
export function ConnectedProjectEditor(props: Omit<import("react").ComponentProps<typeof ProjectEditor>, "client">) {
  const { projectClient } = useWorkbenchClients();
  return <ProjectEditor {...props} client={projectClient} />;
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedProjectPage(props: Omit<import("react").ComponentProps<typeof ProjectPage>, "client">) {
  const { projectClient } = useWorkbenchClients();
  return <ProjectPage {...props} client={projectClient} />;
}
