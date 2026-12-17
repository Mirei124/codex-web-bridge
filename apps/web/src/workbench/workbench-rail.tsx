import { useSyncExternalStore } from "react";
import { useWorkbenchClients } from "./clients-context";
import { ChromeLayoutControls } from "./layout/resizable-navigation";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { errorMessage } from "./client";
import { Button } from "./components/ui/button";
import { LogOut, MessageSquare, Moon, PanelLeft, Sparkles, Sun } from "lucide-react";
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
  const {
    sidebarCollapsed,
    setSidebarCollapsed,
    quitting,
    setQuitting,
    setNavigationError,
    mode,
    page,
    dark,
    setDark,
    ready,
  } = shell;
  return (
    <div id="workbench-functions" className="workbench-rail">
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
      {shell.workspaceMode && (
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
      )}
      <nav className="workbench-tools" aria-label="工作台功能">
        {(
          [...workbenchPages, ...(clientKind === "electron" ? [["local-server", "本机服务"] as const] : [])] as const
        ).map(([target, label]) => (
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
      <ChromeLayoutControls client={chromeClient} browserMode={mode === "browser"} />
      <div className="rail-footer">
        {" "}
        <div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title={dark ? "浅色外观" : "深色外观"}
            onClick={() => setDark(!dark)}
          >
            {dark ? <Sun /> : <Moon />}
            <span className="rail-label">{dark ? "浅色外观" : "深色外观"}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            title={clientKind === "dashboard" ? "退出登录" : "退出"}
            disabled={quitting}
            onClick={() => {
              if (shell.agentDetailLeave.current?.("exit") === false) return;
              setQuitting(true);
              void bridge
                .requestQuit()
                .catch((failure) => setNavigationError(errorMessage(failure, "退出未确认，请重试。")))
                .finally(() => setQuitting(false));
            }}
          >
            <LogOut />
            <span className="rail-label">{clientKind === "dashboard" ? "退出登录" : "退出"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
