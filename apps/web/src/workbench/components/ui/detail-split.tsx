import { forwardRef, useEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/utils";

export function DetailSplit({
  className,
  children,
  workspace,
  embedded,
  ...props
}: ComponentPropsWithoutRef<"div"> & { workspace?: boolean; embedded?: boolean }) {
  return (
    <div
      data-slot="detail-split"
      className={cn("@container/detail-split flex min-h-0 min-w-0 flex-1 flex-col", !embedded && "min-h-24")}
    >
      <div
        data-slot="detail-grid"
        className={cn(
          "grid min-h-0 min-w-0 flex-1 grid-cols-1 content-start [&>*]:min-w-0",
          !embedded && "overflow-y-auto",
          workspace
            ? "@min-detail-workspace/detail-split:has-[>[data-slot=detail-pane]:not([hidden])]:grid-cols-[var(--detail-workspace-columns)]"
            : "@min-detail-standard/detail-split:has-[>[data-slot=detail-pane]:not([hidden])]:grid-cols-[var(--detail-standard-columns)]",
          !embedded &&
            (workspace
              ? "@min-detail-workspace/detail-split:grid-rows-[minmax(0,1fr)] @min-detail-workspace/detail-split:overflow-hidden @min-detail-workspace/detail-split:[&>*]:min-h-0 @min-detail-workspace/detail-split:[&>*]:overflow-y-auto"
              : "@min-detail-standard/detail-split:grid-rows-[minmax(0,1fr)] @min-detail-standard/detail-split:overflow-hidden @min-detail-standard/detail-split:[&>*]:min-h-0 @min-detail-standard/detail-split:[&>*]:overflow-y-auto"),
          workspace
            ? "@min-detail-workspace/detail-split:[&>[data-slot=detail-pane]]:border-t-0 @min-detail-workspace/detail-split:[&>[data-slot=detail-pane]]:border-s"
            : "@min-detail-standard/detail-split:[&>[data-slot=detail-pane]]:border-t-0 @min-detail-standard/detail-split:[&>[data-slot=detail-pane]]:border-s",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </div>
  );
}

export const DetailPane = forwardRef<HTMLElement, ComponentPropsWithoutRef<"aside">>(({ className, ...props }, ref) => (
  <aside
    data-slot="detail-pane"
    ref={ref}
    tabIndex={-1}
    className={cn(
      "min-w-0 wrap-anywhere border-t border-border focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
      className,
    )}
    {...props}
  />
));
DetailPane.displayName = "DetailPane";

export function DetailTableRegion({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div
      role="region"
      tabIndex={0}
      className={cn(
        "min-w-0 shrink-0 overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        className,
      )}
      {...props}
    />
  );
}

function scrollableAncestor(target: HTMLElement) {
  const owner = target.ownerDocument;
  for (let parent = target.parentElement; parent && parent !== owner.body; parent = parent.parentElement) {
    const overflow = owner.defaultView?.getComputedStyle(parent).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
  }
}

function revealDetail(detail: HTMLElement) {
  const stacked =
    !!detail.previousElementSibling &&
    detail.previousElementSibling.getBoundingClientRect().top < detail.getBoundingClientRect().top - 1;
  // Scrolling an oversized detail as a whole can leave its title above the viewport.
  const heading = detail.querySelector<HTMLElement>(":scope > header") ?? detail;
  heading.scrollIntoView?.({ block: stacked ? "start" : "nearest", inline: "nearest" });
}

export function useDetailNavigation() {
  const pane = useRef<HTMLElement>(null);
  const invoker = useRef<HTMLElement>(null);
  const lastScroll = useRef<{ element: HTMLElement; top: number }>(undefined);
  const frame = useRef(0);
  const open = (trigger?: HTMLElement) => {
    if (trigger) {
      invoker.current = trigger;
      const scroll = scrollableAncestor(trigger);
      lastScroll.current = scroll && { element: scroll, top: scroll.scrollTop };
    }
    const view = trigger?.ownerDocument.defaultView ?? pane.current?.ownerDocument.defaultView;
    if (!view) return;
    view.cancelAnimationFrame(frame.current);
    frame.current = view.requestAnimationFrame(() => {
      const detail = pane.current;
      if (!detail || detail.hidden) return;
      detail.scrollTop = 0;
      revealDetail(detail);
      detail.focus({ preventScroll: true });
    });
  };
  const close = (fallback?: HTMLElement | null) => {
    const previous = invoker.current;
    const target = previous?.isConnected && !previous.matches(":disabled") ? previous : fallback;
    const view = target?.ownerDocument.defaultView;
    if (!view) return;
    view.cancelAnimationFrame(frame.current);
    frame.current = view.requestAnimationFrame(() => {
      const scroll = lastScroll.current;
      if (scroll?.element.isConnected) scroll.element.scrollTop = scroll.top;
      if (target?.isConnected && !target.matches(":disabled")) target.focus();
      else if (fallback?.isConnected) fallback.focus();
    });
  };
  useEffect(() => {
    const detail = pane.current;
    const grid = detail?.parentElement;
    const view = detail?.ownerDocument.defaultView;
    if (!detail || !grid || !view) return;
    let width = grid.clientWidth;
    let height = grid.clientHeight;
    const observer =
      typeof view.ResizeObserver === "function"
        ? new view.ResizeObserver(() => {
            if (grid.clientWidth === width && grid.clientHeight === height) return;
            width = grid.clientWidth;
            height = grid.clientHeight;
            const active = detail.ownerDocument.activeElement;
            if (detail.hidden) return;
            if (active === detail || active === invoker.current) revealDetail(detail);
            else if (active instanceof view.HTMLElement && detail.contains(active))
              active.scrollIntoView?.({ block: "nearest", inline: "nearest" });
          })
        : undefined;
    observer?.observe(grid);
    return () => {
      observer?.disconnect();
      view.cancelAnimationFrame(frame.current);
    };
  }, []);
  return { pane, open, close };
}
