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

type BubbleVariant = "muted" | "incoming" | "outgoing";

export function Bubble({
  className,
  variant = "muted",
  ...props
}: ComponentProps<"div"> & { variant?: BubbleVariant }) {
  return (
    <div
      data-slot="bubble"
      data-align={variant === "incoming" ? "start" : "end"}
      data-variant={variant}
      className={cn(
        "group/bubble relative flex w-fit min-w-0 flex-col",
        variant === "incoming"
          ? "max-w-(--message-bubble-incoming-width) self-start"
          : variant === "outgoing"
            ? "max-w-(--message-bubble-outgoing-width) self-end"
            : "max-w-[calc(100%_-_var(--message-bubble-inset))] self-end",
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
        "group-data-[variant=incoming]/bubble:self-start group-data-[variant=incoming]/bubble:rounded-[var(--message-bubble-incoming-radius)]",
        "group-data-[variant=outgoing]/bubble:bg-(--message-bubble-outgoing-surface)",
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

export function MessagePanel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "conversation-message-panel relative flex min-h-0",
        "flex-1 flex-col in-[.quick-conversation]:min-h-[var(--conversation-initial-min-height)] in-[.welcome]:min-h-[var(--conversation-initial-min-height)] max-remote-dock-narrow:in-[.remote-dock-region]:min-h-[var(--remote-pane-message-height)]",
        "in-[.remote-workspace_.quick-conversation]:min-h-[var(--remote-initial-message-height)] in-[.remote-workspace_.quick-conversation]:flex-[1_0_auto]",
        className,
      )}
      {...props}
    />
  );
}

export function MessageScroller({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "message-scroll conversation-transcript min-h-0 flex-1",
        "overflow-auto overscroll-contain [overflow-anchor:none] px-[max(var(--conversation-scroll-padding-inline),calc((100%_-_var(--conversation-reading-width))/2))]",
        "py-[var(--conversation-scroll-padding-block)] max-workbench-medium:px-[var(--conversation-scroll-medium-inline)] max-workbench-small:px-[var(--conversation-scroll-small-inline)] max-workbench-small:py-[var(--conversation-scroll-small-block)]",
        "@max-input-group-compact:px-[var(--conversation-scroll-compact-inline)] in-[.quick-conversation]:flex in-[.quick-conversation]:[align-items:safe_center] in-[.welcome]:flex",
        "in-[.welcome]:[align-items:safe_center] in-[.welcome]:py-2 in-[.remote-workspace_.quick-conversation]:flex-[1_0_auto] in-[.remote-workspace_.quick-conversation]:overflow-visible",
        "max-remote-dock-narrow:in-[.remote-dock-region]:min-h-[var(--remote-pane-message-height)]",
        className,
      )}
      {...props}
    />
  );
}

export function MessageReading({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "conversation-reading mx-auto w-full max-w-conversation-reading in-[.quick-conversation]:m-auto in-[.quick-conversation]:max-w-[var(--conversation-initial-width)]",
        className,
      )}
      {...props}
    />
  );
}
