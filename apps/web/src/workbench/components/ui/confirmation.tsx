import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { ChevronRight } from "lucide-react";
import { cn } from "../../lib/utils";

// The shadcn Confirmation example composes a bordered Item with explicit actions.
// Native details retains CWB's pending-request focus and notification anchors.
export function ConfirmationDisclosure({ className, ...props }: ComponentProps<"details">) {
  return (
    <details
      data-slot="confirmation-disclosure"
      className={cn(
        "min-w-0 rounded-lg border border-border bg-card text-card-foreground open:[&>[data-slot=confirmation-summary]>svg]:rotate-90 [&>[data-slot=confirmation]]:border-0 [&>[data-slot=confirmation]]:border-t",
        className,
      )}
      {...props}
    />
  );
}

export function ConfirmationSummary({ className, children, ...props }: ComponentProps<"summary">) {
  return (
    <summary
      data-slot="confirmation-summary"
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium wrap-anywhere hover:bg-accent hover:text-accent-foreground focus-visible:outline-ring",
        className,
      )}
      {...props}
    >
      <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform" />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">{children}</span>
    </summary>
  );
}

export function Confirmation({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      data-slot="confirmation"
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm text-card-foreground wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring",
        className,
      )}
      {...props}
    />
  );
}

export function ConfirmationTitle({ className, asChild, ...props }: ComponentProps<"h3"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "h3";
  return <Comp className={cn("text-sm font-semibold", className)} {...props} />;
}

export function ConfirmationText({ className, asChild, ...props }: ComponentProps<"p"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "p";
  return (
    <Comp
      className={cn(
        "block min-w-0 text-xs text-muted-foreground wrap-anywhere [&[role=alert]]:text-destructive",
        className,
      )}
      {...props}
    />
  );
}

export function ConfirmationCode({ className, ...props }: ComponentProps<"pre">) {
  return (
    <pre
      className={cn(
        "min-w-0 rounded-md border border-border bg-muted p-3 font-mono text-xs whitespace-pre-wrap wrap-anywhere",
        className,
      )}
      {...props}
    />
  );
}

export function StatusPreview({ className, ...props }: ComponentProps<"pre">) {
  return (
    <ConfirmationCode
      className={cn("max-h-[var(--status-preview-max-height)] overflow-auto", className)}
      tabIndex={0}
      {...props}
    />
  );
}

export function ConfirmationActions({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-wrap items-center gap-2", className)} {...props} />;
}

export function ConfirmationForm({ className, ...props }: ComponentProps<"form">) {
  return <form className={cn("flex min-w-0 flex-col gap-3", className)} {...props} />;
}

export function QuestionnaireField({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex min-w-0 flex-col gap-2", className)} {...props} />;
}

export function QuestionnaireChoices({ className, ...props }: ComponentProps<"fieldset">) {
  // Radix Checkbox renders absolute-positioned form proxy inputs beside its buttons.
  // Keep those proxies inside the scrollable questionnaire rather than the document.
  return <fieldset className={cn("relative flex min-w-0 flex-col gap-2", className)} {...props} />;
}
