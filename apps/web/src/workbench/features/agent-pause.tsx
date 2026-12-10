import { useState } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import type { Agent } from "@cwb/runtime-core";
import { errorMessage } from "../client";

export function AgentPauseNotice({ agent, onConfigure }: { agent?: Agent; onConfigure?: (id: string) => void }) {
  if (!agent?.manuallyPaused) return null;
  return (
    <div role="status" className="connection-banner">
      {agent.name ?? "Agent"} 已手动暂停，新任务会排队。
      {onConfigure && (
        <Button htmlType="button" theme="outline" type="tertiary" size="small" onClick={() => onConfigure(agent.id)}>
          前往 Agent 详情
        </Button>
      )}
    </div>
  );
}

export function AgentPauseControl({
  agent,
  ready,
  onChange,
}: {
  agent: Agent;
  ready: boolean;
  onChange: (paused: boolean) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="device-actions">
      {agent.manuallyPaused && <p role="status">已手动暂停，新任务排队等待恢复。</p>}
      <Button
        htmlType="button"
        theme="outline"
        type="tertiary"
        disabled={!ready || busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await onChange(!agent.manuallyPaused);
          } catch (error) {
            setError(errorMessage(error, "无法更新 Agent 暂停状态，请刷新详情核对。"));
          } finally {
            setBusy(false);
          }
        }}
      >
        {agent.manuallyPaused ? "恢复 Agent" : "暂停 Agent"}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
