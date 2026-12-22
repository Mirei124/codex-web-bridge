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
