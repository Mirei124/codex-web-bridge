import { Checkbox } from "../components/ui/checkbox";
import { NativeSelect } from "../components/ui/native-select";
import { Field } from "../components/ui/field";
import { managementBodyClassName } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { AgentAvatarPicker } from "./agent-profile";
import "../components/management.css";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useMemo, useId, useState, useSyncExternalStore } from "react";
import type { Agent, AgentSetupReceipt, EngineAvailability } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Label } from "../components/ui/label";
import { AgentSetupClient } from "./agent-setup/client";
export function CreateAgent({
  bridge,
  client: providedClient,
  onCreated,
  onCancel,
  backLabel = "返回",
  onConfigure,
  engines,
  firstAgent,
  writable = true,
  deviceLabel,
}: {
  bridge: AgentSetupClient["bridge"];
  firstAgent?: boolean;
  writable?: boolean;
  deviceLabel?: string;
  client?: AgentSetupClient;
  engines: readonly EngineAvailability[];
  onCreated: (agent: Agent, receipt: Extract<AgentSetupReceipt, { state: "accepted" }>) => void;
  onCancel: () => void;
  backLabel?: string;
  onConfigure?: () => void;
}) {
  const client = useMemo(() => providedClient ?? new AgentSetupClient(bridge), [providedClient, bridge]);
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [tab, setTab] = useState<"basic" | "documents" | "resources">("basic");
  const resources = state.resources;
  useEffect(() => {
    if (more && tab === "resources") void client.loadResources();
  }, [client, more, tab, state.agentId]);
  useEffect(() => client.firstAgent(firstAgent), [client, firstAgent]);
  useEffect(() => client.start(), [client]);
  useEffect(() => client.engines(engines), [client, engines]);
  useEffect(() => {
    if (state.receipt) onCreated(state.receipt.agent, state.receipt);
  }, [state.receipt]);
  const available = engines.some((value) => value.id === state.engine && value.available),
    locked = !writable || state.busy || !!state.pending || !!state.receipt;
  const profiles = state.profiles.filter((value) => value.engine === state.engine),
    selected = profiles.find((value) => value.id === state.configurationId);
  return (
    <section className={`${managementBodyClassName} creation-pane agent-creation`}>
      <PanelHeader back={{ label: more ? "返回简表" : backLabel, onBack: more ? () => setMore(false) : onCancel }}>
        <h1 id={`${prefix}-title`}>{deviceLabel ? "创建远端 Agent" : "新建 Agent"}</h1>
        {deviceLabel && <p>执行设备 {deviceLabel}</p>}
        <p className="muted">选择引擎配置后即可开始聊天。Agent 的引擎创建后固定。</p>
      </PanelHeader>
      <form
        aria-labelledby={`${prefix}-title`}
        onSubmit={(event) => {
          event.preventDefault();
          if (available && writable && !avatarBusy && !state.resourcesLoading) void client.submit();
        }}
      >
        {more && (
          <div className="segmented-control mb-3" role="group" aria-label="创建设置">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={tab === "basic"}
              onClick={() => setTab("basic")}
            >
              基本设置
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={tab === "documents"}
              onClick={() => setTab("documents")}
            >
              提示词与记忆
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={tab === "resources"}
              onClick={() => setTab("resources")}
            >
              Skills / MCP
            </Button>
          </div>
        )}
        <div hidden={more && tab !== "basic"}>
          <Field>
            <Label htmlFor={`${prefix}-name`}>名称</Label>
            <Input
              id={`${prefix}-name`}
              name="agentName"
              value={state.name}
              maxLength={100}
              autoFocus
              autoComplete="off"
              disabled={locked}
              onChange={(event) => client.change({ name: event.target.value })}
            />
          </Field>
          <Field>
            <Label htmlFor={`${prefix}-engine`}>执行引擎</Label>
            <NativeSelect
              id={`${prefix}-engine`}
              name="engine"
              value={state.engine}
              disabled={locked}
              onChange={(event) => client.change({ engine: event.target.value as "codex" | "claude" })}
            >
              {!state.engine && <option value="">选择已安装的引擎</option>}
              {(["codex", "claude"] as const).map((engine) => (
                <option
                  key={engine}
                  value={engine}
                  disabled={!engines.some((value) => value.id === engine && value.available)}
                >
                  {engine === "claude" ? "Claude" : "Codex"}
                  {engines.some((value) => value.id === engine && value.available) ? "" : "（未安装）"}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <AgentAvatarPicker
            name={state.name}
            avatar={state.avatar}
            disabled={locked}
            onBusy={setAvatarBusy}
            onChange={(avatar) => {
              if (client.getState().agentId === state.agentId) client.change({ avatar: avatar ?? undefined });
            }}
          />
          <Field>
            {profiles.length > 0 ? <Label htmlFor={`${prefix}-configuration`}>引擎配置</Label> : <span>引擎配置</span>}
            {profiles.length > 0 ? (
              <NativeSelect
                id={`${prefix}-configuration`}
                name="configuration"
                value={state.configurationId ?? ""}
                disabled={locked || state.loading}
                onChange={(event) => client.change({ configurationId: event.target.value || null })}
              >
                <option value="">稍后配置（暂不能发送消息）</option>
                {state.configurationId && !selected && (
                  <option value={state.configurationId}>原配置不可用，请重新选择</option>
                )}
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name} · {profile.model}
                  </option>
                ))}
              </NativeSelect>
            ) : onConfigure ? (
              <Button type="button" variant="outline" disabled={locked} onClick={onConfigure}>
                导入或新建引擎配置
              </Button>
            ) : null}
          </Field>
          <Field>
            <div className="relative flex items-center gap-2 col-span-full">
              <Checkbox
                id={`${prefix}-default`}
                name="setDefault"
                checked={firstAgent || !!state.setDefault}
                disabled={locked || state.loading || firstAgent}
                onCheckedChange={(checked) => client.change({ setDefault: checked === true })}
              />
              <Label htmlFor={`${prefix}-default`}>
                {firstAgent ? "首个 Agent 自动设为默认" : "设为默认 Agent，后续新会话自动使用"}
              </Label>
            </div>
          </Field>
        </div>
        {more && tab === "documents" && (
          <>
            <div className="field">
              <Label htmlFor={`${prefix}-prompt`}>提示词</Label>
              <Textarea
                id={`${prefix}-prompt`}
                value={state.initialPrompt}
                disabled={locked}
                onChange={(event) => client.change({ initialPrompt: event.target.value })}
              />
            </div>
            <div className="field">
              <Label htmlFor={`${prefix}-memory`}>记忆</Label>
              <Textarea
                id={`${prefix}-memory`}
                value={state.initialMemory}
                disabled={locked}
                onChange={(event) => client.change({ initialMemory: event.target.value })}
              />
            </div>
          </>
        )}
        {more && tab === "resources" && (
          <fieldset disabled={locked}>
            <legend>为 Agent 选择资源</legend>
            {state.resourcesError ? (
              <p role="alert">
                无法读取设备资源。{" "}
                <Button type="button" onClick={() => void client.loadResources()}>
                  重试
                </Button>
              </p>
            ) : state.resourcesLoading || !resources ? (
              <p role="status">正在读取设备资源…</p>
            ) : !resources.length ? (
              <p>此设备尚未注册 Skill 或 MCP。</p>
            ) : (
              resources.map((resource) => (
                <div className="mb-2 flex items-center gap-2 relative" key={resource.id}>
                  <Checkbox
                    id={`${prefix}-resource-${resource.id}`}
                    disabled={locked}
                    checked={state.resourceIds.includes(resource.id)}
                    onCheckedChange={(checked) =>
                      client.change({
                        resourceIds:
                          checked === true
                            ? [...state.resourceIds, resource.id]
                            : state.resourceIds.filter((id) => id !== resource.id),
                      })
                    }
                  />
                  <Label htmlFor={`${prefix}-resource-${resource.id}`}>
                    {resource.name} · {resource.kind === "skill" ? "Skill" : "MCP"}
                  </Label>
                </div>
              ))
            )}
            {resources &&
              state.resourceIds
                .filter((id) => !resources.some((resource) => resource.id === id))
                .map((id) => (
                  <p key={id}>
                    选中的资源已不可用。
                    <Button
                      type="button"
                      variant="ghost"

                      onClick={() =>
                        client.change({ resourceIds: state.resourceIds.filter((current) => current !== id) })
                      }
                    >
                      移除此资源
                    </Button>
                  </p>
                ))}
          </fieldset>
        )}
        {state.error && (
          <p role="alert" className="form-error">
            {state.error}
          </p>
        )}
        {state.pending && !state.busy && (
          <div>
            <p>
              原创建待核对：{state.pending.name}（{state.pending.engine}）。不会重复创建。
            </p>
            <Button type="button" variant="outline" onClick={() => void client.check()}>
              只读核对原 Agent 创建
            </Button>
            <Button type="button" variant="ghost" onClick={() => client.abandon()}>
              放弃此次创建并开始新草稿（不撤销原提交）
            </Button>
          </div>
        )}
        <div className="form-actions">
          {!more && (
            <Button type="button" variant="outline" onClick={() => setMore(true)}>
              更多设置
            </Button>
          )}
          <Button
            type="button"
            variant="outline"

            disabled={state.loading || locked}
            onClick={() => void client.load()}
          >
            重新读取配置与默认设置
          </Button>
          <Button
            type="submit"
            disabled={
              locked ||
              state.loading ||
              state.resourcesLoading ||
              avatarBusy ||
              !available ||
              !state.preferences ||
              !state.name.trim()
            }
          >
            {state.busy ? "正在创建…" : "创建 Agent"}
          </Button>
        </div>
      </form>
      {[...state.abandoned.values()].map((old) => (
        <details key={old.intent.id}>
          <summary>已放弃的 Agent 创建（仍可核对）</summary>
          <p>
            {old.intent.name} · 原请求 {old.intent.id}
          </p>
          {old.error && <p role="alert">{old.error}</p>}
          {old.receipt ? (
            <Button
              type="button"
              variant="outline"

              onClick={() => onCreated(old.receipt!.agent, old.receipt!)}
            >
              打开原 Agent
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"

              disabled={old.busy}
              onClick={() => void client.check(old.intent.id)}
            >
              只读核对已放弃的 Agent 创建
            </Button>
          )}
        </details>
      ))}
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedCreateAgent(props: Omit<import("react").ComponentProps<typeof CreateAgent>, "client">) {
  const { agentSetupClient } = useWorkbenchClients();
  return <CreateAgent {...props} client={agentSetupClient} />;
}
