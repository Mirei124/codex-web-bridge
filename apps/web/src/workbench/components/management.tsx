import type { ComponentPropsWithoutRef } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../lib/utils";
import "./management.css";

export function ManagementLayout({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div className={cn("management-layout", className)} {...props} />;
}

export function ManagementNavigation({
  className,
  asChild,
  ...props
}: ComponentPropsWithoutRef<"aside"> & { asChild?: boolean }) {
  const Element = asChild ? Slot : "aside";
  return <Element className={cn("management-nav", className)} {...props} />;
}

export function ManagementContent({ className, children, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cn("management-main", className)} {...props}>
      <div className="management-body">{children}</div>
    </div>
  );
}
