/** Public metadata only: process arguments, endpoint paths and secret values stay on the server. */
export interface McpResourceSummary {
  readonly id: string;
  readonly revision: number;
  readonly name: string;
  readonly kind: "mcp";
  readonly transport: "stdio" | "http";
  readonly endpointOrigin?: string;
  readonly environmentKeys: readonly string[];
  readonly headerNames: readonly string[];
}
export interface SkillResourceSummary {
  readonly id: string;
  readonly revision: number;
  readonly name: string;
  readonly kind: "skill";
  /** Read-only authoritative directory reference; the app never writes back to it. */
  readonly sourceRoot: string;
}

/** The immutable resource version selected for an execution; contains no credentials. */
export interface ResourceVersion {
  readonly id: string;
  readonly revision: number;
}
export interface AgentResourceSelection {
  readonly agentId: string;
  readonly revision: number;
  readonly resourceIds: readonly string[];
}

/** Server-to-adapter launch input only; never a public DTO. Command is already resolved. */
export type NativeMcpServer =
  | {
      readonly transport: "stdio";
      readonly command: string;
      readonly args: readonly string[];
      readonly env: Readonly<Record<string, string>>;
    }
  | { readonly transport: "http"; readonly url: string; readonly headers: Readonly<Record<string, string>> };
