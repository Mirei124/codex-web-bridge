import { usePageSidebarHidden, type PageSidebar } from "./page-sidebar";
import { useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ComponentPropsWithoutRef } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";
import { Tabs } from "./tabs";

export function ManagementLayout({
  className,
  asChild,
  ...props
}: ComponentPropsWithoutRef<"div"> & { asChild?: boolean }) {
  const Element = asChild ? Slot : "div";
  return (
    <Element
      className={cn(
        "management-layout grid min-h-0 min-w-0 flex-1 grid-cols-[var(--management-columns)] has-[>[data-page-sidebar][hidden]]:grid-cols-1! has-[>[data-page-sidebar][hidden]]:grid-rows-1! @max-management-narrow/management:grid-cols-1 @max-management-narrow/management:grid-rows-[auto_minmax(0,1fr)]",
        className,
      )}
      {...props}
    />
  );
}

/** Uses the management layout's container breakpoint for both visual flow and Radix navigation. */
export function ManagementTabs({
  className,
  orientation: fixedOrientation,
  ...props
}: ComponentPropsWithoutRef<typeof Tabs>) {
  const root = useRef<HTMLDivElement>(null);
  const [orientation, setOrientation] = useState<"vertical" | "horizontal">("vertical");
  useLayoutEffect(() => {
    const node = root.current;
    const view = node?.ownerDocument.defaultView;
    if (!node || !view) return;
    const container = node.parentElement ?? node;
    const update = () => {
      if (fixedOrientation) return;
      const flow = view.getComputedStyle(node).getPropertyValue("--management-tabs-flow").trim();
      setOrientation(flow === "horizontal" ? "horizontal" : "vertical");
    };
    update();
    let { clientWidth: width, clientHeight: height } = container;
    const observer =
      typeof view.ResizeObserver === "function"
        ? new view.ResizeObserver(() => {
            const { clientWidth, clientHeight } = container;
            if (clientWidth === width && clientHeight === height) return;
            width = clientWidth;
            height = clientHeight;
            update();
            const active = node.ownerDocument.activeElement;
            if (active instanceof view.HTMLElement && node.contains(active))
              active.scrollIntoView?.({ block: "nearest", inline: "nearest" });
          })
        : undefined;
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [fixedOrientation]);
  const tabs = (
    <Tabs
      ref={root}
      orientation={fixedOrientation ?? orientation}
      className={cn(
        fixedOrientation
          ? "flex min-h-0 flex-1 flex-col"
          : "[--management-tabs-flow:vertical] @max-management-narrow/management:[--management-tabs-flow:horizontal]",
        className,
      )}
      {...props}
    />
  );
  return fixedOrientation ? tabs : <ManagementLayout asChild>{tabs}</ManagementLayout>;
}

export function ManagementNavigation({
  className,
  asChild,
  pageSidebar,
  hidden,
  ...props
}: ComponentPropsWithoutRef<"aside"> & { asChild?: boolean; pageSidebar?: PageSidebar }) {
  const Element = asChild ? Slot : "aside";
  const collapsed = usePageSidebarHidden(pageSidebar);
  return (
    <Element
      data-page-sidebar={pageSidebar}
      hidden={hidden || collapsed || undefined}
      className={cn(
        "management-nav min-h-0 min-w-0 overflow-auto border-e border-border bg-nav p-2 @max-management-narrow/management:max-h-[var(--management-nav-max-height)] @max-management-narrow/management:border-e-0 @max-management-narrow/management:border-b",
        className,
      )}
      {...props}
    />
  );
}

export const managementBodyClassName =
  "management-body @container mx-auto w-[min(100%,var(--management-body-width))] min-w-0 px-[var(--management-body-padding)] py-3.5 [&_:is(form,fieldset,select,input,textarea)]:min-w-0 [&_:is(form,fieldset,select,input,textarea)]:max-w-full";

export function ManagementBody({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div className={cn(managementBodyClassName, className)} {...props} />;
}

export function ManagementContent({
  className,
  children,
  fullWidth,
  ...props
}: ComponentPropsWithRef<"div"> & { fullWidth?: boolean }) {
  return (
    <div className={cn("management-main min-h-0 min-w-0 overflow-auto", className)} {...props}>
      <ManagementBody className={fullWidth ? "w-full" : undefined}>{children}</ManagementBody>
    </div>
  );
}
