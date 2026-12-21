// Adapted from the shadcn/ui New York v4 Attachment registry (MIT).
import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";

export function Attachment({
  className,
  state = "done",
  asChild,
  ...props
}: ComponentProps<"div"> & { state?: "idle" | "error" | "done"; asChild?: boolean }) {
  const Comp = asChild ? Slot : "div";
  return (
    <Comp
      data-slot="attachment"
      data-state={state}
      className={cn(
        "group/attachment relative flex w-fit max-w-full min-w-0 shrink-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 text-card-foreground transition-colors data-[state=error]:border-destructive/50 data-[state=idle]:border-dashed",
        className,
      )}
      {...props}
    />
  );
}

export function AttachmentMedia({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="attachment-media"
      className={cn(
        "relative flex size-[var(--attachment-media-size)] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-foreground [&_img]:size-full [&_img]:object-contain",
        className,
      )}
      {...props}
    />
  );
}

export function AttachmentContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="attachment-content"
      className={cn("max-w-full min-w-0 flex-1 leading-tight", className)}
      {...props}
    />
  );
}

export function AttachmentTitle({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="attachment-title"
      className={cn("block max-w-full min-w-0 break-all font-medium", className)}
      {...props}
    />
  );
}

export function AttachmentDescription({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="attachment-description"
      className={cn(
        "block min-w-0 max-w-full break-all text-xs text-muted-foreground group-data-[state=error]/attachment:text-destructive",
        className,
      )}
      {...props}
    />
  );
}

export function AttachmentActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="attachment-actions"
      className={cn("relative flex shrink-0 flex-wrap items-center gap-1", className)}
      {...props}
    />
  );
}

export function AttachmentGroup({ className, asChild, ...props }: ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "div";
  return (
    <Comp
      data-slot="attachment-group"
      className={cn(
        "flex min-w-0 max-w-full snap-x snap-proximity gap-2 overflow-x-auto overscroll-x-contain p-1 *:data-[slot=attachment]:snap-start",
        className,
      )}
      {...props}
    />
  );
}

/** Keep attached work independently scrollable so the message field and send controls stay visible. */
export function AttachmentShelf({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("min-w-0 max-h-[min(var(--attachment-shelf-max-height),25vh)] overflow-y-auto", className)}
      {...props}
    />
  );
}
