import { useState, type ComponentProps } from "react";
import { AgentResources } from "./agent-resources";
import "./conversation-tools.css";

export function ConversationTools(
  props: Pick<ComponentProps<typeof AgentResources>, "client" | "agentId" | "ready" | "onManage">,
) {
  const [open, setOpen] = useState(false);
  return (
    <details className="conversation-tools" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>工具清单 · 此 Agent 的所有会话</summary>
      {open && <AgentResources {...props} discardDraftOnManage />}
    </details>
  );
}
