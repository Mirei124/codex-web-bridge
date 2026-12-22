import { RefreshCw, X } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import { PanelHeader } from "../../components/ui/panel";
import { useEffect, useId, useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { DesktopBridge, WorkspaceTarget } from "@cwb/desktop-contracts";
import { Button } from "../../components/ui/button";
import { WorkspaceClient, type WorkspaceTab } from "./client";
import { WorkspaceContent } from "./content";
const tabs: Array<[WorkspaceTab, string]> = [
  ["files", "文件"],
  ["git", "Git"],
  ["history", "历史"],
  ["activity", "活动"],
];
export function WorkspaceSidebar({
  bridge,
  target,
  cwd,
  sequence,
  generation = 0,
  ready,
  activity,
  idle = false,
  pendingCount,
  id,
  controlId,
  onClose,
  gate,
}: {
  bridge: DesktopBridge;
  target: WorkspaceTarget;
  cwd: string;
  sequence: number;
  generation?: number;
  ready: boolean;
  activity: ReactNode;
  idle?: boolean;
  pendingCount: number;
  id: string;
  controlId: string;
  onClose(): void;
  gate?: <T>(work: () => Promise<T>) => Promise<T>;
}) {
  const client = useMemo(
    () => new WorkspaceClient(bridge, target, gate),
    [bridge, target.conversationId, target.remote?.hostId, target.remote?.instanceId, gate],
  );
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const prefix = useId();
  useEffect(() => {
    if (ready) return client.start(sequence);
    client.stop();
  }, [client, ready, cwd, generation]);
  return (
    <aside
      className="flex min-h-0 min-w-0 w-3/5 shrink-0 flex-col overflow-hidden max-xl:w-1/2 max-md:w-full"
      id={id}
      aria-label="会话工作区"
    >
      <PanelHeader
        actions={
          <>
            <IconButton
              icon={<RefreshCw />}
              label="刷新工作区"
              disabled={!ready || state.loading.has("scope")}
              onClick={() => void client.open()}
            />
            <IconButton
              icon={<X />}
              label="关闭工作区"
              onClick={(event) => {
                event.currentTarget.ownerDocument.getElementById(controlId)?.focus();
                onClose();
              }}
            />
          </>
        }
      >
        <h2>工作区</h2>
      </PanelHeader>
      <div role="tablist" aria-label="工作区内容" className="flex shrink-0 items-center gap-1 overflow-x-auto px-2">
        {tabs.map(([tab, label], index) => (
          <Button
            key={tab}
            type="button"
            role="tab"
            id={`${prefix}-${tab}`}
            aria-selected={state.tab === tab}
            aria-controls={`${prefix}-panel`}
            tabIndex={state.tab === tab ? 0 : -1}
            variant="ghost"

            size="sm"
            onClick={() => client.selectTab(tab)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % tabs.length
                  : event.key === "ArrowLeft"
                    ? (index + tabs.length - 1) % tabs.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : undefined;
              if (next !== undefined) {
                event.preventDefault();
                event.currentTarget.ownerDocument.getElementById(`${prefix}-${tabs[next]![0]}`)?.focus();
              }
            }}
          >
            {label}
            {tab === "activity" && pendingCount > 0 ? ` (${pendingCount})` : ""}
          </Button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${prefix}-panel`}
        aria-labelledby={`${prefix}-${state.tab}`}
        className="min-h-0 min-w-0 flex-1 overflow-auto p-3"
        tabIndex={state.tab === "activity" ? undefined : 0}
      >
        <WorkspaceContent
          client={client}
          tab={state.tab}
          cwd={cwd}
          ready={ready}
          showRefresh={false}
          activity={activity}
          idle={idle}
          onSelectTab={(tab) => client.selectTab(tab)}
        />
      </div>
    </aside>
  );
}
