import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { cn } from "../../lib/utils";

const Input = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<"input">>(({ className, ...props }, ref) => (
  <input
    className={cn(
      "h-9 min-w-0 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50",
      className,
    )}
    ref={ref}
    {...props}
  />
));
Input.displayName = "Input";

export { Input };
