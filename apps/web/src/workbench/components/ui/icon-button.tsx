import { forwardRef, type ReactNode } from "react";
import { Button, type ButtonProps } from "./button";
import { ActionTooltip } from "./action-tooltip";

type IconButtonProps = Omit<ButtonProps, "asChild"> & { label: string; icon: ReactNode; tooltip?: boolean };

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, icon, children, tooltip, title = label, ...props }, ref) => {
    const button = (
      <Button
        ref={ref}
        type="button"
        size="icon"
        variant="ghost"
        title={tooltip ? undefined : title}
        aria-label={label}
        {...props}
      >
        {icon}
        {children}
      </Button>
    );
    if (!tooltip) return button;
    return <ActionTooltip content={label}>{button}</ActionTooltip>;
  },
);
IconButton.displayName = "IconButton";
