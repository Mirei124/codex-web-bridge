import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { WorkbenchClients } from "./clients";

const ClientsContext = createContext<WorkbenchClients | undefined>(undefined);

export function WorkbenchClientsProvider({ bridge, children }: { bridge: DesktopBridge; children: ReactNode }) {
  // Match the original useMemo([bridge]) lifetime, including draft retention across routes.
  const clients = useMemo(() => new WorkbenchClients(bridge), [bridge]);
  return <ClientsContext.Provider value={clients}>{children}</ClientsContext.Provider>;
}

export function useWorkbenchClients(): WorkbenchClients {
  const clients = useContext(ClientsContext);
  if (!clients) throw new Error("Workbench feature requires WorkbenchClientsProvider");
  return clients;
}
