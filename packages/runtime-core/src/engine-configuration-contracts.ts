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
  readonly engine: "codex";
  readonly name: string;
  readonly model: string;
  readonly endpointOrigin: string;
  readonly reasoningEffort?: string;
  readonly authentication: "api-key" | "none";
}
export interface EngineImportPreview {
  readonly id: string;
  readonly supported: boolean;
  readonly model?: string;
  readonly endpointOrigin?: string;
  readonly authentication: "api-key" | "none" | "missing" | "unsupported";
  readonly issues: readonly string[];
  readonly exclusions: readonly string[];
}
