// Composes labels, controls and feedback following shadcn/ui Field.
import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";

export function Field({ className, asChild, ...props }: ComponentProps<"div"> & { asChild?: boolean }) {
  const Element = asChild ? Slot : "div";
  return (
    <Element
      data-slot="field"
      className={cn(
        "grid min-w-0 items-center gap-x-3 gap-y-1.5 border-b border-border py-1.5 @min-field-horizontal:grid-cols-[var(--field-columns)] @min-field-horizontal:[&>[data-slot=field-description]]:col-start-2",
        className,
      )}
      {...props}
    />
  );
}

export function FieldContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="field-content"
      className={cn("flex min-w-0 flex-col items-start gap-1.5 [&>*]:max-w-full", className)}
      {...props}
    />
  );
}

export function FieldError({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      data-slot="field-error"
      role="alert"
      className={cn("min-w-0 wrap-anywhere text-xs text-destructive @min-field-horizontal:col-start-2", className)}
      {...props}
    />
  );
}
