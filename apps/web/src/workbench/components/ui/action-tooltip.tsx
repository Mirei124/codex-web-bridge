import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";

/**
 * Radix opens on focus immediately and closes on ancestor scroll. Wait until
 * native focus scrolling has settled before mounting its content.
 */
export function ActionTooltip({
  children,
  content,
  contentClassName,
  disableHoverableContent,
}: {
  children: ReactElement;
  content: ReactNode;
  contentClassName?: string;
  disableHoverableContent?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(true);
  const cancelFrame = useRef<() => void>(undefined);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const clearDelay = () => {
    cancelFrame.current?.();
    cancelFrame.current = undefined;
    setReady(true);
  };

  useEffect(() => () => cancelFrame.current?.(), []);

  useEffect(() => {
    const trigger = triggerRef.current;
    const triggerWindow = trigger?.ownerDocument.defaultView;
    if (!open || !ready || !trigger || !triggerWindow || triggerWindow === window) return;

    // Radix's scroll listener uses the rendering window and its Node constructor.
    // Detached tabs need the same ancestor-scroll dismissal in their own window.
    const dismissOnScroll = (event: Event) => {
      const target = event.target;
      if (target === triggerWindow || (target instanceof triggerWindow.Node && target.contains(trigger))) {
        setOpen(false);
      }
    };
    triggerWindow.addEventListener("scroll", dismissOnScroll, true);
    return () => triggerWindow.removeEventListener("scroll", dismissOnScroll, true);
  }, [open, ready]);

  const deferFocusContent = (trigger: HTMLElement) => {
    clearDelay();
    const owner = trigger.ownerDocument.defaultView;
    if (!owner || !trigger.matches(":focus-visible")) return;
    setReady(false);
    let frame = owner.requestAnimationFrame(() => {
      frame = owner.requestAnimationFrame(() => {
        cancelFrame.current = undefined;
        setReady(true);
      });
    });
    cancelFrame.current = () => owner.cancelAnimationFrame(frame);
  };

  return (
    <TooltipProvider disableHoverableContent={disableHoverableContent}>
      <Tooltip
        open={open}
        onOpenChange={(next) => {
          if (!next) clearDelay();
          setOpen(next);
        }}
      >
        <TooltipTrigger
          asChild
          ref={triggerRef}
          onFocus={(event) => deferFocusContent(event.currentTarget)}
          onBlur={clearDelay}
          onPointerDown={clearDelay}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !ready) {
              clearDelay();
              setOpen(false);
            }
          }}
        >
          {children}
        </TooltipTrigger>
        {ready && (
          <TooltipContent
            className={cn(
              "max-w-[min(var(--floating-panel-width),var(--radix-tooltip-content-available-width))] whitespace-pre-line break-all",
              contentClassName,
            )}
          >
            {content}
          </TooltipContent>
        )}
      </Tooltip>
    </TooltipProvider>
  );
}
