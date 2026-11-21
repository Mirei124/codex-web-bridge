import { useWorkbenchClients } from "../clients-context";
import { useEffect, useMemo, useId, useSyncExternalStore } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, AgentSetupReceipt, EngineAvailability } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { AgentSetupClient } from "./agent-setup/client";
export function CreateAgent({
  bridge,
  client: providedClient,
  onCreated,
  onCancel,
  onConfigure,
  engines,
}: {
  bridge: DesktopBridge;
  client?: AgentSetupClient;
  engines: readonly EngineAvailability[];
  onCreated: (agent: Agent, receipt: Extract<AgentSetupReceipt, { state: "accepted" }>) => void;
  onCancel: () => void;
  onConfigure?: () => void;
}) {
  const client = useMemo(() => providedClient ?? new AgentSetupClient(bridge), [providedClient, bridge]);
  const state = useSyncExternalStore(client.subscribe, client.getState),
    prefix = useId();
  useEffect(() => client.start(), [client]);
  useEffect(() => client.engines(engines), [client, engines]);
  useEffect(() => {
    if (state.receipt) onCreated(state.receipt.agent, state.receipt);
  }, [state.receipt]);
  const available = engines.some((value) => value.id === state.engine && value.available),
    locked = state.busy || !!state.pending;
  const profiles = state.profiles.filter((value) => value.engine === state.engine),
    selected = profiles.find((value) => value.id === state.configurationId);
  return (
    <section className="creation-pane">
      <h1 id={`${prefix}-title`}>新建 Agent</h1>
      <p className="muted">选择引擎配置后即可开始聊天。Agent 的引擎创建后固定。</p>
      <form
        aria-labelledby={`${prefix}-title`}
        onSubmit={(event) => {
          event.preventDefault();
          if (available) void client.submit();
        }}
      >
        <div className="field">
          <Label htmlFor={`${prefix}-name`}>名称</Label>
          <Input
            id={`${prefix}-name`}
            name="agentName"
            value={state.name}
            maxLength={100}
            required
            autoFocus
            autoComplete="off"
            disabled={locked}
            onChange={(event) => client.change({ name: event.target.value })}
          />
        </div>
        <div className="field">
          <Label htmlFor={`${prefix}-engine`}>执行引擎</Label>
          <select
            id={`${prefix}-engine`}
            name="engine"
            required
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
          </select>
        </div>
        <div className="field">
          <Label htmlFor={`${prefix}-configuration`}>引擎配置</Label>
          <select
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
          </select>
          {!selected && (
            <p className="field-hint">
              可以先创建 Agent；导入或创建连接配置后才能发送消息。
              {onConfigure && (
                <Button type="button" variant="outline" disabled={locked} onClick={onConfigure}>
                  导入或新建引擎配置
                </Button>
              )}
            </p>
          )}
        </div>
        <div className="field">
          <label htmlFor={`${prefix}-default`}>
            <input
              id={`${prefix}-default`}
              name="setDefault"
              type="checkbox"
              checked={!!state.setDefault}
              disabled={locked || state.loading}
              onChange={(event) => client.change({ setDefault: event.target.checked })}
            />{" "}
            设为默认 Agent，后续新会话自动使用
          </label>
        </div>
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
          <Button type="button" variant="ghost" onClick={onCancel}>
            返回
          </Button>
          <Button type="button" variant="outline" disabled={state.loading || locked} onClick={() => void client.load()}>
            重新读取配置与默认设置
          </Button>
          <Button type="submit" disabled={locked || state.loading || !available || !state.preferences}>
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
            <Button type="button" variant="outline" onClick={() => onCreated(old.receipt!.agent, old.receipt!)}>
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
