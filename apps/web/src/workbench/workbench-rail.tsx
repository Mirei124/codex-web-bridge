import { colorClasses } from "./components/ui/color-classes";
import { useSyncExternalStore } from "react";
import { useWorkbenchClients } from "./clients-context";
import { ChromeLayoutControls } from "./layout/resizable-navigation";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { NavigationAction } from "./components/ui/navigation-action";
import { LogOut, MessageSquare, Moon, PanelLeft, Settings2, Sparkles, Sun } from "lucide-react";
import "./layout/shell.css";
import { WorkbenchIcon } from "./components/workbench-icon";
import { QuickNavigation, workbenchPages } from "./navigation/quick-navigation";

import type { WorkbenchShell } from "./use-workbench-shell";

export function WorkbenchRail({
  shell,
  bridge,
  clientKind,
  expanded,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  clientKind: "electron" | "dashboard";
  expanded: boolean;
}) {
  const { chromeClient, devicesClient } = useWorkbenchClients();
  const devices = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const { sidebarCollapsed, setSidebarCollapsed, mode, page, ready } = shell;
  return (
    <div id="workbench-functions" className={`workbench-rail ${colorClasses.sidebar}`}>
      <div className={`workbench-rail-content ${expanded ? "px-2" : ""}`}>
        <div className={`workbench-mark ${colorClasses.brand}`} aria-hidden="true">
          <Sparkles size={17} />
        </div>
        <NavigationAction
          expanded={expanded}
          label="会话"
          icon={<MessageSquare />}
          onClick={shell.restoreWorkspace}
          aria-current={shell.workspaceMode ? "page" : undefined}
        >
          会话
        </NavigationAction>
        <QuickNavigation
          key={shell.desktop.instanceId}
          bridge={bridge}
          clientKind={clientKind}
          shell={shell}
          devices={devices}
          expanded={expanded}
        />
        <nav className="workbench-tools" aria-label="工作台功能">
          {workbenchPages
            .filter(([target]) => target !== "engine-configurations")
            .map(([target, label]) => (
              <NavigationAction
                expanded={expanded}
                key={target}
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
                {label}
              </NavigationAction>
            ))}
        </nav>
        <ChromeLayoutControls
          client={chromeClient}
          expanded={expanded}
          browserMode={mode === "browser" && shell.desktop.browserControl === "native"}
        />
      </div>
      <div className={`rail-footer ${expanded ? "px-2" : ""}`}>
        <NavigationAction
          expanded={expanded}
          icon={shell.dark ? <Sun /> : <Moon />}
          label={shell.dark ? "切换到浅色" : "切换到深色"}
          onClick={() => shell.setDark(!shell.dark)}
        >
          {shell.dark ? "浅色" : "深色"}
        </NavigationAction>
        {clientKind === "electron" && (
          <NavigationAction
            expanded={expanded}
            icon={<LogOut />}
            label="退出工作台"
            onClick={shell.requestQuit}
            disabled={shell.quitting}
          >
            退出
          </NavigationAction>
        )}
        {shell.workspaceMode && (
          <NavigationAction
            expanded={expanded}
            icon={<PanelLeft />}
            label={sidebarCollapsed ? "展开导航" : "收起导航"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="workbench-navigation"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            {sidebarCollapsed ? "展开导航" : "收起导航"}
          </NavigationAction>
        )}
      </div>
    </div>
  );
}
