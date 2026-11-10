import type { DesktopBridgeWire } from "@cwb/desktop-contracts";
declare global {
  interface Window {
    workbench?: DesktopBridgeWire;
  }
}
export {};
