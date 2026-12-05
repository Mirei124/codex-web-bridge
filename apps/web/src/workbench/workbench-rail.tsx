import { useSyncExternalStore } from "react";
import { useWorkbenchClients } from "./clients-context";
import { ChromeLayoutControls } from "./layout/resizable-navigation";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { errorMessage } from "./client";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { WorkbenchIcon } from "./components/workbench-icon";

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
    snapshot,
    ready,
  } = shell;
  const conflicts =
    (snapshot?.executions ?? []).filter((item) => item.status === "configuration-blocked").length +
    Object.values(devices.workspaces)
      .flatMap((item) => item.snapshot.executions)
      .filter((item) => item.status === "configuration-blocked").length;
  const pending = (snapshot?.pending ?? []).filter((item) => item.state !== "resolved").length + conflicts;
  return (
    <div id="workbench-functions" className="workbench-rail">
      <Button
        htmlType="button"
        theme="borderless"
        type="tertiary"
        className="rail-home"
        title="会话"
        onClick={shell.restoreWorkspace}
        aria-label="会话"
        aria-current={shell.workspaceMode ? "page" : undefined}
      >
        <WorkbenchIcon name="conversation" />
        <span className="rail-label">会话</span>
      </Button>
      {shell.workspaceMode && (
        <Button
          htmlType="button"
          theme="borderless"
          type="tertiary"
          aria-label={sidebarCollapsed ? "展开导航" : "收起导航"}
          title="切换导航"
          aria-expanded={!sidebarCollapsed}
          aria-controls="workbench-navigation"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        >
          <WorkbenchIcon name="panel" />
          <span className="rail-label">{sidebarCollapsed ? "展开导航" : "收起导航"}</span>
        </Button>
      )}
      <nav className="workbench-tools" aria-label="工作台功能">
        {(
          [
            ["browser", "浏览器"],
            ["authorizations", "授权管理"],
            ["cron", "计划任务"],
            ["groups", "群聊"],
            ["knowledge", "知识库"],
            ["resources", "资源库"],
            ["engine-configurations", "引擎配置"],
            ["devices", "设备"],
            ["preferences", "默认设置"],
            ...(clientKind === "electron" ? [["local-server", "本机服务"] as const] : []),
          ] as const
        ).map(([target, label]) => (
          <Button
            key={target}
            htmlType="button"
            theme="borderless"
            type="tertiary"
            title={label}
            aria-current={mode === target ? "page" : undefined}
            disabled={target === "browser" && !ready}
            onClick={() => {
              page(target);
            }}
          >
            <WorkbenchIcon name={target} />
            <span className="rail-label">{label}</span>
            {target === "authorizations" && pending > 0 && <span className="navigation-count">{pending}</span>}
          </Button>
        ))}
      </nav>
      <ChromeLayoutControls client={chromeClient} browserMode={mode === "browser"} />
      <div className="rail-footer">
        {" "}
        <div>
          <Button
            htmlType="button"
            size="small"
            theme="borderless"
            type="tertiary"
            title={dark ? "浅色外观" : "深色外观"}
            onClick={() => setDark(!dark)}
          >
            <WorkbenchIcon name={dark ? "sun" : "theme"} />
            <span className="rail-label">{dark ? "浅色外观" : "深色外观"}</span>
          </Button>
          <Button
            htmlType="button"
            size="small"
            theme="borderless"
            type="tertiary"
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
            <WorkbenchIcon name="logout" />
            <span className="rail-label">{clientKind === "dashboard" ? "退出登录" : "退出"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
