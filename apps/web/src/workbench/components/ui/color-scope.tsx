import { createContext, useContext } from "react";
import { cn } from "../../lib/utils";

/** The trial follows React ownership, including content rendered into the owning window's body. */
export const ColorScope = createContext(false);

function colorScopeAttributes(active: boolean) {
  return { "data-claude-plus": active ? "" : undefined };
}

export function colorScopeProps(active: boolean, className: string) {
  return {
    ...colorScopeAttributes(active),
    className: cn(className, active && "bg-background text-foreground accent-primary"),
  };
}

export function useColorScopeAttributes() {
  return colorScopeAttributes(useContext(ColorScope));
}

export function usePopoverScopeProps(className: string) {
  return {
    ...useColorScopeAttributes(),
    className: cn(className, "bg-popover text-popover-foreground accent-primary"),
  };
}

export function useMenuHighlightScopeProps() {
  return {
    className: useContext(ColorScope)
      ? "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
      : undefined,
  };
}
