import { Confirmation, ConfirmationActions, ConfirmationText } from "../../components/ui/confirmation";
import type { StoredExecution } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { useAction } from "../../use-workbench";
import { usePendingFocus } from "./focus";
import { conflictKey } from "./target";

export function ConfigurationConflictCard({
  execution,
  active,
  source,
  offline,
  onContinue,
  onEditImages,
}: {
  execution: StoredExecution;
  active: boolean;
  source?: string;
  offline?: boolean;
  onContinue?: (id: string) => Promise<void>;
  onEditImages?(): Promise<void>;
}) {
  const action = useAction();
  const key = conflictKey(execution.id);
  const card = usePendingFocus(source ? { source, conversationId: execution.conversationId } : undefined, key, active);
  return (
    <Confirmation ref={card} tabIndex={-1} data-pending-target={key}>
      <p role="status">消息尚未开始，等待修正配置。{execution.error}</p>
      <p>{execution.input}</p>
      {!offline && execution.error?.includes("推理档位") && (
        <p>请打开本会话的「模型与推理设置」，选择提供方支持的档位，再继续这条原消息。</p>
      )}
      {offline && <p>执行设备离线，保留原消息待核对。</p>}
      <ConfirmationActions>
        <Button
          type="button"
          disabled={!onContinue || action.busy}
          onClick={() => onContinue && void action.run(() => onContinue(execution.id))}
        >
          修正后继续原消息
        </Button>
        {onEditImages && (
          <Button type="button" disabled={action.busy} onClick={() => void action.run(onEditImages)}>
            取回图片消息以编辑
          </Button>
        )}
      </ConfirmationActions>
      {action.error && <ConfirmationText role="alert">{action.error}</ConfirmationText>}
    </Confirmation>
  );
}
