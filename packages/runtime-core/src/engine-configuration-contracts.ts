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
  readonly authentication: "api-key" | "none" | "chatgpt";
  readonly needsReimport?: boolean;
  readonly expiresAt?: number;
}
export interface EngineImportPreview {
  readonly id: string;
  readonly supported: boolean;
  readonly model?: string;
  readonly endpointOrigin?: string;
  readonly authentication: "api-key" | "none" | "chatgpt" | "missing" | "unsupported";
  readonly issues: readonly string[];
  readonly exclusions: readonly string[];
}

/** Credential fields are write-only inputs; summaries never contain these values. */
export type EngineAuthenticationInput = { readonly kind: "api-key"; readonly key: string } | { readonly kind: "none" };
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
}
