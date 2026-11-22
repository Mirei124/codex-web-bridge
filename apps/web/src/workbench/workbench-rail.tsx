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
  return (
    <aside className="workbench-rail" aria-label="功能与外观">
      <Button
        htmlType="button"
        theme="borderless"
        type="tertiary"
        className="rail-home"
        title="工作台首页"
        onClick={() => page("welcome")}
        aria-label="工作台首页"
        aria-current={mode === "welcome" ? "page" : undefined}
      >
        <WorkbenchIcon name="home" />
      </Button>
      <Button
        htmlType="button"
        theme="borderless"
        type="tertiary"
        aria-label={sidebarCollapsed && mode !== "browser" ? "展开导航" : "收起导航"}
        title={mode === "browser" ? "浏览器保持固定导航边界" : "切换导航"}
        aria-expanded={!sidebarCollapsed || mode === "browser"}
        aria-controls="workbench-navigation"
        disabled={mode === "browser"}
        onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
      >
        <WorkbenchIcon name="panel" />
      </Button>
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
            {target === "authorizations" && !!snapshot?.pending.length && (
              <span className="navigation-count">{snapshot.pending.length}</span>
            )}
          </Button>
        ))}
      </nav>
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
    </aside>
  );
}
