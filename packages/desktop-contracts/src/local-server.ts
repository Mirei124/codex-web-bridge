import type { DesktopState } from "./index.js";
export interface OwnedServerState {
  revision: number;
  desktop: DesktopState;
}
export interface OwnedServerCommand {
  requestId: string;
  expectedRevision: number;
  action: "start" | "stop";
}
export interface OwnedServerReceipt {
  requestId: string;
  action: "start" | "stop";
  expectedRevision: number;
  state: "sending" | "confirmed" | "unknown";
  result?: OwnedServerState;
  message?: string;
}
/** Electron-main only. No Server credential or native provider handle crosses this interface. */
export interface LocalServerBridge {
  localOwnedServerState(): Promise<OwnedServerState>;
  localOwnedServerCommand(input: OwnedServerCommand): Promise<OwnedServerReceipt>;
  localOwnedServerReceipt(requestId: string): Promise<OwnedServerReceipt | null>;
}
