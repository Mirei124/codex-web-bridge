import { useLayoutEffect, type ReactNode } from "react";
import { applyAppearance, useWorkbenchAppearance } from "./appearance";
import { registerQuickNavigationDocument } from "../navigation/quick-navigation-shortcut";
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
  const appearance = useWorkbenchAppearance();
  useLayoutEffect(() => registerQuickNavigationDocument(target), [target]);
  useLayoutEffect(() => {
    target.documentElement.classList.add("workbench-popout");
    return () => target.documentElement.classList.remove("workbench-popout");
  }, [target]);
  useLayoutEffect(() => {
    target.documentElement.classList.toggle("dark", dark);
    applyAppearance(target, appearance);
  }, [target, dark, appearance]);
  return <PortalContainer.Provider value={target.body}>{children}</PortalContainer.Provider>;
}

export function WorkbenchDesignProvider({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const theme = readWorkbenchTheme();
    applyWorkbenchTheme(theme === "dark" || (theme === "system" && systemPrefersDark()));
  }, []);
  return children;
}
