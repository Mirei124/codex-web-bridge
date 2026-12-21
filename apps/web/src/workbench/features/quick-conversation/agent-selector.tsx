import type { Agent } from "@cwb/runtime-core";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { MessageNotice } from "../../components/ui/message";
import { Label } from "../../components/ui/label";
import { usePresentationMenu } from "../../components/use-presentation-menu";
import { AgentAvatar } from "../agent-profile";
import { engineName } from "../engine-label";

function agentLabel(agent: Agent) {
  return `${agent.name ?? agent.id} · ${engineName(agent.engine)}${agent.archived ? " · 已归档" : ""}`;
}

export function AgentIdentityText({ agent }: { agent: Agent }) {
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-1" title={agentLabel(agent)}>
      <span className="min-w-0 flex-1 truncate">{agent.name ?? agent.id}</span>
      <span className="shrink-0">
        {" · "}
        {engineName(agent.engine)}
        {agent.archived ? " · 已归档" : ""}
      </span>
    </span>
  );
}

export function QuickAgentSelector({
  id,
  value,
  agents,
  disabled,
  active,
  preparePresentation,
  onChange,
}: {
  id: string;
  value: string;
  agents: readonly Agent[];
  disabled: boolean;
  active: boolean;
  preparePresentation?: () => Promise<() => void>;
  onChange(value: string): void;
}) {
  const agent = agents.find((item) => item.id === value);
  const { open, opening, error, changeOpen } = usePresentationMenu({
    preparePresentation,
    active: active && !disabled,
    failureMessage: "无法打开 Agent 选择，请重试。",
  });
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <Label htmlFor={id}>Agent</Label>
      <Select
        value={value}
        name="agent"
        disabled={disabled}
        open={open}
        onOpenChange={(next) => void changeOpen(next)}
        onValueChange={onChange}
      >
        <SelectTrigger id={id} size="content" aria-busy={opening} title={agent ? agentLabel(agent) : undefined}>
          <AgentAvatar agent={agent ?? { name: value || "Agent" }} />
          <SelectValue data-slot="select-value" placeholder="选择 Agent">
            {agent ? <AgentIdentityText agent={agent} /> : value ? "原 Agent 不可用" : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent className="max-w-[var(--radix-select-trigger-width)]">
          {value && !agent && (
            <SelectItem value={value} disabled>
              原 Agent 不可用
            </SelectItem>
          )}
          {agent?.archived && (
            <SelectItem value={agent.id} disabled textValue={agentLabel(agent)} title={agentLabel(agent)}>
              <AgentIdentityText agent={agent} />
            </SelectItem>
          )}
          {agents
            .filter((item) => !item.archived)
            .map((item) => (
              <SelectItem key={item.id} value={item.id} textValue={agentLabel(item)} title={agentLabel(item)}>
                <AgentIdentityText agent={item} />
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      {error && <MessageNotice role="alert">{error}</MessageNotice>}
    </div>
  );
}
