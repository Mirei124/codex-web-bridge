import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

/** Optional shared execution surface, behind the input and outside its submit form. */
export function ComposerActivityLayout({
  activity,
  children,
  className,
}: {
  activity?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("relative isolate grid min-w-0", className)}>
      {activity && (
        <div
          data-slot="composer-activity"
          className="relative z-0 -mb-[var(--input-group-radius)] min-w-0 rounded-t-[var(--input-group-radius)] bg-muted pb-[var(--input-group-radius)]"
        >
          {activity}
        </div>
      )}
      <div className="relative z-1 min-w-0">{children}</div>
    </div>
  );
}

export function ComposerActivityList({ children }: { children: ReactNode }) {
  return (
    <div className="max-h-(--composer-activity-max-height) min-w-0 overflow-y-auto overscroll-contain px-2.5 pb-2">
      {children}
    </div>
  );
}
