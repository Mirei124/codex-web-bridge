import { Checkbox } from "../components/ui/checkbox";
import { type BackAction } from "../components/ui/back-button";
import type { AgentProfileDrafts } from "./agent-profile-drafts";
import { AgentAvatar } from "./agent-profile";
import { AgentBasicSettings } from "./agent-basic-settings";
import { usePrimaryAgentBinding, type AgentBinding, type PrimaryAgentBindingOptions } from "./engine-binding";
import { TabsList, TabsTrigger, TabsContent } from "../components/ui/tabs";
import type { ResourceClient } from "./resources/client";
import { AgentResources, AgentResourcesReload } from "./agent-resources";
import { IconButton } from "../components/ui/icon-button";
import { PanelHeader } from "../components/ui/panel";
import { ManagementBody, ManagementContent, ManagementTabs, ManagementNavigation } from "../components/ui/management";
import { Ellipsis, RefreshCw, TriangleAlert } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useAction } from "../use-workbench";
import { useAgentDetailLeave, type AgentDetailLeaveRef } from "./agent-detail-leave";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { parseAgentMemorySettings, type Agent, type AgentDocumentField } from "@cwb/runtime-core";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationDisclosure,
  ConfirmationSummary,
} from "../components/ui/confirmation";
import { FieldDescription } from "../components/ui/field-description";
import { FormError } from "../components/ui/status";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { TextPreview } from "../components/ui/text-preview";
import { engineName } from "./engine-label";
import { AgentDocumentsClient, type AgentDocumentDraft } from "./agent-documents/client";
export function AgentConfiguration({
  client,
  agent,
  connection,
  primaryConnection,
  onSetPaused,
  onSaveProfile,
  profileDrafts,
  profileScope,
  onSetArchived,
  resources,
  leaveRegistration,
  bindingDirty,
  ready = true,
  deviceLabel,
  headingLevel = 1,
  back,
  embedded = false,
}: {
  client: AgentDocumentsClient;
  agent: Agent;
  connection?: AgentBinding;
  primaryConnection?: PrimaryAgentBindingOptions;
  onSetArchived?: (archived: boolean) => Promise<unknown>;
  onSetPaused?: (paused: boolean) => Promise<unknown>;
  profileDrafts?: AgentProfileDrafts;
  profileScope?: string;
  onSaveProfile?: (profile: import("@cwb/runtime-core").AgentProfileUpdate) => Promise<Agent>;
  resources?: ResourceClient;
  leaveRegistration?: AgentDetailLeaveRef;
  bindingDirty?: () => boolean;
  ready?: boolean;
  deviceLabel?: string;
  headingLevel?: 1 | 2;
  back?: BackAction;
  embedded?: boolean;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    documents = state.documents.get(agent.id),
    error = state.errors.get(agent.id),
    loading = state.loading.has(agent.id),
    prefix = useId(),
    Heading = headingLevel === 1 ? "h1" : "h2";
  const [tab, setTab] = useState("basic");
  const lifecycle = useAction();
  const [basicDirty, setBasicDirty] = useState(false);
  const [savingBasic, setSavingBasic] = useState(false);
  const primaryBinding = usePrimaryAgentBinding(primaryConnection, agent.id, agent.engine, profileScope);
  const binding = connection ?? primaryBinding;
  const basic = (
    <AgentBasicSettings
      key={profileScope}
      agent={agent}
      ready={ready}
      save={onSaveProfile}
      onDirty={setBasicDirty}
      onSaving={setSavingBasic}
      drafts={profileDrafts}
      scope={profileScope}
      binding={binding}
    />
  );
  const selection = () => resources?.getState().agents.get(agent.id);
  useAgentDetailLeave(
    leaveRegistration,
    deviceLabel ? "device-resources" : "local-resources",
    () =>
      !!(
        basicDirty ||
        savingBasic ||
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
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <Button
        type="button"
        className="justify-self-start"
        variant="outline"
        disabled={!ready || loading}
        onClick={() => void client.load(agent.id, true)}
      >
        读取最新文件
      </Button>
      <FieldDescription>
        文件独立保存在这个 Agent 下，切换工作目录不会搬动。外部修改会在重新读取时显示。
      </FieldDescription>
      {!ready && <FieldDescription role="status">当前设备不可写，已读取的内容和草稿仍可查看。</FieldDescription>}
      {error && <FormError>{error}</FormError>}
      {!documents && !error && <FieldDescription role="status">正在读取配置…</FieldDescription>}
      {documents?.writes.some((item) => item.state === "pending" || item.state === "conflict") && (
        <FieldDescription role="status">有未确认或冲突的保存记录，请比较最新文件内容后继续。</FieldDescription>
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
      {documents?.memoryUndo && (
        <MemoryUndoPanel agentId={agent.id} records={documents.memoryUndo} client={client} ready={ready && !loading} />
      )}
    </div>
  );
  const identity = (
    <>
      <PanelHeader
        back={back}
        actions={
          <>
            {tab === "basic" && binding && (
              <IconButton
                label="重新核对连接配置"
                icon={<RefreshCw />}
                tooltip
                disabled={!ready || binding.busy || savingBasic}
                onClick={binding.refresh}
              />
            )}
            {tab === "resources" && resources && (
              <AgentResourcesReload client={resources} agentId={agent.id} ready={ready} />
            )}
            {(onSetArchived || onSetPaused) && (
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
                      variant={agent.archived ? "default" : "destructive"}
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
            )}
          </>
        }
      >
        <div className="flex min-w-0 items-center gap-3">
          <AgentAvatar agent={agent} size="title" />
          <div className="min-w-0 wrap-anywhere">
            <Heading>{agent.name ?? "Agent"} 的配置</Heading>
            <FieldDescription>
              {deviceLabel ? `${deviceLabel} · ` : ""}
              {engineName(agent.engine)} · 引擎固定
            </FieldDescription>
          </div>
        </div>
      </PanelHeader>

      {agent.archived && (
        <FieldDescription role="status" className="flex items-center gap-1.5">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />此 Agent 已归档。
        </FieldDescription>
      )}
      {agent.manuallyPaused && <FieldDescription role="status">已手动暂停，新任务排队等待恢复。</FieldDescription>}
      {lifecycle.error && <FormError>{lifecycle.error}</FormError>}
    </>
  );
  const navigation = (
    <TabsList variant={embedded ? "default" : "navigation"} aria-label="Agent 设置">
      <TabsTrigger variant={embedded ? "default" : "navigation"} value="basic">
        基本设置
      </TabsTrigger>
      <TabsTrigger variant={embedded ? "default" : "navigation"} value="documents">
        提示词与记忆
      </TabsTrigger>
      <TabsTrigger variant={embedded ? "default" : "navigation"} value="resources">
        Skills 与 MCP
      </TabsTrigger>
    </TabsList>
  );
  return (
    <section className="agent-configuration @container/management flex h-full min-h-0 min-w-0 flex-col overflow-auto in-[.remote-workspace]:h-auto in-[.remote-workspace]:overflow-visible in-[.remote-workspace]:flex-none">
      {resources ? (
        <ManagementTabs orientation={embedded ? "horizontal" : undefined} value={tab} onValueChange={setTab}>
          {embedded ? (
            <div
              className="w-fit max-w-full shrink-0 overflow-x-auto scroll-px-1.5"
              onFocus={(event) => {
                const { clientWidth, scrollWidth } = event.currentTarget;
                if (scrollWidth > clientWidth) event.target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
              }}
            >
              {navigation}
            </div>
          ) : (
            <ManagementNavigation asChild>{navigation}</ManagementNavigation>
          )}
          <ManagementContent>
            {identity}
            <TabsContent
              value="basic"
              forceMount
              hidden={tab !== "basic"}
              className={tab !== "basic" ? "hidden" : undefined}
            >
              {basic}
            </TabsContent>
            <TabsContent
              value="documents"
              forceMount
              hidden={tab !== "documents"}
              className={tab !== "documents" ? "hidden" : undefined}
            >
              {documentEditor}
            </TabsContent>
            <TabsContent
              value="resources"
              forceMount
              hidden={tab !== "resources"}
              className={tab !== "resources" ? "hidden" : undefined}
            >
              <AgentResources client={resources} agentId={agent.id} ready={ready} />
            </TabsContent>
          </ManagementContent>
        </ManagementTabs>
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
      className="grid min-w-0 grid-cols-1 gap-3 py-3"
      aria-label={`${label}编辑`}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void client.save(agentId, field);
      }}
    >
      {field === "memory-settings" ? <h3>{label}</h3> : <Label htmlFor={id}>{label}</Label>}
      {path && <FieldDescription title={path}>{path}</FieldDescription>}
      <FieldDescription id={`${id}-hint`}>
        {field === "prompt"
          ? "仅在新建会话时生效；已有会话继续使用创建时的提示词。"
          : field === "memory"
            ? "开启长期记忆后，普通私聊的下一轮会读取已保存内容。"
            : "记忆选项默认关闭，仅用于普通私聊。已有执行的重试沿用原来的背景。"}
      </FieldDescription>
      <div
        data-comparison={draft.latest ? "true" : undefined}
        className={
          draft.latest ? "@container grid min-w-0 grid-cols-1 gap-3 @min-field-horizontal:grid-cols-2" : "min-w-0"
        }
      >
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
      {draft.draft !== draft.baseline.text && <FieldDescription>有未保存的修改</FieldDescription>}
      {draft.error && <FormError>{draft.error}</FormError>}
      {draft.notice && <FieldDescription role="status">{draft.notice}</FieldDescription>}
      {draft.submitted && (
        <Confirmation role="status">
          <p>原提交结果未确认，草稿已保留；核对前不会重复提交。</p>
          <Button
            type="button"
            variant="outline"
            disabled={!ready || loading || draft.saving}
            onClick={() => void client.load(agentId)}
          >
            只读核对{label}
          </Button>
        </Confirmation>
      )}
      {draft.latest && (
        <Confirmation>
          <p role="status">文件已变化，草稿已保留。请先比较最新内容。</p>
          <ConfirmationActions>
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
          </ConfirmationActions>
        </Confirmation>
      )}
      <ConfirmationActions>
        <Button
          type="submit"
          disabled={
            !ready || draft.saving || !!draft.latest || !!draft.submitted || draft.draft === draft.baseline.text
          }
        >
          {draft.saving ? "正在保存…" : `保存${label}`}
        </Button>
      </ConfirmationActions>
    </form>
  );
}

function MemoryUndoPanel({
  agentId,
  records,
  client,
  ready,
}: {
  agentId: string;
  records: readonly import("@cwb/runtime-core").AgentMemoryUndo[];
  client: AgentDocumentsClient;
  ready: boolean;
}) {
  const input = client.draft(agentId, "memory");
  const operation = client.getState().undo.get(agentId);
  const disabled =
    !ready ||
    !input ||
    input.saving ||
    !!input.submitted ||
    !!input.latest ||
    input.draft !== input.baseline.text ||
    !!operation?.busy;
  return (
    <ConfirmationDisclosure>
      <ConfirmationSummary>记忆撤销记录</ConfirmationSummary>
      <Confirmation>
        {!records.length && <FieldDescription>暂无可撤销的记忆。</FieldDescription>}
        {operation?.error && <FormError>{operation.error}</FormError>}
        {operation?.notice && <FieldDescription role="status">{operation.notice}</FieldDescription>}
        {operation?.unknown && (
          <ConfirmationActions>
            <Button
              variant="outline"
              type="button"
              disabled={!ready || operation.busy}
              onClick={() => void client.load(agentId, true)}
            >
              只读核对记忆撤销
            </Button>
          </ConfirmationActions>
        )}
        {input && input.draft !== input.baseline.text && (
          <FieldDescription>请先处理未保存的记忆草稿，再撤销记录。</FieldDescription>
        )}
        {records.map(({ id, key, previous }) => (
          <ConfirmationDisclosure key={id}>
            <ConfirmationSummary>{key}</ConfirmationSummary>
            <Confirmation>
              {previous === null ? (
                <FieldDescription>上一版没有此条记忆。</FieldDescription>
              ) : (
                <TextPreview label={`上一版记忆 ${key}`} text={previous} />
              )}
              <ConfirmationActions>
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled || operation?.unknown || (operation?.id === id && operation.applied)}
                  onClick={() => void client.undoMemory(agentId, { id, key })}
                >
                  撤销记忆 {key}
                </Button>
              </ConfirmationActions>
            </Confirmation>
          </ConfirmationDisclosure>
        ))}
      </Confirmation>
    </ConfirmationDisclosure>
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
    <div className="grid gap-2">
      <div className="relative flex items-center gap-2">
        <Checkbox
          id={`${memoryId}-long`}
          checked={settings.memory}
          disabled={disabled}
          onCheckedChange={(checked) => onChange?.(JSON.stringify({ ...settings, memory: checked === true }))}
        />
        <Label htmlFor={`${memoryId}-long`}>启用长期记忆，允许按明确交办记住结论</Label>
      </div>
      <div className="relative flex items-center gap-2">
        <Checkbox
          id={`${memoryId}-proactive`}
          checked={settings.proactive === true}
          disabled={disabled || !settings.memory}
          onCheckedChange={(checked) => onChange?.(JSON.stringify({ ...settings, proactive: checked === true }))}
        />
        <Label htmlFor={`${memoryId}-proactive`}>主动整理长期偏好与结论</Label>
      </div>
      <div className="relative flex items-center gap-2">
        <Checkbox
          id={`${memoryId}-recent`}
          checked={settings.recent}
          disabled={disabled}
          onCheckedChange={(checked) => onChange?.(JSON.stringify({ ...settings, recent: checked === true }))}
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
  const { agentDocumentsClient, resourceClient, agentProfiles } = useWorkbenchClients();
  return (
    <AgentConfiguration
      {...props}
      client={agentDocumentsClient}
      resources={resourceClient}
      profileDrafts={agentProfiles}
    />
  );
}
