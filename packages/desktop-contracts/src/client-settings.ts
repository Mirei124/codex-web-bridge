export type DesktopCloseBehavior = "minimize" | "quit";

export interface DesktopClientSettings {
  version: string;
  electronVersion: string;
  platform: string;
  dataDirectory: string;
  closeBehavior: DesktopCloseBehavior;
  openAtLogin?: boolean;
}

export type DesktopClientSettingsChange =
  | { kind: "close-behavior"; value: DesktopCloseBehavior }
  | { kind: "open-at-login"; value: boolean }
  | { kind: "open-data-directory" | "open-project-site" };

export interface ClientSettingsBridge {
  desktopClientSettings?(): Promise<DesktopClientSettings>;
  changeDesktopClientSettings?(input: DesktopClientSettingsChange): Promise<DesktopClientSettings>;
}
