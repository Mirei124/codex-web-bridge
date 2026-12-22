import type { ComponentPropsWithoutRef } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/utils";
import "../management.css";

export function ManagementLayout({
  className,
  asChild,
  ...props
}: ComponentPropsWithoutRef<"div"> & { asChild?: boolean }) {
  const Element = asChild ? Slot : "div";
  return (
    <Element
      className={cn(
        "management-layout grid min-h-0 min-w-0 flex-1 grid-cols-[var(--management-columns)] @max-management-narrow/management:grid-cols-1 @max-management-narrow/management:grid-rows-[auto_minmax(0,1fr)]",
        className,
      )}
      {...props}
    />
  );
}

export function ManagementNavigation({
  className,
  asChild,
  ...props
}: ComponentPropsWithoutRef<"aside"> & { asChild?: boolean }) {
  const Element = asChild ? Slot : "aside";
  return (
    <Element
      className={cn(
        "management-nav min-h-0 min-w-0 overflow-auto border-e border-border bg-nav p-2 @max-management-narrow/management:max-h-[var(--management-nav-max-height)] @max-management-narrow/management:border-e-0 @max-management-narrow/management:border-b",
        className,
      )}
      {...props}
    />
  );
}

export const managementBodyClassName =
  "management-body @container mx-auto w-[min(100%,var(--management-body-width))] min-w-0 px-[var(--management-body-padding)] py-3.5";

export function ManagementBody({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div className={cn(managementBodyClassName, className)} {...props} />;
}

export function ManagementContent({ className, children, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cn("management-main min-h-0 min-w-0 overflow-auto", className)} {...props}>
      <ManagementBody>{children}</ManagementBody>
    </div>
  );
}
