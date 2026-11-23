import { useEffect, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { Resizable } from "@douyinfe/semi-ui/lib/es/resizable";
import { IconExpand, IconTick, IconUndo, IconRefresh } from "@douyinfe/semi-icons";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { browserChromePolicy } from "@cwb/desktop-contracts";
import type { ChromeLayoutClient } from "./chrome-client";
import "./resizable-navigation.css";
export function ResizableNavigation({
  client,
  kind,
  browserMode,
  children,
}: {
  client: ChromeLayoutClient;
  kind: "rail" | "sidebar";
  browserMode: boolean;
  children: ReactNode;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot),
    effective = state.display.effective;
  const width = kind === "rail" ? effective.railWidth : effective.sidebarWidth;
  const name = kind === "rail" ? "功能栏宽度" : "会话列表宽度";
  const min = kind === "rail" ? 50 : 196,
    max = kind === "rail" ? 200 : 420;
  const viewportWidth = state.display.viewport.width;
  const enabled =
    viewportWidth >= (kind === "rail" ? 400 : 486) &&
    !(kind === "sidebar" && effective.workspaceHidden) &&
    !["preparing", "saving"].includes(state.phase);
  const keyboard = (event: KeyboardEvent) => {
    if (!enabled || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 16 : 8;
    let next =
      event.key === "Home" ? min : event.key === "End" ? max : width + (event.key === "ArrowRight" ? step : -step);
    if (kind === "rail") {
      if (width < 160 && event.key === "ArrowRight") next = 160;
      else if (width >= 160 && next < 160) next = 50;
    }
    void client.set({
      [kind === "rail" ? "railWidth" : "sidebarWidth"]: Math.max(min, Math.min(max, Math.round(next))),
    });
  };
  return (
    <aside
      className="chrome-navigation-frame"
      aria-label={kind === "rail" ? "功能与外观" : "工作区导航"}
      hidden={kind === "sidebar" && effective.sidebarCollapsed}
      style={{ width, flex: `0 0 ${width}px` }}
    >
      <Resizable
        className={`chrome-${kind}`}
        size={{ width, height: "100%" }}
        minWidth={Math.min(min, width)}
        maxWidth={Math.max(width, Math.min(max, viewportWidth))}
        enable={
          enabled
            ? {
                right: true,
                top: false,
                bottom: false,
                left: false,
                topLeft: false,
                topRight: false,
                bottomLeft: false,
                bottomRight: false,
              }
            : false
        }
        handleStyle={{ right: { width: 8, right: 0, zIndex: 2 } }}
        handleClass={{ right: "chrome-resize-handle" }}
        handleNode={{
          right: (
            <div
              role="separator"
              tabIndex={enabled ? 0 : -1}
              aria-label={name}
              aria-orientation="vertical"
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={width}
              aria-controls={kind === "rail" ? "workbench-functions" : "workbench-navigation"}
              onKeyDown={keyboard}
            />
          ),
        }}
        onResizeStart={() => client.startDrag()}
        onChange={(size) => {
          if (enabled && typeof size.width === "number")
            client.change({ [kind === "rail" ? "railWidth" : "sidebarWidth"]: Math.round(size.width) });
        }}
        onResizeEnd={() => {
          if (!browserMode) void client.finish();
        }}
        style={{
          display: kind === "sidebar" && effective.sidebarCollapsed ? "none" : "flex",
          flex: "0 0 auto",
          minHeight: 0,
        }}
      >
        {children}
      </Resizable>
    </aside>
  );
}
export function ChromeLayoutControls({ client, browserMode }: { client: ChromeLayoutClient; browserMode: boolean }) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const busy = state.phase === "preparing" || state.phase === "saving";
  return (
    <div className="chrome-layout-controls">
      {state.phase === "idle" ? (
        <Button
          htmlType="button"
          type="tertiary"
          theme="borderless"
          aria-label="调整布局"
          onClick={() => void client.begin()}
        >
          <IconExpand aria-hidden />
          <span className="rail-label">调整布局</span>
        </Button>
      ) : (
        <>
          <p role="status" className="rail-label">
            {state.phase === "error"
              ? "布局尚未确认。"
              : busy
                ? "正在确认布局…"
                : browserMode
                  ? "网页已隐藏，可拖动边界。"
                  : "调整导航宽度"}
          </p>
          <Button
            htmlType="button"
            type="tertiary"
            theme="outline"
            disabled={busy}
            aria-label="完成布局调整"
            title="完成布局调整"
            onClick={() => void client.finish()}
          >
            <IconTick aria-hidden />
            <span className="rail-label">完成</span>
          </Button>
          <Button
            htmlType="button"
            type="tertiary"
            theme="borderless"
            disabled={busy}
            aria-label="恢复原布局"
            title="恢复原布局"
            onClick={() => void client.finish(true)}
          >
            <IconUndo aria-hidden />
            <span className="rail-label">恢复</span>
          </Button>
          {state.phase === "error" && (
            <Button
              htmlType="button"
              type="tertiary"
              theme="borderless"
              aria-label="读取当前布局"
              title="读取当前布局"
              onClick={() => void client.refresh()}
            >
              <IconRefresh aria-hidden />
              <span className="rail-label">读取布局</span>
            </Button>
          )}
        </>
      )}
      {state.error && (
        <p role="alert" className="rail-label">
          {state.error}
        </p>
      )}
    </div>
  );
}
export function useChromeViewport(client: ChromeLayoutClient) {
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void client.refresh());
    };
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
    };
  }, [client]);
}
