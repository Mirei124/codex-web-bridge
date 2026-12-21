// Adapted from the shadcn/ui New York v4 Item registry (MIT).
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

export function ItemButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="item"
      className={cn(
        "group/item flex w-full min-w-0 flex-wrap items-center gap-4 rounded-md border border-transparent p-4 text-start text-sm transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export function ItemContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="item-content"
      className={cn("flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere", className)}
      {...props}
    />
  );
}

export function ItemTitle({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="item-title" className={cn("text-sm font-medium leading-snug", className)} {...props} />;
}

export function ItemDescription({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="item-description"
      className={cn("text-sm text-muted-foreground group-hover/item:text-accent-foreground", className)}
      {...props}
    />
  );
}
