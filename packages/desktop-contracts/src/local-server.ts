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
export type SelectPrimaryServerAction = "owned" | "attach" | "attach-local" | "retry";
export interface LocalServerBridge {
  selectPrimaryServer(action: SelectPrimaryServerAction): Promise<void>;
  localOwnedServerState(): Promise<OwnedServerState>;
  localOwnedServerCommand(input: OwnedServerCommand): Promise<OwnedServerReceipt>;
  localOwnedServerReceipt(requestId: string): Promise<OwnedServerReceipt | null>;
  localServerDetect(after?: string): Promise<LocalServerDetection>;
  localServerChoosePackage(): Promise<LocalPackageSelection | undefined>;
  localServerInstallPreview(selectionId: string): Promise<LocalInstallPreview>;
  localServerInstall(input: { previewId: string; requestId: string }): Promise<LocalServerOperation>;
  localServerStatus(installId: string): Promise<LocalServiceStatus>;
  localServerCommand(input: {
    requestId: string;
    installId: string;
    action: "start" | "stop";
    expectedInstanceId?: string;
  }): Promise<LocalServerOperation>;
  localServerReceipt(requestId: string): Promise<LocalServerOperation | null>;
  localServerOperations(input: {
    kind: "install" | "service";
    after?: string;
  }): Promise<{ operations: LocalServerOperation[]; next?: string }>;
  localServerInspect(
    installId: string,
  ): Promise<{ installId: string; directory: string; source: import("@cwb/runtime-core").ServerPackageSummary }>;
}

export interface LocalServiceStatus {
  phase: "ready" | "stopping" | "stop_failed" | "stopped";
  role?: "primary";
  instanceId?: string;
  pid?: number;
  address?: string;
  publicOrigin?: string;
  healthy?: boolean;
  cron: "running" | "suspended";
}
export interface LocalServerOperation {
  requestId: string;
  action: "install" | "start" | "stop";
  installId: string;
  state: "sending" | "confirmed" | "unknown";
  createdAt: string;
  updatedAt?: string;
  directory?: string;
  source?: import("@cwb/runtime-core").ServerPackageSummary;
  expectedInstanceId?: string;
  status?: LocalServiceStatus;
  reason?: "source-changed" | "copy-unconfirmed" | "command-unconfirmed" | "interrupted";
}
export interface LocalPackageSelection {
  selectionId: string;
  path: string;
  source: import("@cwb/runtime-core").ServerPackageSummary;
}
export interface LocalInstallPreview {
  previewId: string;
  requestId: string;
  directory: string;
  source: import("@cwb/runtime-core").ServerPackageSummary;
  expiresAt: string;
}
export interface LocalServerDetection {
  platform: string;
  architecture: string;
  supported: boolean;
  programs: { node?: string; codex?: string; claude?: string; server?: string };
  installations: LocalServerOperation[];
  next?: string;
}
