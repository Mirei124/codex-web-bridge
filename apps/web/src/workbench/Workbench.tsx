import { EmptyState } from "./components/ui/status";
import { ResizableNavigation, useChromeViewport } from "./layout/resizable-navigation";
import { useWorkbenchClients } from "./clients-context";
import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { type DesktopBridge } from "@cwb/desktop-contracts";
import {
  PrimarySourceChooser,
  ConnectedPrimarySourceDialog,
  PrimarySourceChooserContext,
} from "./features/primary-sources";
import { WorkbenchClientsProvider } from "./clients-context";
import { useWorkbenchShell } from "./use-workbench-shell";
import { WorkbenchRail } from "./workbench-rail";
import { WorkbenchSidebar } from "./workbench-sidebar";
import { WorkbenchContent } from "./workbench-content";
import { applyAppearance, useAppearanceSettings, WorkbenchAppearance } from "./components/appearance";
import { SourceInvokerContext } from "./components/ui/source-picker";
import { PendingCenter } from "./features/pending/center";

export function Workbench({
  bridge,
  clientKind = "electron",
}: {
  bridge?: DesktopBridge;
  clientKind?: "electron" | "dashboard";
}) {
  if (!bridge)
    return (
      <main className="flex min-h-dvh flex-col">
        <EmptyState title={<h1>工作台</h1>}>请通过桌面应用打开此工作区。</EmptyState>
      </main>
    );
  return <ExecutionWorkbench bridge={bridge} clientKind={clientKind} />;
}
function ExecutionWorkbench({ bridge, clientKind }: { bridge: DesktopBridge; clientKind: "electron" | "dashboard" }) {
  const chooser = useMemo(() => new PrimarySourceChooser(bridge), [bridge]);
  return (
    <>
      <WorkbenchClientsProvider bridge={chooser.bridge}>
        <PrimarySourceChooserContext.Provider value={chooser}>
          <SourceInvokerContext.Provider value={chooser.getInvoker}>
            <ConnectedWorkbench
              bridge={chooser.bridge}
              clientKind={clientKind}
              rememberInvoker={chooser.rememberInvoker}
            />
            <ConnectedPrimarySourceDialog chooser={chooser} />
          </SourceInvokerContext.Provider>
        </PrimarySourceChooserContext.Provider>
      </WorkbenchClientsProvider>
    </>
  );
}
function ConnectedWorkbench({
  bridge,
  clientKind,
  rememberInvoker,
}: {
  bridge: DesktopBridge;
  clientKind: "electron" | "dashboard";
  rememberInvoker(target: EventTarget | null): void;
}) {
  const shell = useWorkbenchShell(bridge, clientKind);
  const { appearance, setAppearance } = useAppearanceSettings();
  useLayoutEffect(() => {
    applyAppearance(document, appearance);
  }, [appearance]);
  const { chromeClient } = useWorkbenchClients();
  const layout = useSyncExternalStore(chromeClient.subscribe, chromeClient.getSnapshot);
  useChromeViewport(chromeClient);
  const effective = layout.display.effective;
  const railExpanded = effective.railWidth >= 160;
  return (
    <WorkbenchAppearance.Provider value={appearance}>
      <div
        className={`workbench chrome-resizable ${shell.mode === "browser" ? "browser-workbench" : ""} ${shell.sidebarCollapsed ? "navigation-collapsed" : ""}`}
        onFocusCapture={(event) => rememberInvoker(event.target)}
        onPointerDownCapture={(event) => rememberInvoker(event.target)}
        data-native-browser-layout={
          (shell.mode === "browser" && shell.desktop.browserControl === "native") || undefined
        }
        data-rail-expanded={railExpanded}
        data-navigation-only={effective.workspaceHidden}
        style={
          {
            "--workbench-rail-width": `${(effective.railWidth * 100) / appearance.scale}px`,
            "--workbench-sidebar-width": `${(effective.sidebarWidth * 100) / appearance.scale}px`,
            "--workspace-nav-width": `${(effective.left * 100) / appearance.scale}px`,
          } as React.CSSProperties
        }
      >
        <PendingCenter shell={shell} bridge={bridge} clientKind={clientKind}>
          <ResizableNavigation client={chromeClient} kind="rail" browserMode={shell.mode === "browser"}>
            <WorkbenchRail shell={shell} bridge={bridge} clientKind={clientKind} expanded={railExpanded} />
          </ResizableNavigation>
          <ResizableNavigation client={chromeClient} kind="sidebar" browserMode={shell.mode === "browser"}>
            <WorkbenchSidebar shell={shell} />
          </ResizableNavigation>
          <WorkbenchContent shell={shell} bridge={bridge} clientKind={clientKind} setAppearance={setAppearance} />
        </PendingCenter>
      </div>
    </WorkbenchAppearance.Provider>
  );
}
