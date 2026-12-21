import { colorClasses } from "../components/ui/color-classes";
import { Button } from "../components/ui/button";
import type { Agent } from "@cwb/runtime-core";

export function AgentPauseNotice({ agent, onConfigure }: { agent?: Agent; onConfigure?: (id: string) => void }) {
  if (!agent?.manuallyPaused) return null;
  return (
    <div role="status" className={`connection-banner ${colorClasses.muted}`}>
      {agent.name ?? "Agent"} 已手动暂停，新任务会排队。
      {onConfigure && (
        <Button type="button" variant="outline" size="sm" onClick={() => onConfigure(agent.id)}>
          前往 Agent 详情
        </Button>
      )}
    </div>
  );
}
