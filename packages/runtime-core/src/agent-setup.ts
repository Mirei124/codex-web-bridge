import type { Agent } from "./contracts.js";
import type { WorkbenchPreferences } from "./workbench-preferences.js";
export interface AgentSetupInput {
  id: string;
  agentId: string;
  engine: "codex" | "claude";
  name: string;
  configurationId: string | null;
  setDefault: boolean;
  expectedPreferencesRevision?: number;
}
export interface AgentSetupRecord {
  intent: AgentSetupInput;
  agent: Agent;
  configurationId: string | null;
  preferences?: WorkbenchPreferences;
}
export type AgentSetupReceipt = { state: "not_found" } | ({ state: "accepted" } & AgentSetupRecord);
