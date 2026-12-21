import type { Agent } from "@cwb/runtime-core";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Label } from "../../components/ui/label";
import { usePresentationMenu } from "../../components/use-presentation-menu";
import { AgentAvatar } from "../agent-profile";
import { engineName } from "../engine-label";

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
  const label = (item: Agent) =>
    `${item.name ?? item.id} · ${engineName(item.engine)}${item.archived ? " · 已归档" : ""}`;
  return (
    <div className="quick-agent-field">
      <Label htmlFor={id}>Agent</Label>
      <Select
        value={value}
        name="agent"
        disabled={disabled}
        open={open}
        onOpenChange={(next) => void changeOpen(next)}
        onValueChange={onChange}
      >
        <SelectTrigger id={id} className="quick-agent-trigger" aria-busy={opening}>
          <AgentAvatar agent={agent ?? { name: value || "Agent" }} />
          <SelectValue placeholder="选择 Agent">
            {agent ? label(agent) : value ? "原 Agent 不可用" : undefined}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {value && !agent && (
            <SelectItem value={value} disabled>
              原 Agent 不可用
            </SelectItem>
          )}
          {agent?.archived && (
            <SelectItem value={agent.id} disabled>
              {label(agent)}
            </SelectItem>
          )}
          {agents
            .filter((item) => !item.archived)
            .map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {label(item)}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </div>
  );
}
