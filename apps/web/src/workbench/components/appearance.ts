import { createContext, useContext, useEffect, useState } from "react";

export const workbenchScales = [90, 100, 110, 125] as const;
export const conversationFontSizes = [13, 15, 17, 19] as const;
type Appearance = { scale: (typeof workbenchScales)[number]; font: (typeof conversationFontSizes)[number] };
const defaults: Appearance = { scale: 100, font: 15 };
const key = "cwb-workbench-appearance";
export const WorkbenchAppearance = createContext(defaults);

export function readAppearance(): Appearance {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Appearance> | null;
    return {
      scale: stored?.scale && workbenchScales.includes(stored.scale) ? stored.scale : defaults.scale,
      font: stored?.font && conversationFontSizes.includes(stored.font) ? stored.font : defaults.font,
    };
  } catch {
    return defaults;
  }
}

export function useAppearanceSettings() {
  const [appearance, setAppearance] = useState(readAppearance);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(appearance));
    } catch {
      // The selection still applies for this session.
    }
  }, [appearance]);
  return { appearance, setAppearance };
}

export function useWorkbenchAppearance() {
  return useContext(WorkbenchAppearance);
}

export function applyAppearance(document: Document, { scale, font }: Appearance) {
  document.documentElement.style.setProperty("--workbench-scale", String(scale / 100));
  document.documentElement.style.setProperty("--conversation-font-size", `${font}px`);
}
