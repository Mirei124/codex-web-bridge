import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../../lib/utils";
import { BackButton, type BackAction } from "./back-button";
import "../panel.css";

export function PanelHeader({
  className,
  children,
  actions,
  back,
  ...props
}: ComponentPropsWithoutRef<"header"> & { actions?: ReactNode; back?: BackAction }) {
  return (
    <header
      className={cn(
        "panel-header flex flex-none items-center justify-between gap-x-3 gap-y-2 border-b border-border px-[var(--panel-padding-inline)] py-[var(--panel-padding-block)] in-[.management-nav]:px-0 in-[.management-body]:px-0",
        className,
      )}
      {...props}
    >
      <div className="panel-heading min-w-0 flex-1 wrap-anywhere [&_:is(h1,h2,h3)]:text-[length:var(--panel-title-size)] [&_:is(h1,h2,h3)]:font-semibold">
        {back && (
          <div>
            <BackButton {...back} />
          </div>
        )}
        {children}
      </div>
      {actions && <div className="panel-actions flex min-w-0 flex-wrap items-center justify-end gap-1">{actions}</div>}
    </header>
  );
}
