import { isAgentAvatar, maxAgentAvatarLength } from "./agent-profile.js";
import { maxAgentResources } from "./resource-contracts.js";
import type { Agent } from "./contracts.js";
import type { WorkbenchPreferences } from "./workbench-preferences.js";
// Two 1 MB UTF-8 documents may each expand sixfold when JSON escaped.
export const agentSetupBodyLimit = 12_100_000 + maxAgentAvatarLength;

export interface AgentSetupInput {
  id: string;
  agentId: string;
  engine: "codex" | "claude";
  name: string;
  avatar?: string;
  configurationId: string | null;
  setDefault: boolean;
  expectedPreferencesRevision?: number;
  initialPrompt?: string;
  initialMemory?: string;
  resourceIds?: string[];
}
export type AgentSetupIdentity = Omit<AgentSetupInput, "initialPrompt" | "initialMemory">;
export interface AgentSetupResourceWarning {
  skippedSkills: number;
  duplicateSkills: number;
  skippedMcp: number;
  limit?: "tool-count" | "skill-budget";
}

export function validAgentSetupResourceWarning(value: unknown): value is AgentSetupResourceWarning {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { skippedSkills, duplicateSkills, skippedMcp, limit } = value as Record<string, unknown>;
  return (
    [skippedSkills, duplicateSkills, skippedMcp].every(
      (count) => Number.isSafeInteger(count) && (count as number) >= 0,
    ) &&
    (limit === undefined || limit === "tool-count" || limit === "skill-budget")
  );
}

export interface AgentSetupRecord {
  intent: AgentSetupIdentity;
  agent: Agent;
  configurationId: string | null;
  preferences?: WorkbenchPreferences;
  resourceWarning?: AgentSetupResourceWarning;
}
export type AgentSetupReceipt = { state: "not_found" } | ({ state: "accepted" } & AgentSetupRecord);

export function validAgentSetupInput(value: unknown): value is AgentSetupInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const id = (raw: unknown) => typeof raw === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(raw);
  const text = (raw: unknown) =>
    raw === undefined || (typeof raw === "string" && new TextEncoder().encode(raw).length <= 1_000_000);
  return (
    Object.keys(v).every((key) =>
      [
        "id",
        "agentId",
        "engine",
        "name",
        "avatar",
        "configurationId",
        "setDefault",
        "expectedPreferencesRevision",
        "initialPrompt",
        "initialMemory",
        "resourceIds",
      ].includes(key),
    ) &&
    id(v.id) &&
    id(v.agentId) &&
    (v.engine === "codex" || v.engine === "claude") &&
    typeof v.name === "string" &&
    !!v.name.trim() &&
    v.name.trim().length <= 100 &&
    !/[\x00-\x1f\x7f]/.test(v.name) &&
    (v.configurationId === null || id(v.configurationId)) &&
    typeof v.setDefault === "boolean" &&
    (v.setDefault
      ? Number.isSafeInteger(v.expectedPreferencesRevision) && (v.expectedPreferencesRevision as number) >= 0
      : v.expectedPreferencesRevision === undefined) &&
    (v.avatar === undefined || isAgentAvatar(v.avatar)) &&
    text(v.initialPrompt) &&
    text(v.initialMemory) &&
    (v.resourceIds === undefined ||
      (Array.isArray(v.resourceIds) &&
        v.resourceIds.length <= maxAgentResources &&
        v.resourceIds.every(id) &&
        new Set(v.resourceIds).size === v.resourceIds.length))
  );
}
