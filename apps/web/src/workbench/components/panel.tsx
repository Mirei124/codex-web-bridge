import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../lib/utils";
import "./panel.css";

export function PanelHeader({
  className,
  children,
  actions,
  ...props
}: ComponentPropsWithoutRef<"header"> & { actions?: ReactNode }) {
  return (
    <header className={cn("panel-header", className)} {...props}>
      <div className="panel-heading">{children}</div>
      {actions && <div className="panel-actions">{actions}</div>}
    </header>
  );
}
