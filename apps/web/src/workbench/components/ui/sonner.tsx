import type { CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

export { toast } from "sonner";

const themeStyles = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--border-radius": "var(--floating-panel-radius)",
  fontFamily: "var(--workbench-font-family)",
} as CSSProperties;

// Adapted from the shadcn/ui Sonner component (MIT).
export function Toaster({ theme = "light" }: Pick<ToasterProps, "theme">) {
  return <Sonner theme={theme} position="top-right" containerAriaLabel="通知" style={themeStyles} />;
}
