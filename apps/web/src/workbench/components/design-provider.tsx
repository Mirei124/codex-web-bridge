import { useLayoutEffect, type ReactNode } from "react";
import ConfigProvider from "@douyinfe/semi-ui/lib/es/configProvider";
import "@douyinfe/semi-ui/lib/es/_base/base.css";
import zh_CN from "@douyinfe/semi-ui/lib/es/locale/source/zh_CN";

/** The body owns the theme so portals and the Dashboard login share the workbench theme. */
export function applyWorkbenchTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  if (dark) document.body.setAttribute("theme-mode", "dark");
  else document.body.removeAttribute("theme-mode");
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
    if (dark) target.body.setAttribute("theme-mode", "dark");
    else target.body.removeAttribute("theme-mode");
  }, [target, dark]);
  return (
    <ConfigProvider locale={zh_CN} getPopupContainer={() => target.body}>
      {children}
    </ConfigProvider>
  );
}

const popupContainer = () => document.body;

export function WorkbenchDesignProvider({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    applyWorkbenchTheme(localStorage.getItem("cwb-workbench-theme") === "dark");
  }, []);
  return (
    <ConfigProvider locale={zh_CN} getPopupContainer={popupContainer}>
      {children}
    </ConfigProvider>
  );
}
