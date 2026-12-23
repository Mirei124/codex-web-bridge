import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { applyAppearance, useWorkbenchAppearance } from "./appearance";
import { registerQuickNavigationDocument } from "../navigation/quick-navigation-shortcut";
import { PortalContainer } from "./ui/portal-container";

export type WorkbenchTheme = "light" | "dark" | "system";
export function readWorkbenchTheme(): WorkbenchTheme {
  try {
    const stored = localStorage.getItem("cwb-workbench-theme");
    return stored === "dark" || stored === "system" ? stored : "light";
  } catch {
    return "light";
  }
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

function useThemeState(enabled = true) {
  const [theme, setTheme] = useState(readWorkbenchTheme);
  const [nativeDark, setNativeDark] = useState(systemPrefersDark);
  const dark = theme === "dark" || (theme === "system" && nativeDark);
  useLayoutEffect(() => {
    if (!enabled || theme !== "system" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const refresh = () => setNativeDark(media.matches);
    refresh();
    media.addEventListener("change", refresh);
    return () => media.removeEventListener("change", refresh);
  }, [enabled, theme]);
  useLayoutEffect(() => {
    if (!enabled) return;
    applyWorkbenchTheme(dark);
    try {
      localStorage.setItem("cwb-workbench-theme", theme);
    } catch {
      // A restricted browser profile can still change its current appearance.
    }
  }, [enabled, dark, theme]);
  return { theme, setTheme, dark, setDark: (value: boolean) => setTheme(value ? "dark" : "light") };
}

const ThemeContext = createContext<ReturnType<typeof useThemeState> | undefined>(undefined);

export function useWorkbenchTheme() {
  const theme = useContext(ThemeContext);
  // Standalone Workbench consumers also retain their existing theme behavior.
  const standalone = useThemeState(!theme);
  return theme ?? standalone;
}

export function WorkbenchDesignProvider({ children }: { children: ReactNode }) {
  const theme = useThemeState();
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}
