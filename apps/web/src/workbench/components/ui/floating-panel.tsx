import { createContext, useContext, type ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";
import { colorClasses } from "./color-classes";

const FloatingPanelLayer = createContext(false);

export function useNestedFloatingLayer() {
  return useContext(FloatingPanelLayer);
}

export function FloatingPanel({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="floating-panel"
      className={cn(
        "z-[var(--floating-panel-layer)] box-border flex flex-col w-[min(var(--floating-panel-width),calc(100vw_-_var(--floating-panel-gutter)))] overflow-auto rounded-[var(--floating-panel-radius)] border border-border",
        colorClasses.popover,
        colorClasses.floatingShadow,
        className,
      )}
      {...props}
    >
      <FloatingPanelLayer.Provider value>{children}</FloatingPanelLayer.Provider>
    </div>
  );
}

export function FloatingPanelBody({ className, asChild, ...props }: ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "div";
  return <Comp className={cn("flex min-h-0 min-w-0 flex-col gap-2 p-3", className)} {...props} />;
}
