import type { StoredExecution } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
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
    <section className="connection-banner pending-configuration" ref={card} tabIndex={-1} data-pending-target={key}>
      <p role="status">消息尚未开始，等待修正配置。{execution.error}</p>
      <p>{execution.input}</p>
      {offline && <p>执行设备离线，保留原消息待核对。</p>}
      <Button
        htmlType="button"
        disabled={!onContinue || action.busy}
        onClick={() => onContinue && void action.run(() => onContinue(execution.id))}
      >
        修正后继续原消息
      </Button>
      {onEditImages && (
        <Button htmlType="button" disabled={action.busy} onClick={() => void action.run(onEditImages)}>
          取回图片消息以编辑
        </Button>
      )}
      {action.error && <p role="alert">{action.error}</p>}
    </section>
  );
}
