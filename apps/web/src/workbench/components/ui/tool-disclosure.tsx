// Adapted from the shadcn/ui Radix Nova Trace registry (MIT), using native details.
import type { ReactNode } from "react";
import { ChevronRight, Terminal } from "lucide-react";

export function ToolDisclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details data-slot="trace-collapsible" className="group/trace min-w-0 rounded-lg border border-border p-2">
      <summary
        data-slot="trace-collapsible-trigger"
        className="flex w-full max-w-full cursor-pointer items-center gap-2 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Terminal aria-hidden className="size-4 shrink-0" />
        <span data-slot="trace-title" className="min-w-0 wrap-anywhere">
          {title}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform group-open/trace:rotate-90" />
      </summary>
      <div data-slot="trace-collapsible-content" className="mt-2 min-w-0 wrap-anywhere">
        {children}
      </div>
    </details>
  );
}
