import { routeToHash } from "./navigation/routes";
import { NativeEntryContext, type NativeEntry } from "./features/native-sessions/entry";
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
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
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
  const [native, setNative] = useState<{ owner?: string; route: string; entry: NativeEntry }>();
  const [nativePreview, setNativePreview] = useState(false);
  const [nativeSidebar, setNativeSidebar] = useState<HTMLElement | null>(null);
  const nativeRoute = routeToHash(shell.route);
  const nativeEntry =
    native?.owner === shell.desktop.instanceId && native?.route === nativeRoute ? native.entry : undefined;
  useEffect(() => {
    if (native && !nativeEntry) setNative(undefined);
  }, [native, nativeEntry]);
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
              data-navigation-only={effective.workspaceHidden && !(nativeEntry && nativePreview)}
            >
              <NativeEntryContext.Provider
                value={{
                  entry: nativeEntry,
                  launch: (entry) => setNative({ owner: shell.desktop.instanceId, route: nativeRoute, entry }),
                  close: () => setNative(undefined),
                  sidebar: nativeSidebar ?? undefined,
                  setPreviewing: setNativePreview,
                  showPreviewOnly: effective.workspaceHidden && nativePreview,
                  attachSidebar: setNativeSidebar,
                }}
              >
                <PendingCenter shell={shell} bridge={bridge} clientKind={clientKind}>
                  <ResizableNavigation client={chromeClient} kind="rail" scope={shell.mode}>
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
                    scope={shell.mode}
                    hidden={!!nativeEntry && nativePreview && effective.workspaceHidden}
                  >
                    <WorkbenchSidebar shell={shell} />
                  </ResizableNavigation>
                  <WorkbenchContent
                    shell={shell}
                    bridge={bridge}
                    clientKind={clientKind}
                    setAppearance={setAppearance}
                  />
                </PendingCenter>
              </NativeEntryContext.Provider>
            </WorkbenchFrame>
          </PageSidebarContext.Provider>
        </WorkerSidebarRegistration.Provider>
      </BlockPageSidebar.Provider>
    </WorkbenchAppearance.Provider>
  );
}
