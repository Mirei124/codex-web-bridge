// Horizontal composition adapted from shadcn/ui Button Group (MIT).
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

export function ButtonGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      role="group"
      data-slot="button-group"
      className={cn(
        "inline-flex w-fit items-stretch [&>button:focus-visible]:relative [&>button:focus-visible]:z-10 [&>button:not(:first-child)]:rounded-s-none [&>button:not(:first-child)]:border-s-0 [&>button:not(:last-child)]:rounded-e-none",
        className,
      )}
      {...props}
    />
  );
}
