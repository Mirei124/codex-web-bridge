import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./empty";

export function ConnectionNotice({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-none flex-wrap items-center justify-between gap-3 border-b border-border bg-muted px-4 py-2 text-xs text-muted-foreground wrap-anywhere",
        className,
      )}
      {...props}
    />
  );
}

export function FormError({ className, ...props }: ComponentProps<"p">) {
  return <p role="alert" className={cn("min-w-0 wrap-anywhere text-sm text-destructive", className)} {...props} />;
}

export function EmptyState({
  children,
  title,
  ...props
}: Omit<ComponentProps<"div">, "title"> & { title?: ReactNode }) {
  return (
    <Empty {...props}>
      <EmptyHeader>
        {title && <EmptyTitle asChild>{title}</EmptyTitle>}
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function ListStatus({
  loading,
  failed,
  loaded,
  ready,
  empty,
}: {
  loading?: boolean;
  failed?: boolean;
  loaded?: boolean;
  ready?: boolean;
  empty: string;
}) {
  const text = loading
    ? "正在读取…"
    : failed
      ? "读取失败，请重新读取。"
      : !loaded
        ? ready
          ? "等待首次读取…"
          : "尚未读取"
        : empty;
  return (
    <p role={failed && !loading ? undefined : "status"} className="min-w-0 wrap-anywhere text-xs text-muted-foreground">
      {text}
    </p>
  );
}

/** Compact inline status text for rows and tabs, without changing their height. */
export function InlineStatus({ children, pending = false }: { children: ReactNode; pending?: boolean }) {
  return (
    <span
      className={cn(
        "text-[length:var(--inline-status-size)] shrink-0",
        pending
          ? "rounded-[var(--inline-status-radius)] border border-border px-[var(--inline-status-padding)] text-foreground"
          : "text-primary",
      )}
    >
      {children}
    </span>
  );
}

export function StatusDot({ connected }: { connected: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-[var(--status-dot-size)] shrink-0 rounded-full",
        connected ? "bg-chart-2" : "bg-chart-1",
      )}
    />
  );
}

export function BrandMark({ children }: { children: ReactNode }) {
  return (
    <div
      aria-hidden
      className="grid size-[var(--brand-mark-size)] shrink-0 place-items-center rounded-[var(--brand-mark-radius)] bg-primary text-primary-foreground shadow-[var(--brand-mark-shadow)] mb-4"
    >
      {children}
    </div>
  );
}
