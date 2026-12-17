import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../lib/utils";
import "./detail-split.css";

export function DetailSplit({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return <div className={cn("detail-split", className)} {...props} />;
}

export function DetailPane({ className, ...props }: ComponentPropsWithoutRef<"aside">) {
  return <aside className={cn("detail-pane", className)} {...props} />;
}
