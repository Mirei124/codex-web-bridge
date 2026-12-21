// Adapted from the shadcn/ui New York v4 Message and Bubble registries (MIT).
import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";

export function Message({ className, align = "start", ...props }: ComponentProps<"div"> & { align?: "start" | "end" }) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn(
        "group/message relative flex w-full min-w-0 gap-2 text-sm data-[align=end]:flex-row-reverse",
        className,
      )}
      {...props}
    />
  );
}

export function MessageContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="message-content"
      className={cn(
        "flex w-full min-w-0 flex-col gap-2 wrap-break-word group-data-[align=end]/message:items-end",
        className,
      )}
      {...props}
    />
  );
}

export function MessageHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="message-header"
      className={cn("flex min-w-0 max-w-full items-center gap-2 text-xs font-medium text-foreground", className)}
      {...props}
    />
  );
}

const messageText =
  "relative min-w-0 whitespace-pre-wrap wrap-anywhere text-[length:var(--conversation-font-size)] leading-[var(--message-line-height)]";

export function MessageText({ asChild, className, ...props }: ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "div";
  return <Comp data-slot="message-text" data-message-body="" className={cn(messageText, className)} {...props} />;
}

export function Bubble({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="bubble"
      data-align="end"
      data-variant="muted"
      className={cn(
        "group/bubble relative flex w-fit max-w-[calc(100%_-_var(--message-bubble-inset))] min-w-0 flex-col self-end",
        className,
      )}
      {...props}
    />
  );
}

export function BubbleContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="bubble-content"
      data-message-body=""
      className={cn(
        messageText,
        "w-fit max-w-full self-end rounded-[var(--message-bubble-radius)] border border-border bg-muted px-3 py-2 text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function MessageNotice({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      className={cn("min-w-0 wrap-anywhere text-xs text-muted-foreground [&[role=alert]]:text-destructive", className)}
      {...props}
    />
  );
}

export function MessageSource({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("min-w-0 border-s-2 border-border ps-3", className)} {...props} />;
}

// Preserve a non-zero observed area at the end of each actual model response.
export function MessageReplyEnd() {
  return <span aria-hidden className="conversation-reply-end pointer-events-none absolute start-0 bottom-0 size-px" />;
}
