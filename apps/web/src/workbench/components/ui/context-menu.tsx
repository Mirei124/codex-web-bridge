// Adapted from the shadcn/ui New York v4 Radix Context Menu registry (MIT).
import { useRef, type ComponentProps } from "react";
import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import { cn } from "../../lib/utils";
import { colorClasses } from "./color-classes";
import { usePortalContainer } from "./portal-container";

export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;

export function ContextMenuContent({
  className,
  container,
  restoreFocus,
  onEscapeKeyDown,
  onCloseAutoFocus,
  ...props
}: ComponentProps<typeof ContextMenuPrimitive.Content> & {
  container?: HTMLElement;
  restoreFocus?: () => HTMLElement | null;
}) {
  const defaultContainer = usePortalContainer();
  const escapeRequested = useRef(false);
  return (
    <ContextMenuPrimitive.Portal container={container ?? defaultContainer}>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        className={cn(
          "message-context-menu z-[var(--context-menu-layer)] max-h-[var(--radix-context-menu-content-available-height)] min-w-[var(--context-menu-min-width)] overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground",
          colorClasses.menuShadow,
          className,
        )}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event);
          if (!event.defaultPrevented) escapeRequested.current = true;
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          const trigger = escapeRequested.current ? restoreFocus?.() : undefined;
          escapeRequested.current = false;
          if (!event.defaultPrevented && trigger?.isConnected) {
            event.preventDefault();
            trigger.focus({ preventScroll: true });
          }
        }}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  );
}

export function ContextMenuItem({ className, ...props }: ComponentProps<typeof ContextMenuPrimitive.Item>) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      className={cn(
        "relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-sm outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        colorClasses.menuHighlight,
        className,
      )}
      {...props}
    />
  );
}
