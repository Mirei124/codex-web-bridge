// Adapted from the shadcn/ui New York v4 Native Select registry (MIT).
import type { ComponentProps } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/utils";

export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <span
      data-slot="native-select-wrapper"
      className="group/native-select relative block w-full min-w-0 has-[select:disabled]:opacity-50"
    >
      <select
        data-slot="native-select"
        className={cn(
          "h-9 w-full min-w-0 appearance-none truncate rounded-md border border-input bg-background px-3 py-0 pr-9 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed",
          className,
        )}
        {...props}
      />
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground opacity-50"
        aria-hidden
      />
    </span>
  );
}
