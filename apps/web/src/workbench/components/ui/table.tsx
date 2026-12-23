// Adapted from the shadcn/ui New York v4 Table registry (MIT).
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";
import { DetailTableRegion } from "./detail-split";

export function Table({ className, regionLabel, ...props }: ComponentProps<"table"> & { regionLabel: string }) {
  // The existing detail-table region supplies the single focusable horizontal scroll container.
  return (
    <DetailTableRegion data-slot="table-container" aria-label={regionLabel}>
      <table data-slot="table" className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </DetailTableRegion>
  );
}

export function TableHeader({ className, ...props }: ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={cn("[&_tr]:border-b", className)} {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-border transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      scope="col"
      className={cn("h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground", className)}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn("p-2 align-middle whitespace-nowrap", className)} {...props} />;
}
