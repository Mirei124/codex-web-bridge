import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";
import { colorClasses } from "./color-classes";

export function WorkbenchFrame({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "workbench chrome-resizable flex min-h-0 overflow-clip h-[calc(100dvh/var(--workbench-scale,1))] [zoom:var(--workbench-scale,1)] not-data-[native-browser-layout]:bg-nav",
        className,
      )}
      {...props}
    />
  );
}

export function WorkbenchMain(props: ComponentProps<"main">) {
  return (
    <main
      {...props}
      className={cn(
        "workspace-body flex min-h-0 min-w-0 flex-1 flex-col overflow-clip in-[.workbench:not([data-native-browser-layout])]:rounded-[var(--workspace-frame-radius)] in-[.workbench:not([data-native-browser-layout])]:border in-[.workbench:not([data-native-browser-layout])]:border-border in-[.workbench:not([data-native-browser-layout])]:bg-background max-workbench-narrow:in-[.workbench:not([data-native-browser-layout])]:rounded-xl in-[[data-navigation-only=true]]:hidden",
        props.className,
      )}
    />
  );
}

export function WorkbenchSidebarSurface(props: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cn(
        "workspace-nav flex h-full w-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden border-e border-border",
        colorClasses.sidebar,
        props.className,
      )}
    />
  );
}

export function WorkbenchRailSurface({ expanded, className, ...props }: ComponentProps<"div"> & { expanded: boolean }) {
  return (
    <div
      {...props}
      className={cn(
        "workbench-rail flex h-full w-full min-h-0 min-w-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto overscroll-contain border-e border-border py-3 in-[[data-native-browser-layout]]:bg-rail",
        colorClasses.sidebar,
        expanded && "items-stretch",
        className,
      )}
    />
  );
}
