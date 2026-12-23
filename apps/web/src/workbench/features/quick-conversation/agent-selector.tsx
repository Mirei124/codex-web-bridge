import { presentationClasses } from "../../components/ui/color-classes";
import type { Agent } from "@cwb/runtime-core";
import { ItemButton, ItemContent, ItemTitle } from "../../components/ui/item";
import { MessageNotice } from "../../components/ui/message";
import { RadioGroup, RadioGroupItem } from "../../components/ui/radio-group";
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
  onChange,
}: {
  id: string;
  value: string;
  agents: readonly Agent[];
  disabled: boolean;
  active: boolean;
  onChange(value: string): void;
}) {
  const selected = agents.find((item) => item.id === value);
  const choices = agents.filter((item) => !item.archived || item.id === value);
  return (
    <div className="@container flex w-full min-w-0 flex-col gap-2">
      <span id={id} className={presentationClasses.sectionLabel}>
        Agent
      </span>
      {value && !selected && <MessageNotice role="status">原 Agent 不可用</MessageNotice>}
      <div className="max-h-48 overflow-y-auto">
        <RadioGroup
          aria-labelledby={id}
          value={value}
          onValueChange={onChange}
          disabled={disabled || !active}
          className="grid grid-cols-1 gap-1 @2xs:grid-cols-2 @lg:grid-cols-3"
        >
          {choices.map((agent) => (
            <RadioGroupItem key={agent.id} value={agent.id} asChild disabled={agent.archived}>
              <ItemButton
                size="compact"
                aria-label={agentLabel(agent)}
                data-selected={agent.id === value || undefined}
                title={agentLabel(agent)}
              >
                <AgentAvatar agent={agent} />
                <ItemContent>
                  <ItemTitle>{agent.name ?? agent.id}</ItemTitle>
                </ItemContent>
              </ItemButton>
            </RadioGroupItem>
          ))}
        </RadioGroup>
      </div>
    </div>
  );
}
