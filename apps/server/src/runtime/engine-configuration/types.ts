export interface CodexConfiguration {
  readonly id: string;
  readonly revision: number;
  readonly engine: "codex";
  readonly name: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly reasoningEffort?: string;
  /** Secrets never leave this private server-side representation. */
  readonly authentication: { readonly kind: "api-key"; readonly key: string } | { readonly kind: "none" };
}
export interface ConfigurationSummary {
  readonly id: string;
  readonly revision: number;
  readonly engine: "codex";
  readonly name: string;
  readonly model: string;
  readonly endpointOrigin: string;
  readonly reasoningEffort?: string;
  readonly authentication: "api-key" | "none";
}
export interface ImportPreview {
  readonly id: string;
  readonly supported: boolean;
  readonly model?: string;
  readonly endpointOrigin?: string;
  readonly authentication: "api-key" | "none" | "missing" | "unsupported";
  readonly issues: readonly string[];
  readonly exclusions: readonly string[];
}
export class EngineConfigurationError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}
export function summarize(value: CodexConfiguration): ConfigurationSummary {
  return {
    id: value.id,
    revision: value.revision,
    engine: value.engine,
    name: value.name,
    model: value.model,
    endpointOrigin: new URL(value.baseUrl).origin,
    reasoningEffort: value.reasoningEffort,
    authentication: value.authentication.kind,
  };
}
