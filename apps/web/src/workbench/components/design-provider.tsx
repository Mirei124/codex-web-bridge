import { useLayoutEffect, type ReactNode } from "react";
import { PortalContainer } from "./ui/portal-container";

export type WorkbenchTheme = "light" | "dark" | "system";
export function readWorkbenchTheme(): WorkbenchTheme {
  const stored = localStorage.getItem("cwb-workbench-theme");
  return stored === "dark" || stored === "system" ? stored : "light";
}
export function systemPrefersDark() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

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
    const theme = readWorkbenchTheme();
    applyWorkbenchTheme(theme === "dark" || (theme === "system" && systemPrefersDark()));
  }, []);
  return children;
}
