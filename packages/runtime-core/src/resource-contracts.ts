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

/** The immutable resource version selected for an execution; contains no credentials. */
export interface ResourceVersion {
  readonly id: string;
  readonly revision: number;
}
