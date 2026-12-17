import { useLayoutEffect, type ReactNode } from "react";
import { PortalContainer } from "./ui/portal-container";

export function applyWorkbenchTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
}

export function PopoutDesignProvider({
  target,
  dark,
  children,
}: {
  target: Document;
  dark: boolean;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    target.documentElement.classList.toggle("dark", dark);
  }, [target, dark]);
  return <PortalContainer.Provider value={target.body}>{children}</PortalContainer.Provider>;
}

export function WorkbenchDesignProvider({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    applyWorkbenchTheme(localStorage.getItem("cwb-workbench-theme") === "dark");
  }, []);
  return children;
}
