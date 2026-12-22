import { Checkbox } from "../components/ui/checkbox";
import { type BackAction } from "../components/ui/back-button";
import { AgentAvatar, AgentProfileForm } from "./agent-profile";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../components/ui/tabs";
import type { ResourceClient } from "./resources/client";
import { AgentResources } from "./agent-resources";
import { IconButton } from "../components/ui/icon-button";
import { PanelHeader } from "../components/ui/panel";
import { ManagementBody, ManagementContent, ManagementLayout, ManagementNavigation } from "../components/ui/management";
import { Ellipsis } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useAction } from "../use-workbench";
import { useAgentDetailLeave, type AgentDetailLeaveRef } from "./agent-detail-leave";
import "./agent-configuration.css";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { parseAgentMemorySettings, type Agent, type AgentDocumentField } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { engineName } from "./engine-label";
import { AgentDocumentsClient, type AgentDocumentDraft } from "./agent-documents/client";
export function AgentConfiguration({
  client,
  agent,
  connection,
  onSetPaused,
  onSaveProfile,
  onSetArchived,
  resources,
  onManageResources,
  leaveRegistration,
  bindingDirty,
  ready = true,
  deviceLabel,
  headingLevel = 1,
  back,
}: {
  client: AgentDocumentsClient;
  agent: Agent;
  connection?: React.ReactNode;
  onSetArchived?: (archived: boolean) => Promise<unknown>;
  onSetPaused?: (paused: boolean) => Promise<unknown>;
  onSaveProfile?: (profile: import("@cwb/runtime-core").AgentProfileUpdate) => Promise<Agent>;
  resources?: ResourceClient;
  onManageResources?: () => void;
  leaveRegistration?: AgentDetailLeaveRef;
  bindingDirty?: () => boolean;
  ready?: boolean;
  deviceLabel?: string;
  headingLevel?: 1 | 2;
  back?: BackAction;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    documents = state.documents.get(agent.id),
    error = state.errors.get(agent.id),
    loading = state.loading.has(agent.id),
    prefix = useId(),
    Heading = headingLevel === 1 ? "h1" : "h2";
  const [tab, setTab] = useState("basic");
  const lifecycle = useAction();
  const [profileDirty, setProfileDirty] = useState(false);
  const basic = (
    <>
      {onSaveProfile && <AgentProfileForm agent={agent} ready={ready} save={onSaveProfile} onDirty={setProfileDirty} />}
      {connection}
    </>
  );
  const selection = () => resources?.getState().agents.get(agent.id);
  useAgentDetailLeave(
    leaveRegistration,
    deviceLabel ? "device-resources" : "local-resources",
    () =>
      !!(
        profileDirty ||
        bindingDirty?.() ||
        selection()?.dirty ||
        selection()?.busy ||
        selection()?.unknown ||
        (["memory-settings", "prompt", "memory"] as const).some((field) => {
          const draft = client.draft(agent.id, field);
          return draft && (draft.draft !== draft.baseline.text || draft.saving || draft.submitted);
        })
      ),
    () => !!selection()?.dirty && !selection()?.busy && !selection()?.unknown,
    () => resources?.discardAgentDraft(agent.id),
  );
  useEffect(() => {
    if (!ready) return;
    void client.load(agent.id);
    const focus = () => void client.load(agent.id);
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [client, agent.id, ready]);
  const documentEditor = (
    <>
      {" "}
      <Button type="button" variant="outline" disabled={!ready || loading} onClick={() => void client.load(agent.id)}>
        读取最新文件
      </Button>
      <p className="muted">文件独立保存在这个 Agent 下，切换工作目录不会搬动。外部修改会在重新读取时显示。</p>
      {!ready && <p role="status">当前设备不可写，已读取的内容和草稿仍可查看。</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {!documents && !error && <p role="status">正在读取配置…</p>}
      {documents?.writes.some((item) => item.state === "pending" || item.state === "conflict") && (
        <p role="status">有未确认或冲突的保存记录，请比较最新文件内容后继续。</p>
      )}
      {documents &&
        (["memory-settings", "prompt", "memory"] as const).map((field) => {
          const draft = client.draft(agent.id, field);
          return draft ? (
            <AgentDocumentEditor
              key={field}
              client={client}
              agentId={agent.id}
              field={field}
              draft={draft}
              path={field === "memory-settings" ? undefined : documents.paths[field]}
              ready={ready}
              loading={loading}
              prefix={prefix}
            />
          ) : null;
        })}
    </>
  );
  const identity = (
    <>
      <PanelHeader
        back={back}
        actions={
          (onSetArchived || onSetPaused) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="Agent 更多操作" icon={<Ellipsis />} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {onSetPaused && (
                  <DropdownMenuItem
                    disabled={!ready || lifecycle.busy}
                    onSelect={() =>
                      void lifecycle.run(async () => {
                        await onSetPaused(!agent.manuallyPaused);
                      })
                    }
                  >
                    {agent.manuallyPaused ? "恢复 Agent" : "暂停 Agent"}
                  </DropdownMenuItem>
                )}
                {onSetArchived && (
                  <DropdownMenuItem
                    className={agent.archived ? undefined : "agent-archive-action"}
                    disabled={!ready || lifecycle.busy}
                    onSelect={() =>
                      void lifecycle.run(async () => {
                        await onSetArchived(!agent.archived);
                      })
                    }
                  >
                    {agent.archived ? "恢复归档 Agent" : "归档 Agent"}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        <div className="agent-identity-byline">
          <AgentAvatar agent={agent} />
          <div>
            <Heading>{agent.name ?? "Agent"} 的配置</Heading>
            <p>
              {deviceLabel ? `${deviceLabel} · ` : ""}
              {engineName(agent.engine)} · 引擎固定
            </p>
          </div>
        </div>
      </PanelHeader>

      {agent.archived && <p role="status">此 Agent 已归档。</p>}
      {agent.manuallyPaused && <p role="status">已手动暂停，新任务排队等待恢复。</p>}
      {lifecycle.error && <p role="alert">{lifecycle.error}</p>}
    </>
  );
  return (
    <section className="agent-configuration @container/management">
      {resources && onManageResources ? (
        <ManagementLayout asChild>
          <Tabs orientation="vertical" className="agent-settings-layout" value={tab} onValueChange={setTab}>
            <ManagementNavigation asChild>
              <TabsList className="agent-settings-nav" aria-label="Agent 设置">
                <TabsTrigger value="basic">基本设置</TabsTrigger>
                <TabsTrigger value="documents">提示词与记忆</TabsTrigger>
                <TabsTrigger value="resources">Skills 与 MCP</TabsTrigger>
              </TabsList>
            </ManagementNavigation>
            <ManagementContent className="agent-settings-main">
              {identity}
              <TabsContent value="basic" forceMount hidden={tab !== "basic"}>
                {basic}
              </TabsContent>
              <TabsContent value="documents" forceMount hidden={tab !== "documents"}>
                {documentEditor}
              </TabsContent>
              <TabsContent value="resources" forceMount hidden={tab !== "resources"}>
                <AgentResources client={resources} agentId={agent.id} ready={ready} onManage={onManageResources} />
              </TabsContent>
            </ManagementContent>
          </Tabs>
        </ManagementLayout>
      ) : (
        <ManagementBody>
          {identity}
          {basic}
          {documentEditor}
        </ManagementBody>
      )}
    </section>
  );
}
export function AgentDocumentEditor({
  client,
  agentId,
  field,
  draft,
  path,
  ready,
  loading,
  prefix,
}: {
  client: AgentDocumentsClient;
  agentId: string;
  field: AgentDocumentField;
  draft: AgentDocumentDraft;
  path?: string;
  ready: boolean;
  loading: boolean;
  prefix: string;
}) {
  const label = field === "prompt" ? "提示词" : field === "memory" ? "Memory" : "记忆设置",
    id = `${prefix}-agent-${field}`;
  return (
    <form
      className="agent-document-editor"
      aria-label={`${label}编辑`}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void client.save(agentId, field);
      }}
    >
      {field === "memory-settings" ? <h3>{label}</h3> : <Label htmlFor={id}>{label}</Label>}
      {path && <p className="agent-document-path">{path}</p>}
      <p id={`${id}-hint`} className="muted">
        {field === "prompt"
          ? "仅在新建会话时生效；已有会话继续使用创建时的提示词。"
          : field === "memory"
            ? "开启长期记忆后，普通私聊的下一轮会读取已保存内容。"
            : "两项默认关闭，仅用于普通私聊。已有执行的重试沿用原来的背景。"}
      </p>
      <div className={draft.latest ? "agent-document-comparison" : undefined}>
        {field === "memory-settings" ? (
          <MemoryOptions
            text={draft.draft}
            onChange={(text) => client.edit(agentId, field, text)}
            disabled={!ready || draft.saving}
          />
        ) : (
          <Textarea
            id={id}
            placeholder={field === "prompt" ? "例如：回答时先核对项目文档。" : undefined}
            name={field}
            value={draft.draft}
            onChange={(event) => client.edit(agentId, field, event.target.value)}
            aria-describedby={`${id}-hint`}
            maxLength={1000000}
            rows={field === "prompt" ? 8 : 6}
          />
        )}
        {draft.latest && (
          <div>
            {field === "memory-settings" ? (
              <fieldset>
                <legend>最新记忆设置</legend>
                <MemoryOptions text={draft.latest.text} disabled />
              </fieldset>
            ) : (
              <>
                <Label htmlFor={`${id}-latest`}>文件中的最新{label}</Label>
                <Textarea id={`${id}-latest`} value={draft.latest.text} readOnly rows={field === "prompt" ? 8 : 6} />
              </>
            )}
          </div>
        )}
      </div>
      {draft.draft !== draft.baseline.text && <p className="field-hint">有未保存的修改</p>}
      {draft.error && (
        <p role="alert" className="form-error">
          {draft.error}
        </p>
      )}
      {draft.notice && <p role="status">{draft.notice}</p>}
      {draft.submitted && (
        <div className="agent-file-conflict" role="status">
          <p>原提交结果未确认，草稿已保留；核对前不会重复提交。</p>
          <Button
            type="button"
            variant="outline"
            disabled={!ready || loading || draft.saving}
            onClick={() => void client.load(agentId)}
          >
            只读核对{label}
          </Button>
        </div>
      )}
      {draft.latest && (
        <div className="agent-file-conflict">
          <p role="status">文件已变化，草稿已保留。请先比较最新内容。</p>
          <div className="agent-document-actions">
            <Button
              type="button"
              variant="outline"
              disabled={draft.saving}
              onClick={() => client.useLatest(agentId, field, false)}
            >
              使用文件内容
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={draft.saving}
              onClick={() => client.useLatest(agentId, field, true)}
            >
              已比较，保留草稿
            </Button>
          </div>
        </div>
      )}
      <div className="agent-document-actions">
        <Button
          type="submit"
          disabled={
            !ready || draft.saving || !!draft.latest || !!draft.submitted || draft.draft === draft.baseline.text
          }
        >
          {draft.saving ? "正在保存…" : `保存${label}`}
        </Button>
      </div>
    </form>
  );
}

function MemoryOptions({
  text,
  onChange,
  disabled,
}: {
  text: string;
  onChange?: (text: string) => void;
  disabled: boolean;
}) {
  const settings = parseAgentMemorySettings(text);
  const memoryId = useId();
  return (
    <div>
      <div className="relative flex items-center gap-2">
        <Checkbox
          id={`${memoryId}-long`}
          checked={settings.memory}
          disabled={disabled}
          onCheckedChange={(checked) =>
            onChange?.(JSON.stringify({ memory: checked === true, recent: settings.recent }))
          }
        />
        <Label htmlFor={`${memoryId}-long`}>启用长期记忆，允许按明确交办记住结论</Label>
      </div>
      <div className="relative flex items-center gap-2">
        <Checkbox
          id={`${memoryId}-recent`}
          checked={settings.recent}
          disabled={disabled}
          onCheckedChange={(checked) =>
            onChange?.(JSON.stringify({ memory: settings.memory, recent: checked === true }))
          }
        />
        <Label htmlFor={`${memoryId}-recent`}>使用同项目、同目录的近期私聊摘录</Label>
      </div>
    </div>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedAgentConfiguration(
  props: Omit<import("react").ComponentProps<typeof AgentConfiguration>, "client">,
) {
  const { agentDocumentsClient, resourceClient } = useWorkbenchClients();
  return <AgentConfiguration {...props} client={agentDocumentsClient} resources={resourceClient} />;
}
