import { toast } from "../components/ui/sonner";
import { Checkbox } from "../components/ui/checkbox";
import { NativeSelect } from "../components/ui/native-select";
import { FieldDescription } from "../components/ui/field-description";
import { FormError } from "../components/ui/status";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationDisclosure,
  ConfirmationSummary,
} from "../components/ui/confirmation";
import { Field } from "../components/ui/field";
import { managementBodyClassName } from "../components/ui/management";
import { PanelHeader } from "../components/ui/panel";
import { AgentAvatarPicker } from "./agent-profile";
import { useWorkbenchClients } from "../clients-context";
import { useEffect, useMemo, useId, useState, useSyncExternalStore } from "react";
import type { Agent, AgentSetupReceipt, AgentSetupResourceWarning, EngineAvailability } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { AgentSetupClient } from "./agent-setup/client";
function showInitialResourceWarning(warning: AgentSetupResourceWarning | undefined) {
  if (!warning) return;
  const skipped = [
    warning.skippedSkills ? `${warning.skippedSkills} 项不可用 Skill` : "",
    warning.duplicateSkills ? `${warning.duplicateSkills} 项原生名称重复的 Skill` : "",
    warning.skippedMcp ? `${warning.skippedMcp} 项命令不可用的 MCP` : "",
  ].filter(Boolean);
  const details = [
    skipped.length ? `已跳过${skipped.join("、")}。` : "",
    warning.limit === "tool-count"
      ? "可用工具超过 100 项，初始清单为空，请在 Agent 设置中手动选择。"
      : warning.limit === "skill-budget"
        ? "Skill 总量超过执行上限，初始清单为空，请在 Agent 设置中手动选择。"
        : "",
  ].join("");
  if (details) toast.warning(`Agent 已创建。${details}`);
}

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
  useEffect(() => client.firstAgent(firstAgent), [client, firstAgent]);
  useEffect(() => client.start(), [client]);
  useEffect(() => client.engines(engines), [client, engines]);
  useEffect(() => {
    if (state.receipt) {
      showInitialResourceWarning(client.claimResourceWarning(state.receipt));
      onCreated(state.receipt.agent, state.receipt);
    }
  }, [client, state.receipt]);
  useEffect(() => {
    for (const { receipt } of state.abandoned.values())
      if (receipt) showInitialResourceWarning(client.claimResourceWarning(receipt));
  }, [client, state.abandoned]);
  const available = engines.some((value) => value.id === state.engine && value.available),
    locked = !writable || state.busy || !!state.pending || !!state.receipt;
  const profiles = state.profiles.filter((value) => value.engine === state.engine),
    selected = profiles.find((value) => value.id === state.configurationId);
  return (
    <section className={`${managementBodyClassName} min-h-0 overflow-y-auto`}>
      <PanelHeader back={{ label: backLabel, onBack: onCancel }}>
        <h1 id={`${prefix}-title`}>{deviceLabel ? "创建远端 Agent" : "新建 Agent"}</h1>
        {deviceLabel && <FieldDescription>执行设备 {deviceLabel}</FieldDescription>}
        <FieldDescription>选择引擎配置后即可开始聊天。Agent 的引擎创建后固定。</FieldDescription>
      </PanelHeader>
      <form
        className="grid min-w-0 grid-cols-1 gap-3 py-3"
        aria-labelledby={`${prefix}-title`}
        onSubmit={(event) => {
          event.preventDefault();
          if (available && writable && !avatarBusy) void client.submit();
        }}
      >
        <div className="grid min-w-0">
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
        {state.error && <FormError>{state.error}</FormError>}
        {state.pending && !state.busy && (
          <Confirmation>
            <p>
              原创建待核对：{state.pending.name}（{state.pending.engine}）。不会重复创建。
            </p>
            <ConfirmationActions>
              <Button type="button" variant="outline" onClick={() => void client.check()}>
                只读核对原 Agent 创建
              </Button>
              <Button type="button" variant="ghost" onClick={() => client.abandon()}>
                放弃此次创建并开始新草稿（不撤销原提交）
              </Button>
            </ConfirmationActions>
          </Confirmation>
        )}
        <div className="flex flex-wrap items-center gap-2">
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
            disabled={locked || state.loading || avatarBusy || !available || !state.preferences || !state.name.trim()}
          >
            {state.busy ? "正在创建…" : "创建 Agent"}
          </Button>
        </div>
      </form>
      {[...state.abandoned.values()].map((old) => (
        <ConfirmationDisclosure key={old.intent.id}>
          <ConfirmationSummary>已放弃的 Agent 创建（仍可核对）</ConfirmationSummary>
          <Confirmation>
            <p>
              {old.intent.name} · 原请求 {old.intent.id}
            </p>
            {old.error && <FormError>{old.error}</FormError>}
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
          </Confirmation>
        </ConfirmationDisclosure>
      ))}
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedCreateAgent(props: Omit<import("react").ComponentProps<typeof CreateAgent>, "client">) {
  const { agentSetupClient } = useWorkbenchClients();
  return <CreateAgent {...props} client={agentSetupClient} />;
}
