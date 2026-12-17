import { useSyncExternalStore } from "react";
import { useWorkbenchClients } from "./clients-context";
import { ChromeLayoutControls } from "./layout/resizable-navigation";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { Button } from "./components/ui/button";
import { MessageSquare, PanelLeft, Sparkles } from "lucide-react";
import "./layout/shell.css";
import { WorkbenchIcon } from "./components/workbench-icon";
import { QuickNavigation, workbenchPages } from "./navigation/quick-navigation";

import type { WorkbenchShell } from "./use-workbench-shell";

export function WorkbenchRail({
  shell,
  bridge,
  clientKind,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  clientKind: "electron" | "dashboard";
}) {
  const { chromeClient, devicesClient } = useWorkbenchClients();
  const devices = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const { sidebarCollapsed, setSidebarCollapsed, mode, page, ready } = shell;
  return (
    <div id="workbench-functions" className="workbench-rail">
      <div className="workbench-rail-content">
        <div className="workbench-mark" aria-hidden="true">
          <Sparkles size={17} />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="rail-home"
          title="会话"
          onClick={shell.restoreWorkspace}
          aria-label="会话"
          aria-current={shell.workspaceMode ? "page" : undefined}
        >
          <MessageSquare />
          <span className="rail-label">会话</span>
        </Button>
        <QuickNavigation
          key={shell.desktop.instanceId}
          bridge={bridge}
          clientKind={clientKind}
          shell={shell}
          devices={devices}
        />
        <nav className="workbench-tools" aria-label="工作台功能">
          {workbenchPages
            .filter(([target]) => target !== "engine-configurations")
            .map(([target, label]) => (
              <Button
                key={target}
                type="button"
                variant="ghost"
                size="icon"
                title={label}
                aria-current={mode === target ? "page" : undefined}
                disabled={target === "browser" && !ready}
                onClick={() => {
                  page(target);
                }}
              >
                <WorkbenchIcon name={target} />
                <span className="rail-label">{label}</span>
              </Button>
            ))}
        </nav>
        <ChromeLayoutControls
          client={chromeClient}
          browserMode={mode === "browser" && shell.desktop.browserControl === "native"}
        />
      </div>
      {shell.workspaceMode && (
        <div className="rail-footer">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={sidebarCollapsed ? "展开导航" : "收起导航"}
            title="切换导航"
            aria-expanded={!sidebarCollapsed}
            aria-controls="workbench-navigation"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            <PanelLeft />
            <span className="rail-label">{sidebarCollapsed ? "展开导航" : "收起导航"}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
