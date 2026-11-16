import type { McpResourceSummary } from "./resource-contracts.js";
export type NativeMcpSource = "codex" | "claude";
export interface NativeMcpImportPreview {
  id: string;
  source: NativeMcpSource;
  items: readonly (
    | { ordinal: number; supported: true; resource: McpResourceSummary }
    | { ordinal: number; supported: false; reason: "unsupported" | "invalid" | "missing-variable" | "disabled" }
  )[];
}
export type NativeMcpImportReceipt =
  | { state: "not_found"; previewId: string }
  | { state: "pending"; previewId: string; source: NativeMcpSource }
  | {
      state: "confirmed";
      previewId: string;
      source: NativeMcpSource;
      resources: readonly McpResourceSummary[];
      unavailableResourceIds: readonly string[];
    };
