export interface EngineConfigurationReference {
  readonly id: string;
  readonly revision: number;
}
export interface AgentEngineConfiguration {
  readonly agentId: string;
  readonly configurationId: string | null;
}

export interface EngineConfigurationSummary {
  readonly id: string;
  readonly revision: number;
  readonly engine: "codex" | "claude";
  readonly name: string;
  readonly model: string;
  readonly endpointOrigin: string;
  readonly reasoningEffort?: string;
  readonly authentication: "api-key" | "bearer" | "none" | "chatgpt";
  readonly needsReimport?: boolean;
  readonly expiresAt?: number;
  readonly boundAgents?: readonly { id: string; name?: string }[];
}
export interface EngineImportPreview {
  readonly id: string;
  readonly supported: boolean;
  readonly model?: string;
  readonly endpointOrigin?: string;
  readonly authentication: "api-key" | "bearer" | "none" | "chatgpt" | "missing" | "unsupported";
  readonly issues: readonly string[];
  readonly exclusions: readonly string[];
}

/** Credential fields are write-only inputs; summaries never contain these values. */
export type EngineAuthenticationInput =
  { readonly kind: "api-key" | "bearer"; readonly key: string } | { readonly kind: "none" };
export interface EngineConfigurationInput {
  readonly engine?: "codex" | "claude";
  readonly id: string;
  readonly name: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly reasoningEffort?: string;
  readonly authentication: EngineAuthenticationInput;
}
export interface EngineConfigurationUpdate {
  readonly engine?: "codex" | "claude";
  readonly id: string;
  readonly expectedRevision: number;
  readonly name: string;
  readonly model: string;
  readonly baseUrl?: string;
  readonly reasoningEffort?: string;
  readonly authentication?: EngineAuthenticationInput;
  readonly scope?: EngineConfigurationEditScope;
}

export type EngineConfigurationEditScope =
  | { readonly kind: "shared"; readonly agentIds: readonly string[] }
  | { readonly kind: "copy"; readonly id: string; readonly agentId: string };

export function validEngineConfigurationEditScope(value: unknown): value is EngineConfigurationEditScope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const scope = value as Record<string, unknown>;
  const agentId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id);
  if (scope.kind === "shared")
    return (
      Object.keys(scope).sort().join(",") === "agentIds,kind" &&
      Array.isArray(scope.agentIds) &&
      scope.agentIds.length <= 10000 &&
      scope.agentIds.every(agentId) &&
      new Set(scope.agentIds).size === scope.agentIds.length
    );
  return (
    scope.kind === "copy" &&
    Object.keys(scope).sort().join(",") === "agentId,id,kind" &&
    typeof scope.id === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(scope.id) &&
    agentId(scope.agentId)
  );
}

/** Historical confirmation proof; not_found does not prove a submitted request never ran. */
export type EngineImportReceipt = {
  readonly previewId: string;
  readonly engine: "codex" | "claude";
  readonly configurationId?: string;
} & (
  | { readonly state: "not_found"; readonly reference?: never; readonly configuration?: never }
  | { readonly state: "deleted"; readonly reference: EngineConfigurationReference; readonly configuration?: never }
  | {
      readonly state: "confirmed";
      readonly reference: EngineConfigurationReference;
      readonly configuration: EngineConfigurationSummary;
    }
);
