// Adapted from the shadcn/ui New York Input Group registry (MIT); see components/README.md.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";
import { Textarea } from "./textarea";

export function InputGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        "group/input-group relative flex w-full min-w-0 flex-col gap-[var(--input-group-gap)] rounded-[var(--input-group-radius)] border border-input bg-background p-[var(--input-group-padding)] text-foreground shadow-[var(--input-group-shadow)] outline-none transition-[color,box-shadow]",
        "has-[[data-slot=input-group-control]:focus-visible]:ring-1 has-[[data-slot=input-group-control]:focus-visible]:ring-ring",
        "has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-destructive/20 dark:has-[[data-slot][aria-invalid=true]]:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

// The unlayered legacy form font reset overrides normal utilities. Remove these two
// important typography declarations when that reset is migrated.
export function InputGroupTextarea({ className, ...props }: ComponentProps<typeof Textarea>) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={cn(
        "min-h-[var(--multiline-min-height)] @max-input-group-compact:min-h-[var(--multiline-compact-height)] max-h-[var(--multiline-max-height)] min-w-0 resize-y overflow-auto rounded-none border-0 bg-transparent px-[var(--multiline-inline)] py-[var(--multiline-block)] text-[length:var(--conversation-font-size)]! md:text-[length:var(--conversation-font-size)]! leading-[var(--multiline-line-height)]! shadow-none focus-visible:ring-0 dark:bg-transparent",
        className,
      )}
      {...props}
    />
  );
}

// Keep the footer in DOM order and leave focus on the actual activated control.
export function InputGroupAddon({ className, align, ...props }: ComponentProps<"div"> & { align: "block-end" }) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(
        "flex w-full min-w-0 flex-wrap items-center justify-between gap-[var(--input-group-addon-gap)]",
        className,
      )}
      {...props}
    />
  );
}

export function InputGroupText({ className, ...props }: ComponentProps<"span">) {
  return (
    <span className={cn("text-[length:var(--input-group-hint-size)] text-muted-foreground", className)} {...props} />
  );
}
