import { BrandMark } from "./components/ui/status";
import { WorkbenchRailSurface } from "./components/ui/workbench-frame";
import { useSyncExternalStore } from "react";
import { useWorkbenchClients } from "./clients-context";
import { ChromeLayoutControls } from "./layout/resizable-navigation";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { NavigationAction } from "./components/ui/navigation-action";
import { LogOut, MessageSquare, Moon, PanelLeft, Settings2, Sparkles, Sun } from "lucide-react";
import { WorkbenchIcon } from "./components/workbench-icon";
import { QuickNavigation, workbenchPages } from "./navigation/quick-navigation";

import type { WorkbenchShell } from "./use-workbench-shell";

export function WorkbenchRail({
  shell,
  bridge,
  clientKind,
  expanded,
  navigation,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  clientKind: "electron" | "dashboard";
  expanded: boolean;
  navigation?: { collapsed: boolean; toggle(): void; controls?: string };
}) {
  const { chromeClient, devicesClient } = useWorkbenchClients();
  const devices = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const { mode, page, ready } = shell;
  return (
    <WorkbenchRailSurface id="workbench-functions" expanded={expanded}>
      <div
        className={`workbench-rail-content flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-x-hidden overflow-y-auto overscroll-contain [&>*]:shrink-0 ${expanded ? "items-stretch px-2" : ""}`}
      >
        <BrandMark>
          <Sparkles className="size-[var(--brand-icon-size)]" />
        </BrandMark>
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
        />
        <nav className="flex w-full flex-col items-center gap-1.5" aria-label="工作台功能">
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
      <div className={`rail-footer flex w-full flex-none flex-col items-center gap-1 ${expanded ? "px-2" : ""}`}>
        <NavigationAction
          expanded={expanded}
          icon={<PanelLeft />}
          label={navigation?.collapsed ? "展开导航" : "收起导航"}
          aria-expanded={navigation ? !navigation.collapsed : undefined}
          aria-controls={navigation?.controls}
          disabled={!navigation}
          onClick={navigation?.toggle}
        >
          {navigation?.collapsed ? "展开导航" : "收起导航"}
        </NavigationAction>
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
      </div>
    </WorkbenchRailSurface>
  );
}
