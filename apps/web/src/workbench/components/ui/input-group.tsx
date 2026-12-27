// Adapted from the shadcn/ui New York Input Group registry (MIT); see components/README.md.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";
import { Textarea } from "./textarea";
import { Input } from "./input";

export function InputGroup({
  className,
  layout = "multiline",
  ...props
}: ComponentProps<"div"> & { layout?: "multiline" | "single-line" }) {
  return (
    <div
      data-slot="input-group"
      role="group"
      className={cn(
        "group/input-group relative flex w-full min-w-0 border border-input bg-background text-foreground outline-none transition-[color,box-shadow]",
        layout === "single-line"
          ? "h-9 items-center rounded-md pe-1"
          : "flex-col gap-[var(--input-group-gap)] rounded-[var(--input-group-radius)] p-[var(--input-group-padding)] shadow-[var(--input-group-shadow)]",
        "has-[[data-slot=input-group-control]:focus-visible]:ring-1 has-[[data-slot=input-group-control]:focus-visible]:ring-ring",
        "has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]]:ring-destructive/20 dark:has-[[data-slot][aria-invalid=true]]:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export function InputGroupInput({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <Input
      data-slot="input-group-control"
      className={cn("h-full min-w-0 flex-1 rounded-none border-0 bg-transparent focus-visible:ring-0", className)}
      {...props}
    />
  );
}

export function InputGroupTextarea({ className, ...props }: ComponentProps<typeof Textarea>) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={cn(
        "min-h-[var(--multiline-min-height)] @max-input-group-compact:min-h-[var(--multiline-compact-height)] max-h-[var(--multiline-max-height)] min-w-0 resize-y overflow-auto rounded-none border-0 bg-transparent px-[var(--multiline-inline)] py-[var(--multiline-block)] text-[length:var(--conversation-font-size)] md:text-[length:var(--conversation-font-size)] leading-[var(--multiline-line-height)] shadow-none focus-visible:ring-0 dark:bg-transparent",
        className,
      )}
      {...props}
    />
  );
}

// Keep the add-on after the input in DOM order.
export function InputGroupAddon({
  className,
  align,
  ...props
}: ComponentProps<"div"> & { align: "block-end" | "inline-end" }) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={cn(
        align === "inline-end"
          ? "flex shrink-0 items-center"
          : "flex w-full min-w-0 flex-wrap items-center justify-between gap-[var(--input-group-addon-gap)]",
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
