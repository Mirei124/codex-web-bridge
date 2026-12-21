import { Confirmation, ConfirmationActions } from "../components/ui/confirmation";
import { Button } from "../components/ui/button";
import type { Agent } from "@cwb/runtime-core";

export function AgentPauseNotice({ agent, onConfigure }: { agent?: Agent; onConfigure?: (id: string) => void }) {
  if (!agent?.manuallyPaused) return null;
  return (
    <Confirmation role="status">
      {agent.name ?? "Agent"} 已手动暂停，新任务会排队。
      {onConfigure && (
        <ConfirmationActions>
          <Button type="button" variant="outline" size="sm" onClick={() => onConfigure(agent.id)}>
            前往 Agent 详情
          </Button>
        </ConfirmationActions>
      )}
    </Confirmation>
  );
}
