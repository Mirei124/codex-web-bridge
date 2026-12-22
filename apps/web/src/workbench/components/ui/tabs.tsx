import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

import { cn } from "../../lib/utils";

const Tabs = TabsPrimitive.Root;

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & { variant?: "default" | "navigation" }
>(({ className, onKeyDownCapture, loop = true, variant = "default", ...props }, ref) => (
  <TabsPrimitive.List
    loop={loop}
    onKeyDownCapture={(event) => {
      onKeyDownCapture?.(event);
      const list = event.currentTarget;
      // Radix roving focus checks the renderer's global document.activeElement.
      // In a detached window that can focus every candidate in succession.
      if (
        event.defaultPrevented ||
        list.ownerDocument === document ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const vertical = list.getAttribute("aria-orientation") === "vertical";
      const previousKey = vertical ? "ArrowUp" : "ArrowLeft";
      const nextKey = vertical ? "ArrowDown" : "ArrowRight";
      if (![previousKey, nextKey, "Home", "End"].includes(event.key)) return;
      const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]')).filter(
        (tab) => tab.closest('[role="tablist"]') === list && !tab.matches(':disabled, [aria-disabled="true"]'),
      );
      const current = tabs.indexOf(event.target as HTMLElement);
      if (current < 0) return;
      event.preventDefault();
      const rtl = !vertical && list.ownerDocument.defaultView?.getComputedStyle(list).direction === "rtl";
      const direction = (event.key === nextKey ? 1 : -1) * (rtl ? -1 : 1);
      const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : current + direction;
      tabs[loop ? (index + tabs.length) % tabs.length : index]?.focus({ preventScroll: true });
    }}
    ref={ref}
    className={cn(
      variant === "navigation"
        ? "flex h-auto min-w-0 items-stretch gap-1 bg-transparent text-muted-foreground data-[orientation=vertical]:flex-col data-[orientation=horizontal]:flex-row data-[orientation=horizontal]:flex-wrap"
        : "inline-flex h-9 items-center justify-center rounded-lg bg-muted p-1 text-muted-foreground",
      className,
    )}
    {...props}
  />
));
TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger> & { variant?: "default" | "navigation" }
>(({ className, variant = "default", ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow forced-colors:data-[state=active]:outline",
      variant === "navigation" &&
        "min-w-0 justify-start whitespace-normal wrap-anywhere hover:bg-accent hover:text-accent-foreground",
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      "mt-2 min-h-0 min-w-0 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      className,
    )}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsList, TabsTrigger, TabsContent };
