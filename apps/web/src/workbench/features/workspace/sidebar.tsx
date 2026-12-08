import { useEffect, useId, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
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
  const prefix = useId(),
    tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  useEffect(() => {
    if (ready) return client.start(sequence);
    client.stop();
  }, [client, ready, cwd, generation]);
  return (
    <aside className="file-workspace" id={id} aria-label="会话工作区">
      <header className="file-workspace-heading">
        <h2>工作区</h2>
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || state.loading.has("scope")}
            onClick={() => void client.open()}
          >
            刷新工作区
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              document.getElementById(controlId)?.focus();
              onClose();
            }}
          >
            关闭工作区
          </Button>
        </div>
      </header>
      <div role="tablist" aria-label="工作区内容" className="file-workspace-tabs">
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
            ref={(node) => {
              tabRefs.current[index] = node;
            }}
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
                tabRefs.current[next]?.focus();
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
        className="file-workspace-panel"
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
