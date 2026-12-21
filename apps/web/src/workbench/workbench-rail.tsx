import { colorClasses } from "./components/ui/color-classes";
import { useSyncExternalStore } from "react";
import { useWorkbenchClients } from "./clients-context";
import { ChromeLayoutControls } from "./layout/resizable-navigation";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { IconButton } from "./components/ui/icon-button";
import { LogOut, MessageSquare, Moon, PanelLeft, Settings2, Sparkles, Sun } from "lucide-react";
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
    <div id="workbench-functions" className={`workbench-rail ${colorClasses.sidebar}`}>
      <div className="workbench-rail-content">
        <div className={`workbench-mark ${colorClasses.brand}`} aria-hidden="true">
          <Sparkles size={17} />
        </div>
        <IconButton
          className={`rail-home ${colorClasses.sidebarAction}`}
          label="会话"
          icon={<MessageSquare />}
          onClick={shell.restoreWorkspace}
          aria-current={shell.workspaceMode ? "page" : undefined}
        >
          <span className="rail-label">会话</span>
        </IconButton>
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
              <IconButton
                key={target}
                className={colorClasses.sidebarAction}
                label={label}
                icon={target === "agent-settings" ? <Settings2 /> : <WorkbenchIcon name={target} />}
                aria-current={
                  (mode === target &&
                    !(
                      target === "devices" &&
                      shell.route.kind === "devices" &&
                      shell.route.remoteView === "agent-settings"
                    )) ||
                  (target === "agent-settings" &&
                    (mode === "agent-configuration" ||
                      (shell.route.kind === "devices" && shell.route.remoteView === "agent-settings")))
                    ? "page"
                    : undefined
                }
                disabled={target === "browser" && !ready}
                onClick={() => {
                  page(target);
                }}
              >
                <span className="rail-label">{label}</span>
              </IconButton>
            ))}
        </nav>
        <ChromeLayoutControls
          client={chromeClient}
          browserMode={mode === "browser" && shell.desktop.browserControl === "native"}
        />
      </div>
      <div className="rail-footer">
        <IconButton
          className={colorClasses.sidebarAction}
          icon={shell.dark ? <Sun /> : <Moon />}
          label={shell.dark ? "切换到浅色" : "切换到深色"}
          onClick={() => shell.setDark(!shell.dark)}
        >
          <span className="rail-label">{shell.dark ? "浅色" : "深色"}</span>
        </IconButton>
        {clientKind === "electron" && (
          <IconButton
            className={colorClasses.sidebarAction}
            icon={<LogOut />}
            label="退出工作台"
            onClick={shell.requestQuit}
            disabled={shell.quitting}
          >
            <span className="rail-label">退出</span>
          </IconButton>
        )}
        {shell.workspaceMode && (
          <IconButton
            className={colorClasses.sidebarAction}
            icon={<PanelLeft />}
            label={sidebarCollapsed ? "展开导航" : "收起导航"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="workbench-navigation"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            <span className="rail-label">{sidebarCollapsed ? "展开导航" : "收起导航"}</span>
          </IconButton>
        )}
      </div>
    </div>
  );
}
