import { useWorkbenchAppearance } from "../components/appearance";
import { colorClasses } from "../components/ui/color-classes";
import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { Maximize2, Check, Undo2, RefreshCw } from "lucide-react";
import { NavigationAction } from "../components/ui/navigation-action";
import { FieldDescription } from "../components/ui/field-description";
import { browserChromePolicy } from "@cwb/desktop-contracts";
import type { ChromeLayoutClient } from "./chrome-client";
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
  const { scale } = useWorkbenchAppearance();
  // Canonical widths are viewport coordinates. The DOM workbench itself is CSS-zoomed.
  const layoutWidth = (width * 100) / scale;
  const name = kind === "rail" ? "功能栏宽度" : "会话列表宽度";
  const min = kind === "rail" ? 50 : 196,
    max = kind === "rail" ? 200 : 420;
  const viewportWidth = state.display.viewport.width;
  const enabled =
    viewportWidth >= (kind === "rail" ? 400 : 486) &&
    !(kind === "sidebar" && effective.workspaceHidden) &&
    !["preparing", "saving"].includes(state.phase);
  const drag = useRef<{ id: number; x: number; width: number }>(undefined);
  const finishDrag = () => {
    if (!drag.current) return;
    drag.current = undefined;
    if (!browserMode) void client.finish();
  };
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
    void client.set(
      {
        [kind === "rail" ? "railWidth" : "sidebarWidth"]: Math.max(min, Math.min(max, Math.round(next))),
      },
      browserMode,
    );
  };
  return (
    <aside
      className="chrome-navigation-frame flex h-full min-h-0 min-w-0"
      aria-label={kind === "rail" ? "功能与外观" : "工作区导航"}
      hidden={kind === "sidebar" && effective.sidebarCollapsed}
      style={{ width: layoutWidth, flex: `0 0 ${layoutWidth}px` }}
    >
      <div className={`chrome-${kind} relative flex h-full min-h-0 min-w-0`} style={{ width: layoutWidth }}>
        {children}
        <div
          className={`chrome-resize-handle absolute inset-y-0 end-0 z-2 h-full w-[var(--dock-splitter-active-size)] cursor-col-resize touch-none ${colorClasses.resizeFocus}`}
          role="separator"
          hidden={!enabled}
          tabIndex={enabled ? 0 : -1}
          aria-label={name}
          aria-orientation="vertical"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={width}
          aria-controls={kind === "rail" ? "workbench-functions" : "workbench-navigation"}
          onKeyDown={keyboard}
          onPointerDown={(event) => {
            if (!enabled || event.button !== 0 || !client.startDrag(browserMode)) return;
            drag.current = { id: event.pointerId, x: event.clientX, width };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
          }}
          onPointerMove={(event) => {
            if (!drag.current || drag.current.id !== event.pointerId) return;
            const next = drag.current.width + event.clientX - drag.current.x;
            client.change({
              [kind === "rail" ? "railWidth" : "sidebarWidth"]: Math.max(
                Math.min(min, width),
                Math.min(Math.max(width, Math.min(max, viewportWidth)), Math.round(next)),
              ),
            });
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
        />
      </div>
    </aside>
  );
}
export function ChromeLayoutControls({
  client,
  browserMode,
  expanded = false,
}: {
  client: ChromeLayoutClient;
  browserMode: boolean;
  expanded?: boolean;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const busy = state.phase === "preparing" || state.phase === "saving";
  if (!browserMode && state.phase !== "error") return null;
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${expanded ? "" : "items-center"}`}>
      {state.phase === "idle" ? (
        <NavigationAction
          type="button"

          variant="ghost"
          expanded={expanded}
          label="调整布局"
          icon={<Maximize2 />}
          onClick={() => void client.begin()}
        >
          调整布局
        </NavigationAction>
      ) : (
        <>
          <p role="status" className="sr-only">
            {state.phase === "error"
              ? "布局尚未确认。"
              : busy
                ? "正在确认布局…"
                : browserMode
                  ? "网页已隐藏，可拖动边界。"
                  : "调整导航宽度"}
          </p>
          <NavigationAction
            type="button"

            variant="outline"
            disabled={busy}
            expanded={expanded}
            label="完成布局调整"
            icon={<Check />}
            title="完成布局调整"
            onClick={() => void client.finish()}
          >
            完成
          </NavigationAction>
          <NavigationAction
            type="button"

            variant="ghost"
            disabled={busy}
            expanded={expanded}
            label="恢复原布局"
            icon={<Undo2 />}
            title="恢复原布局"
            onClick={() => void client.finish(true)}
          >
            恢复
          </NavigationAction>
          {state.phase === "error" && (
            <NavigationAction
              type="button"

              variant="ghost"
              expanded={expanded}
              label="读取当前布局"
              icon={<RefreshCw />}
              title="读取当前布局"
              onClick={() => void client.refresh()}
            >
              读取布局
            </NavigationAction>
          )}
        </>
      )}
      {state.error && (
        <FieldDescription role="alert" className={expanded ? "wrap-anywhere" : "sr-only"}>
          {state.error}
        </FieldDescription>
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
