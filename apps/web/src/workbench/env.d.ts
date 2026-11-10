import type { DesktopBridge } from "@cwb/desktop-contracts";
declare global {
  interface Window {
    workbench?: DesktopBridge;
  }
}
export {};
