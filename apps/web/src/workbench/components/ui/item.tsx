// Adapted from the shadcn/ui New York v4 Item registry (MIT).
import { forwardRef, type ComponentProps } from "react";
import { cn } from "../../lib/utils";

export const ItemButton = forwardRef<HTMLButtonElement, ComponentProps<"button"> & { size?: "default" | "compact" }>(
  ({ className, size = "default", ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      data-slot="item"
      data-size={size}
      className={cn(
        "group/item flex w-full min-w-0 items-center rounded-md border border-transparent text-start text-sm transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        size === "compact"
          ? "gap-2 px-2 py-1 aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
          : "flex-wrap gap-4 p-4",
        className,
      )}
      {...props}
    />
  ),
);
ItemButton.displayName = "ItemButton";

export function ItemMedia({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="item-media"
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md border bg-background text-muted-foreground [&>svg]:size-4",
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
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere group-data-[size=compact]/item:gap-0.5",
        className,
      )}
      {...props}
    />
  );
}

export function ItemTitle({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="item-title"
      className={cn(
        "text-sm font-medium leading-snug group-data-[size=compact]/item:truncate group-data-[size=compact]/item:text-[length:var(--item-compact-title-size)]",
        className,
      )}
      {...props}
    />
  );
}

export function ItemDescription({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="item-description"
      className={cn(
        "text-sm text-muted-foreground group-hover/item:text-accent-foreground group-data-[size=compact]/item:flex group-data-[size=compact]/item:items-center group-data-[size=compact]/item:gap-1 group-data-[size=compact]/item:text-[length:var(--item-compact-description-size)] group-data-[selected=true]/item:text-accent-foreground group-aria-[current=page]/item:text-accent-foreground",
        className,
      )}
      {...props}
    />
  );
}
