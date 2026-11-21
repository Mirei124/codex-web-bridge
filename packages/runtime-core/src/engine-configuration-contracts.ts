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
