import { forwardRef, type ReactNode } from "react";
import { Button, type ButtonProps } from "./button";

type IconButtonProps = Omit<ButtonProps, "asChild"> & { label: string; icon: ReactNode };

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(({ label, icon, children, ...props }, ref) => (
  <Button ref={ref} type="button" size="icon" variant="ghost" title={label} aria-label={label} {...props}>
    {icon}
    {children}
  </Button>
));
IconButton.displayName = "IconButton";
