import { colorClasses } from "../components/ui/color-classes";
import { forwardRef, type ReactNode } from "react";
import { Button, type ButtonProps } from "../components/ui/button";

interface NavigationRowProps extends ButtonProps {
  icon: ReactNode;
  primary: string;
  secondary?: string;
  descriptionId?: string;
  badges?: ReactNode;
}

/** One interactive row for projects, ordinary conversations and Agent groups. */
export const NavigationRow = forwardRef<HTMLButtonElement, NavigationRowProps>(
  ({ icon, primary, secondary, descriptionId, badges, className, ...props }, ref) => (
    <Button
      type="button"
      variant="ghost"
      ref={ref}
      className={`navigation-row ${colorClasses.selected} ${className ?? ""}`}
      {...props}
    >
      {icon}
      <span className="navigation-row-copy">
        <span className="navigation-row-title" title={primary}>
          {primary}
        </span>
        {(secondary || badges) && (
          <small className="navigation-row-description" id={descriptionId}>
            {secondary && <span title={secondary}>{secondary}</span>}
            {badges}
          </small>
        )}
      </span>
    </Button>
  ),
);
NavigationRow.displayName = "NavigationRow";
