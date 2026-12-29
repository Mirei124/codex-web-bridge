import { useWorkbenchAppearance } from "../components/appearance";
import { colorClasses } from "../components/ui/color-classes";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { RefreshCw } from "lucide-react";
import { NavigationAction } from "../components/ui/navigation-action";
import { FieldDescription } from "../components/ui/field-description";
import type { ChromeDrag, ChromeLayoutClient } from "./chrome-client";
export function ResizableNavigation({
  client,
  kind,
  scope,
  children,
  hidden = false,
}: {
  client: ChromeLayoutClient;
  kind: "rail" | "sidebar";
  scope?: string;
  children: ReactNode;
  hidden?: boolean;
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
  const available =
    viewportWidth >= (kind === "rail" ? 400 : 486) && !(kind === "sidebar" && effective.workspaceHidden);
  const enabled = available && state.phase === "idle";
  const drag = useRef<{
    id: number;
    x: number;
    width: number;
    element: HTMLDivElement;
    session: ChromeDrag;
  }>(undefined);
  const endDrag = (cancel: boolean) => {
    const pointer = drag.current;
    if (!pointer) return;
    drag.current = undefined;
    pointer.session.end(cancel);
    if (pointer.element.hasPointerCapture?.(pointer.id)) pointer.element.releasePointerCapture(pointer.id);
  };
  useLayoutEffect(() => {
    const cancel = () => {
      endDrag(true);
      client.cancelDrag();
    };
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [client, scope]);
  useLayoutEffect(() => {
    if (drag.current && (state.phase === "error" || !drag.current.session.active())) endDrag(true);
  }, [state]);
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const pointer = drag.current;
    if (!pointer || pointer.id !== event.pointerId) return;
    const next = pointer.width + event.clientX - pointer.x;
    pointer.session.change({
      [kind === "rail" ? "railWidth" : "sidebarWidth"]: Math.max(
        Math.min(min, width),
        Math.min(Math.max(width, Math.min(max, viewportWidth)), Math.round(next)),
      ),
    });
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
    void client.set({
      [kind === "rail" ? "railWidth" : "sidebarWidth"]: Math.max(min, Math.min(max, Math.round(next))),
    });
  };
  return (
    <aside
      className="chrome-navigation-frame flex h-full min-h-0 min-w-0"
      aria-label={kind === "rail" ? "功能与外观" : "工作区导航"}
      hidden={hidden || (kind === "sidebar" && effective.sidebarCollapsed)}
      style={{ width: layoutWidth, flex: `0 0 ${layoutWidth}px` }}
    >
      <div className={`chrome-${kind} relative flex h-full min-h-0 min-w-0`} style={{ width: layoutWidth }}>
        {children}
        <div
          className={`chrome-resize-handle absolute inset-y-0 end-0 z-2 h-full w-[var(--dock-splitter-active-size)] cursor-col-resize touch-none ${colorClasses.resizeFocus}`}
          role="separator"
          hidden={!available && !drag.current?.session.active()}
          tabIndex={available ? 0 : -1}
          aria-label={name}
          aria-orientation="vertical"
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={width}
          aria-controls={kind === "rail" ? "workbench-functions" : "workbench-navigation"}
          onKeyDown={keyboard}
          onPointerDown={(event) => {
            if (!enabled || event.button !== 0 || drag.current) return;
            const element = event.currentTarget;
            element.setPointerCapture(event.pointerId);
            const session = client.startDrag();
            if (!session) {
              element.releasePointerCapture(event.pointerId);
              return;
            }
            drag.current = { id: event.pointerId, x: event.clientX, width, element, session };
            event.preventDefault();
          }}
          onPointerMove={move}
          onPointerUp={(event) => {
            if (drag.current?.id !== event.pointerId) return;
            move(event);
            endDrag(false);
          }}
          onPointerCancel={(event) => {
            if (drag.current?.id === event.pointerId) endDrag(true);
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.id === event.pointerId) endDrag(true);
          }}
        />
      </div>
    </aside>
  );
}
export function ChromeLayoutRecovery({ client, expanded = false }: { client: ChromeLayoutClient; expanded?: boolean }) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  if (state.phase !== "error") return null;
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${expanded ? "" : "items-center"}`}>
      <NavigationAction
        type="button"
        variant="ghost"
        expanded={expanded}
        label="读取当前布局"
        icon={<RefreshCw />}
        onClick={() => void client.refresh()}
      >
        读取布局
      </NavigationAction>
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
