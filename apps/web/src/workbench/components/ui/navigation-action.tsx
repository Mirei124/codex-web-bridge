import { forwardRef, type ReactNode } from "react";
import { IconButton } from "./icon-button";
import { colorClasses } from "./color-classes";
import type { ButtonProps } from "./button";
import { cn } from "../../lib/utils";

type NavigationActionProps = Omit<ButtonProps, "asChild" | "size"> & {
  label: string;
  icon: ReactNode;
  expanded?: boolean;
};

export const NavigationAction = forwardRef<HTMLButtonElement, NavigationActionProps>(
  ({ expanded, children, label, className, ...props }, ref) => (
    <IconButton
      ref={ref}
      label={label}
      tooltip={!expanded}
      size={expanded ? "default" : "icon"}
      className={cn(colorClasses.sidebarAction, "shrink-0", expanded && "w-full justify-start", className)}
      {...props}
    >
      {expanded && <span className="min-w-0 truncate">{children ?? label}</span>}
    </IconButton>
  ),
);
NavigationAction.displayName = "NavigationAction";
