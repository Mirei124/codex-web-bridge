import { useAction } from "../use-workbench";
import Button from "@douyinfe/semi-ui/lib/es/button";

export function AgentArchiveControl({
  archived,
  ready,
  change,
}: {
  archived: boolean;
  ready: boolean;
  change: (archived: boolean) => Promise<unknown>;
}) {
  const { busy, error, run } = useAction();
  return (
    <div className="device-actions">
      {archived && <p role="status">此 Agent 已归档。</p>}
      <Button
        htmlType="button"
        theme="outline"
        type="tertiary"
        disabled={!ready || busy}
        onClick={() =>
          void run(async () => {
            await change(!archived);
          })
        }
      >
        {archived ? "恢复归档 Agent" : "归档 Agent"}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
