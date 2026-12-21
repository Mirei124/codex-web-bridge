// Adapted from the shadcn/ui Radix Nova Trace registry (MIT).
import type { ComponentProps } from "react";
import { ChevronRight } from "lucide-react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";
import { colorClasses } from "./color-classes";
import { ConfirmationCode } from "./confirmation";

export function TraceSurface({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      data-slot="trace"
      className={cn("@container/timeline flex min-w-0 flex-col gap-2 px-3 py-2", className)}
      {...props}
    />
  );
}

export function TraceLine({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="trace-line" className={cn("min-w-0 truncate text-xs leading-tight", className)} {...props} />;
}

export function TraceEventKind({ kind, className, ...props }: ComponentProps<"span"> & { kind: string }) {
  return (
    <TraceLine
      data-kind={kind}
      className={cn(
        kind === "tool" || kind === "reasoning"
          ? colorClasses.chartLabel
          : kind === "reply"
            ? colorClasses.mutedLabel
            : kind === "interaction"
              ? colorClasses.emphasisLabel
              : "",
        className,
      )}
      {...props}
    />
  );
}

export function TraceCaption(props: ComponentProps<"span">) {
  return <TraceLine {...props} className={cn(colorClasses.mutedLabel, props.className)} />;
}

export function TraceDescription({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      data-slot="trace-description"
      className={cn("min-w-0 text-xs text-muted-foreground wrap-anywhere", className)}
      {...props}
    />
  );
}

export function TraceHeading({
  className,
  as: Comp = "h4",
  ...props
}: ComponentProps<"h4"> & { as?: "h3" | "h4" | "h5" | "h6" }) {
  return (
    <Comp data-slot="trace-title" className={cn("min-w-0 text-sm font-semibold wrap-anywhere", className)} {...props} />
  );
}

export function TraceSection({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      data-slot="trace-section"
      className={cn("flex min-w-0 flex-col gap-2 border-t border-border py-2 text-sm wrap-anywhere", className)}
      {...props}
    />
  );
}

export function TraceBody({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="trace-body"
      className={cn("flex min-w-0 flex-col gap-2 text-sm wrap-anywhere", className)}
      {...props}
    />
  );
}

export function TraceTextBlock({ className, ...props }: ComponentProps<"pre">) {
  return (
    <ConfirmationCode
      data-slot="trace-text"
      tabIndex={0}
      className={cn("max-h-[var(--trace-text-max-height)] overflow-auto", className)}
      {...props}
    />
  );
}

export function TraceDisclosure({ className, ...props }: ComponentProps<"details">) {
  return (
    <details
      data-slot="trace-collapsible"
      className={cn("group/trace-disclosure min-w-0 rounded-lg border border-border p-2", className)}
      {...props}
    />
  );
}

export function TraceDisclosureTrigger({ className, children, ...props }: ComponentProps<"summary">) {
  return (
    <summary
      data-slot="trace-collapsible-trigger"
      className={cn(
        "flex min-w-0 cursor-pointer items-center gap-2 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
        className,
      )}
      {...props}
    >
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 transition-transform group-open/trace-disclosure:rotate-90"
      />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </summary>
  );
}

export const traceGrid =
  "grid grid-cols-[var(--trace-event-columns-compact)] @trace-clock/timeline:grid-cols-[var(--trace-event-columns)] items-center gap-2";

export function TraceListHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="trace-list-header"
      className={cn(
        traceGrid,
        "sticky top-0 z-10 border-b border-border bg-background px-3 py-2 text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function TraceClock({ className, asChild, ...props }: ComponentProps<"span"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";
  return (
    <Comp
      data-slot="trace-clock"
      className={cn("hidden truncate text-xs tabular-nums @trace-clock/timeline:block", className)}
      {...props}
    />
  );
}

export function TraceDetailPanel({ className, ...props }: ComponentProps<"aside">) {
  return (
    <aside
      data-slot="trace-detail-panel"
      className={cn(
        "absolute inset-0 z-10 flex max-h-[var(--trace-pane-max-height)] min-w-0 flex-col gap-2 overflow-auto overscroll-contain bg-background px-3 pb-2 @trace-wide/timeline:static @trace-wide/timeline:border-s @trace-wide/timeline:border-border",
        colorClasses.selectedDescendant,
        "[&_[data-trace-selected]]:rounded-md [&_[data-trace-selected]]:outline [&_[data-trace-selected]]:outline-ring [&_[data-trace-selected]]:outline-offset-0 [&_[data-trace-selected]]:p-2",
        className,
      )}
      {...props}
    />
  );
}

export function TraceStickyHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="trace-sticky-header"
      className={cn("sticky top-0 z-20 min-w-0 bg-background", className)}
      {...props}
    />
  );
}

export function TimelineOverview({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="timeline-overview"
      className={cn(
        "max-h-[var(--timeline-overview-max-height)] overflow-auto px-3 py-2 [background-image:var(--timeline-grid)] bg-clip-content",
        className,
      )}
      {...props}
    />
  );
}

export function TimelineTrack({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="timeline-track" className={cn("relative h-[var(--timeline-track-height)]", className)} {...props} />
  );
}

export function TimelineMarker({
  start,
  span,
  point,
  observed,
  series,
  className,
  ...props
}: ComponentProps<"button"> & {
  start: number;
  span: number;
  point: boolean;
  observed: boolean;
  series: "one" | "two";
}) {
  return (
    <>
      <button
        type="button"
        data-slot="timeline-marker"
        data-point={point || undefined}
        data-observed={observed || undefined}
        className={cn(
          "peer/marker absolute inset-y-0 min-w-[var(--timeline-marker-hit-width)] max-w-full rounded-sm focus-visible:outline-2 focus-visible:outline-ring",
          className,
        )}
        style={{ left: `min(${start}%, calc(100% - var(--timeline-marker-hit-width)))`, width: span + "%" }}
        {...props}
      />
      <span
        aria-hidden
        data-slot="timeline-marker-shape"
        className={cn(
          "pointer-events-none absolute top-1/2 h-[var(--timeline-marker-height)] -translate-y-1/2 rounded-sm border border-transparent peer-hover/marker:opacity-80 peer-aria-pressed/marker:outline-2 peer-aria-pressed/marker:outline-foreground",
          point ? "min-w-[var(--timeline-point-width)] rounded-full" : "min-w-[var(--timeline-marker-min-width)]",
          observed && "border-dashed border-foreground",
          series === "one" ? colorClasses.chartSeriesOne : colorClasses.chartSeriesTwo,
        )}
        style={{
          left: `min(${start}%, calc(100% - var(${point ? "--timeline-point-width" : "--timeline-marker-min-width"})))`,
          width: span + "%",
        }}
      />
    </>
  );
}
