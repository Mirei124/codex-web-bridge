import { createContext, useContext } from "react";

export const PortalContainer = createContext<HTMLElement | undefined>(undefined);

export function usePortalContainer() {
  return useContext(PortalContainer);
}
