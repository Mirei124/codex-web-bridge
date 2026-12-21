import { forwardRef, type ComponentProps, type ReactNode } from "react";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../components/ui/item";

interface NavigationRowProps extends ComponentProps<typeof ItemButton> {
  icon: ReactNode;
  primary: string;
  secondary?: string;
  descriptionId?: string;
  badges?: ReactNode;
}

/** One interactive row for projects, ordinary conversations and Agent groups. */
export const NavigationRow = forwardRef<HTMLButtonElement, NavigationRowProps>(
  ({ icon, primary, secondary, descriptionId, badges, ...props }, ref) => (
    <ItemButton size="compact" ref={ref} {...props}>
      {icon}
      <ItemContent>
        <ItemTitle title={primary}>{primary}</ItemTitle>
        {(secondary || badges) && (
          <ItemDescription id={descriptionId}>
            {secondary && (
              <span className="min-w-0 flex-1 truncate" title={secondary}>
                {secondary}
              </span>
            )}
            {badges}
          </ItemDescription>
        )}
      </ItemContent>
    </ItemButton>
  ),
);
NavigationRow.displayName = "NavigationRow";
