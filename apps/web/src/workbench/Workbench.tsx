import { Toaster } from "./components/ui/sonner";
import {
  BlockPageSidebar,
  PageSidebarContext,
  WorkerSidebarRegistration,
  type PageSidebar,
} from "./components/ui/page-sidebar";
import { WorkbenchFrame } from "./components/ui/workbench-frame";
import { EmptyState } from "./components/ui/status";
import { ResizableNavigation, useChromeViewport } from "./layout/resizable-navigation";
import { useWorkbenchClients } from "./clients-context";
import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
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
  const [collapsed, setCollapsed] = useState<Partial<Record<string, boolean>>>({});
  const [workerSidebar, setWorkerSidebar] = useState<{ owner: string; key?: PageSidebar }>();
  const registerWorkerSidebar = useCallback((owner: string, key?: PageSidebar) => {
    setWorkerSidebar({ owner, key });
    return () => setWorkerSidebar((value) => (value?.owner === owner ? undefined : value));
  }, []);
  const localSidebar = shell.mode === "agent-configuration" ? "agent-settings" : shell.mode;
  const pageSidebar =
    shell.mode === "devices"
      ? workerSidebar?.key
      : (["groups", "knowledge", "resources", "preferences", "agent-settings", "engine-configurations"] as const).find(
          (item) => item === localSidebar,
        );
  const pageKey = pageSidebar && (shell.mode === "devices" ? "worker:" + pageSidebar : pageSidebar);
  const [blockedSidebar, setBlockedSidebar] = useState<PageSidebar>();
  const blockSidebar = useCallback((key: PageSidebar) => {
    setBlockedSidebar(key);
    return () => setBlockedSidebar((value) => (value === key ? undefined : value));
  }, []);
  const navigation = shell.workspaceMode
    ? {
        collapsed: shell.sidebarCollapsed,
        toggle: () => shell.setSidebarCollapsed(!shell.sidebarCollapsed),
        controls: "workbench-navigation",
      }
    : pageKey && blockedSidebar !== pageSidebar
      ? {
          collapsed: !!collapsed[pageKey],
          toggle: () => setCollapsed((value) => ({ ...value, [pageKey]: !value[pageKey] })),
        }
      : undefined;
  return (
    <WorkbenchAppearance.Provider value={appearance}>
      <Toaster theme={shell.dark ? "dark" : "light"} />
      <BlockPageSidebar.Provider value={blockSidebar}>
        <WorkerSidebarRegistration.Provider value={registerWorkerSidebar}>
          <PageSidebarContext.Provider
            value={
              shell.mode === "devices" && pageSidebar && pageKey
                ? { ...collapsed, [pageSidebar]: !!collapsed[pageKey] }
                : collapsed
            }
          >
            <WorkbenchFrame
              onFocusCapture={(event) => rememberInvoker(event.target)}
              onPointerDownCapture={(event) => rememberInvoker(event.target)}
              data-native-browser-layout={
                (shell.mode === "browser" && shell.desktop.browserControl === "native") || undefined
              }
              data-rail-expanded={railExpanded}
              data-navigation-only={effective.workspaceHidden}
            >
              <PendingCenter shell={shell} bridge={bridge} clientKind={clientKind}>
                <ResizableNavigation
                  client={chromeClient}
                  kind="rail"
                  browserMode={shell.mode === "browser" && shell.desktop.browserControl === "native"}
                >
                  <WorkbenchRail
                    shell={shell}
                    bridge={bridge}
                    clientKind={clientKind}
                    expanded={railExpanded}
                    navigation={navigation}
                  />
                </ResizableNavigation>
                <ResizableNavigation
                  client={chromeClient}
                  kind="sidebar"
                  browserMode={shell.mode === "browser" && shell.desktop.browserControl === "native"}
                >
                  <WorkbenchSidebar shell={shell} />
                </ResizableNavigation>
                <WorkbenchContent shell={shell} bridge={bridge} clientKind={clientKind} setAppearance={setAppearance} />
              </PendingCenter>
            </WorkbenchFrame>
          </PageSidebarContext.Provider>
        </WorkerSidebarRegistration.Provider>
      </BlockPageSidebar.Provider>
    </WorkbenchAppearance.Provider>
  );
}
