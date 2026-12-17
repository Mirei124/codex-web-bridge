import { createContext, useContext } from "react";

export const PortalContainer = createContext<HTMLElement | (() => HTMLElement | undefined) | undefined>(undefined);

export function usePortalContainer() {
  const value = useContext(PortalContainer);
  return typeof value === "function" ? value() : value;
}
