import { createContext, useContext } from "react";

export type PageSidebar =
  "groups" | "knowledge" | "resources" | "preferences" | "agent-settings" | "engine-configurations";

export const PageSidebarContext = createContext<Partial<Record<PageSidebar, boolean>>>({});

export function usePageSidebarHidden(key: PageSidebar | undefined) {
  const collapsed = useContext(PageSidebarContext);
  return !!(key && collapsed[key]);
}

export const WorkerSidebarRegistration = createContext<
  ((owner: string, key: PageSidebar | undefined) => () => void) | undefined
>(undefined);

export const BlockPageSidebar = createContext<((key: PageSidebar) => () => void) | undefined>(undefined);
