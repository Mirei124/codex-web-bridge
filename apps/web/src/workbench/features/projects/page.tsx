import { NativeSelect } from "../../components/ui/native-select";
import { AgentAvatar } from "../agent-profile";
import {
  ConversationStatusLabels,
  conversationStatus,
  pendingConversationIds,
  recentConversations,
} from "../../navigation/conversation-status";
import type { BrowserTakeoverRequest, StoredExecution, StoredPendingRequest } from "@cwb/runtime-core";
import { useWorkbenchClients } from "../../clients-context";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, Conversation, KnowledgeList, Project } from "@cwb/runtime-core";
import { PanelHeader } from "../../components/ui/panel";
import "./project-page.css";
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
  deviceLabel = "主 Server ",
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
  const fieldId = (part: string) => `${idPrefix}-${part}`;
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
    <section className="creation-pane project-editor">
      <PanelHeader back={{ label: backLabel, onBack: onCancel }}>
        <Heading id={fieldId("form-title")}>{draft.base ? "项目设置" : "新建项目"}</Heading>
        <p className="muted">
          {deviceLabel}项目
          {draft.base ? "，Agent 可在不同项目中复用。" : "：选择目录即可创建，名称默认使用目录名，也可自行修改。"}
        </p>
      </PanelHeader>
      <form
        aria-labelledby={fieldId("form-title")}
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked) void done();
        }}
      >
        <div className="field">
          <Label htmlFor={fieldId("cwd")}>默认工作目录</Label>
          <div className="directory-field">
            <Input
              id={fieldId("cwd")}
              name="project-cwd"
              value={draft.cwd}
              readOnly
              placeholder={`选择${deviceLabel}文件夹`}
              aria-describedby={fieldId("cwd-hint")}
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
          <p id={fieldId("cwd-hint")} className="field-hint">
            仅作为新会话的默认目录；修改不会切换已有会话。
          </p>
        </div>
        <div className="field">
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
        </div>
        <label className="field">
          默认 Agent（可选）
          <NativeSelect
            disabled={fieldsBlocked}
            value={draft.defaultAgentId ?? ""}
            onChange={(event) => client.edit(draftKey, { defaultAgentId: event.currentTarget.value || undefined })}
          >
            <option value="">不指定</option>
            {draft.defaultAgentId && !agents.some((agent) => agent.id === draft.defaultAgentId && !agent.archived) && (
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
        </label>
        <div className="field">
          <Label htmlFor={fieldId("group")}>分组（可选）</Label>
          <Input
            id={fieldId("group")}
            name="project-group"
            value={draft.group}
            maxLength={100}
            disabled={fieldsBlocked}
            onChange={(event) => client.edit(draftKey, { group: event.target.value })}
          />
        </div>
        {draft.latest && (
          <div className="project-conflict">
            <p>
              项目已有更新。当前版本：{draft.latest.name} · {draft.latest.cwd} · 第 {draft.latest.revision} 版
            </p>
            <p>草稿已保留，请比较后选择。</p>
            <Button type="button" variant="outline" disabled={blocked} onClick={() => client.useLatest(draftKey, true)}>
              保留草稿并采用最新版本
            </Button>
            <Button type="button" variant="ghost" disabled={blocked} onClick={() => client.useLatest(draftKey, false)}>
              放弃草稿，读取最新
            </Button>
          </div>
        )}
        {(draft.error || pickerError) && (
          <p role="alert" className="form-error">
            {draft.error ?? pickerError}
          </p>
        )}
        {draft.notice && (
          <p role="status" className="field-hint">
            {draft.notice}
          </p>
        )}
        <div className="form-actions">
          {draft.pending ? (
            <Button type="button" variant="outline" disabled={!ready || draft.busy} onClick={() => void done(true)}>
              查询原项目操作
            </Button>
          ) : (
            <Button
              type="submit"
              variant="outline"

              disabled={blocked || !draft.cwd || !!draft.latest}
            >
              {draft.busy ? "正在保存…" : draft.base ? "保存项目" : "创建项目"}
            </Button>
          )}
        </div>
      </form>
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
  pending = [],
  executions = [],
  agents,
  ready,
  onEdit,
  onNewConversation,
  canResumeDraft = false,
  takeovers = [],
  onConversation,
  deviceLabel = "本机",
  knowledge,
  headingLevel = 1,
}: {
  client: ProjectClient;
  project: Project;
  conversations: readonly Conversation[];
  pending?: readonly StoredPendingRequest[];
  executions?: readonly StoredExecution[];
  agents: readonly Agent[];
  ready: boolean;
  onEdit: () => void;
  onNewConversation: () => void;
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
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section className="project-page">
      <PanelHeader
        className="project-panel-header"
        actions={
          <Button type="button" size="sm" variant="outline" disabled={!ready} onClick={onEdit}>
            项目设置
          </Button>
        }
      >
        <Heading>{project.name}</Heading>
        <p className="muted">
          {project.group ? `${project.group} · ` : ""}
          {deviceLabel}
          {project.archived ? " · 已归档" : ""}
        </p>
      </PanelHeader>
      <div className="project-overview">
        <p className="project-directory">{project.cwd}</p>
        <p>
          默认 Agent：
          {project.defaultAgentId
            ? (agents.find((agent) => agent.id === project.defaultAgentId && !agent.archived)?.name ??
              agents.find((agent) => agent.id === project.defaultAgentId && !agent.archived)?.id ??
              "不可用，请重新选择")
            : "未指定"}
        </p>
        {knowledge && ready && <ProjectKnowledge key={project.id} {...knowledge} />}
        <p className="field-hint">新会话默认使用此目录，已有会话保持各自的工作目录。</p>
        <div className="form-actions">
          {(!project.archived || canResumeDraft) && (
            <Button type="button" disabled={!ready || !agents.length} onClick={onNewConversation}>
              {project.archived ? "继续已有草稿" : "项目中新建会话"}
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
        {project.archived && <p className="field-hint">归档仅整理列表；已有会话、执行与计划继续运行。</p>}
        {action?.error && (
          <p role="alert" className="form-error">
            {action.error}
          </p>
        )}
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
        <section className="project-conversation-section" aria-label="项目会话">
          <h2>项目会话</h2>
          {conversations.length ? (
            <ul className="project-conversations">
              {recentConversations(conversations).map((conversation) => (
                <li key={conversation.id}>
                  <button type="button" onClick={() => onConversation(conversation)}>
                    <strong>
                      {conversation.title ?? "会话"}
                      {executionLabels.has(conversation.id) && (
                        <span className="conversation-status-labels">
                          {executionLabels.get(conversation.id)?.label}
                        </span>
                      )}
                      <ConversationStatusLabels {...conversationStatus(conversation, pendingIds)} />
                    </strong>
                    <span className="project-conversation-byline">
                      <AgentAvatar
                        agent={agents.find((x) => x.id === conversation.agentId) ?? { name: conversation.agentId }}
                      />
                      <span>
                        {agents.find((x) => x.id === conversation.agentId)?.name ?? conversation.agentId} ·{" "}
                        {conversation.cwd}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">还没有会话。选择一个 Agent，开始这个项目的工作。</p>
          )}
        </section>
      </div>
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
  const fieldId = (part: string) => `${idPrefix}-${part}`;
  if (!draft) return null;
  const blocked = !ready || draft.busy || !!draft.pending || picking;
  const done = async (check = false) => {
    const basis = identity.current;
    const conversation = await (check ? client.checkConversation(project.id) : client.createConversation(project.id));
    if (conversation && alive.current && identity.current === basis) onCreated(conversation);
  };
  return (
    <section className="creation-pane">
      <PanelHeader back={{ label: "返回项目", onBack: onCancel }}>
        <Heading id={fieldId("title")}>新建项目会话</Heading>
        <p className="muted">{project.name} · 创建后固定使用所选 Agent。</p>
      </PanelHeader>
      <form
        aria-labelledby={fieldId("title")}
        onSubmit={(event) => {
          event.preventDefault();
          void done();
        }}
      >
        <div className="field">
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
        </div>
        <div className="field">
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
        </div>
        <div className="field">
          <Label htmlFor={fieldId("cwd")}>工作目录</Label>
          <Input id={fieldId("cwd")} name="project-conversation-cwd" value={draft.cwd ?? project.cwd} readOnly />
          <p className="field-hint">
            {draft.cwd ? "本次会话使用单独选择的目录。" : "使用项目在服务端保存的当前默认目录。"}
          </p>
          <div className="form-actions">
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
        </div>
        {(draft.error || pickerError) && (
          <p role="alert" className="form-error">
            {draft.error ?? pickerError}
          </p>
        )}
        <div className="form-actions">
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
    <details onToggle={(event) => setOpenList(event.currentTarget.open)}>
      <summary>关联知识库</summary>
      {error ? (
        <p role="alert">无法读取项目固定的文档。</p>
      ) : !listing ? (
        <p role="status">正在读取关联文档…</p>
      ) : !listing.documents.length ? (
        <p>此项目暂无固定文档。</p>
      ) : (
        <ul>
          {listing.documents.map((doc) => (
            <li key={doc.id}>
              <Button type="button" variant="ghost" onClick={() => open(doc.id)}>
                {doc.title}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {(offset > 0 || listing?.hasMore) && (
        <div className="form-actions">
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
    </details>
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
