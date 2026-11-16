/** Execution-device defaults; never browser-local state. */
export interface WorkbenchPreferences {
  revision: number;
  defaultAgentId: string | null;
  defaultCwd: string;
  onboardingHandled: boolean;
}
export interface WorkbenchPreferencesUpdate {
  expectedRevision: number;
  defaultAgentId: string | null;
  defaultCwd: string;
  onboardingHandled: boolean;
}
export interface NativeConfigurationDefaults {
  codexConfig: string;
  codexAuth: string;
  claudeConfig: string;
}
