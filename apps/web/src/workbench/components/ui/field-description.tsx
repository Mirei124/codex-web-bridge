import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

export function FieldDescription({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      data-slot="field-description"
      className={cn("min-w-0 break-words text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}
