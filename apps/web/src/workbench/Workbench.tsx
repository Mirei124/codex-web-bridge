import { useMemo } from "react";
import { browserPanelInsets, type DesktopBridge } from "@cwb/desktop-contracts";
import { PrimarySourceChooser, ConnectedPrimarySourceDialog } from "./features/primary-sources";
import { WorkbenchClientsProvider } from "./clients-context";
import { useWorkbenchShell } from "./use-workbench-shell";
import { WorkbenchRail } from "./workbench-rail";
import { WorkbenchSidebar } from "./workbench-sidebar";
import { WorkbenchContent } from "./workbench-content";

export function Workbench({
  bridge,
  clientKind = "electron",
}: {
  bridge?: DesktopBridge;
  clientKind?: "electron" | "dashboard";
}) {
  if (!bridge)
    return (
      <main className="desktop-required">
        <h1>工作台</h1>
        <p>请通过桌面应用打开此工作区。</p>
      </main>
    );
  return <ExecutionWorkbench bridge={bridge} clientKind={clientKind} />;
}
function ExecutionWorkbench({ bridge, clientKind }: { bridge: DesktopBridge; clientKind: "electron" | "dashboard" }) {
  const chooser = useMemo(() => new PrimarySourceChooser(bridge), [bridge]);
  return (
    <>
      <WorkbenchClientsProvider bridge={chooser.bridge}>
        <ConnectedWorkbench bridge={chooser.bridge} clientKind={clientKind} />
        <ConnectedPrimarySourceDialog chooser={chooser} />
      </WorkbenchClientsProvider>
    </>
  );
}
function ConnectedWorkbench({ bridge, clientKind }: { bridge: DesktopBridge; clientKind: "electron" | "dashboard" }) {
  const shell = useWorkbenchShell(bridge, clientKind);
  return (
    <div
      className={`workbench ${shell.mode === "browser" ? "browser-workbench" : ""} ${shell.sidebarCollapsed ? "navigation-collapsed" : ""}`}
      style={{ "--workspace-nav-width": `${browserPanelInsets.left}px` } as React.CSSProperties}
    >
      <WorkbenchRail shell={shell} bridge={bridge} clientKind={clientKind} />
      <WorkbenchSidebar shell={shell} />
      <WorkbenchContent shell={shell} bridge={bridge} clientKind={clientKind} />
    </div>
  );
}
