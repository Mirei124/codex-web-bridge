import type {
  EngineConfigurationSummary as ConfigurationSummary,
  EngineImportPreview as ImportPreview,
} from "@cwb/runtime-core";
import type { ChatgptAuthentication } from "./chatgpt-auth.js";
export type { ConfigurationSummary, ImportPreview };
export interface CodexConfiguration {
  readonly id: string;
  readonly revision: number;
  readonly engine: "codex";
  readonly name: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly reasoningEffort?: string;
  /** Secrets never leave this private server-side representation. */
  readonly authentication:
    { readonly kind: "api-key"; readonly key: string } | { readonly kind: "none" } | ChatgptAuthentication;
}
export interface ClaudeConfiguration extends Omit<CodexConfiguration, "engine" | "reasoningEffort" | "authentication"> {
  readonly engine: "claude";
  readonly reasoningEffort?: never;
  readonly authentication: { readonly kind: "api-key" | "bearer"; readonly key: string };
}
export type EngineConfiguration = CodexConfiguration | ClaudeConfiguration;
export class EngineConfigurationError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}
export function summarize(value: EngineConfiguration): ConfigurationSummary {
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
