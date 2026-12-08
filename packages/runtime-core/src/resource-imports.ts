import type { McpResourceSummary } from "./resource-contracts.js";
export type NativeMcpSource = "codex" | "claude" | "json";
export type McpImportInput = { source: "codex" | "claude"; path: string } | { source: "json"; json: string };
export const maxPastedMcpLength = 128 * 1024;
export interface NativeMcpImportRecord {
  id: string;
  source: NativeMcpSource;
  state: "pending" | "confirmed";
  createdAt: string;
}
export interface NativeMcpImportPreview {
  id: string;
  source: NativeMcpSource;
  items: readonly (
    | { ordinal: number; supported: true; resource: McpResourceSummary }
    | {
        ordinal: number;
        supported: false;
        reason: "unsupported" | "invalid" | "missing-variable" | "disabled" | "name-conflict";
      }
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
      skippedNameConflicts?: number;
    };

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
const id = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const source = (value: unknown) => value === "codex" || value === "claude" || value === "json";
export function isNativeMcpImportRecords(value: unknown): value is NativeMcpImportRecord[] {
  return (
    Array.isArray(value) &&
    value.length <= 100 &&
    new Set(value.map((item) => object(item) && item.id)).size === value.length &&
    value.every(
      (item: unknown) =>
        object(item) &&
        keys(item, ["id", "source", "state", "createdAt"]) &&
        id(item.id) &&
        source(item.source) &&
        ["pending", "confirmed"].includes(item.state as string) &&
        typeof item.createdAt === "string" &&
        item.createdAt.length <= 40 &&
        Number.isFinite(Date.parse(item.createdAt)),
    )
  );
}
function summary(value: unknown): value is McpResourceSummary {
  if (
    !object(value) ||
    !keys(value, [
      "id",
      "revision",
      "kind",
      "name",
      "description",
      "transport",
      "endpointOrigin",
      "environmentKeys",
      "headerNames",
    ]) ||
    !id(value.id) ||
    value.revision !== 1 ||
    value.kind !== "mcp" ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 200 ||
    (value.description !== undefined && (typeof value.description !== "string" || value.description.length > 1024)) ||
    !["stdio", "http"].includes(value.transport as string)
  )
    return false;
  if (
    ![value.environmentKeys, value.headerNames].every(
      (v) =>
        Array.isArray(v) &&
        v.length <= 100 &&
        v.every((key: unknown) => typeof key === "string" && key.length <= 200) &&
        new Set(v).size === v.length,
    )
  )
    return false;
  if (value.transport === "stdio")
    return value.endpointOrigin === undefined && (value.headerNames as unknown[]).length === 0;
  try {
    const endpoint = new URL(value.endpointOrigin as string);
    return (
      (value.environmentKeys as unknown[]).length === 0 &&
      ["http:", "https:"].includes(endpoint.protocol) &&
      endpoint.origin === value.endpointOrigin &&
      !endpoint.username &&
      !endpoint.password
    );
  } catch {
    return false;
  }
}
export function isNativeMcpImportPreview(value: unknown): value is NativeMcpImportPreview {
  if (
    !object(value) ||
    !keys(value, ["id", "source", "items"]) ||
    !id(value.id) ||
    !source(value.source) ||
    !Array.isArray(value.items) ||
    value.items.length > 200
  )
    return false;
  const ordinals = new Set<number>(),
    ids = new Set<string>();
  return value.items.every((item: unknown) => {
    if (
      !object(item) ||
      !Number.isSafeInteger(item.ordinal) ||
      (item.ordinal as number) < 1 ||
      (item.ordinal as number) > 200 ||
      ordinals.has(item.ordinal as number)
    )
      return false;
    ordinals.add(item.ordinal as number);
    if (item.supported === false)
      return (
        keys(item, ["ordinal", "supported", "reason"]) &&
        ["unsupported", "invalid", "missing-variable", "disabled", "name-conflict"].includes(item.reason as string)
      );
    if (
      item.supported !== true ||
      !keys(item, ["ordinal", "supported", "resource"]) ||
      !summary(item.resource) ||
      ids.has(item.resource.id)
    )
      return false;
    ids.add(item.resource.id);
    return true;
  });
}
export function isNativeMcpImportReceipt(value: unknown): value is NativeMcpImportReceipt {
  if (!object(value) || !id(value.previewId)) return false;
  if (value.state === "not_found") return keys(value, ["state", "previewId"]);
  if (value.state === "pending") return source(value.source) && keys(value, ["state", "previewId", "source"]);
  if (
    value.state !== "confirmed" ||
    !source(value.source) ||
    !keys(value, ["state", "previewId", "source", "resources", "unavailableResourceIds", "skippedNameConflicts"]) ||
    (value.skippedNameConflicts !== undefined &&
      (!Number.isSafeInteger(value.skippedNameConflicts) ||
        (value.skippedNameConflicts as number) < 1 ||
        (value.skippedNameConflicts as number) > 200)) ||
    !Array.isArray(value.resources) ||
    value.resources.length > 200 ||
    !value.resources.every(summary) ||
    !Array.isArray(value.unavailableResourceIds)
  )
    return false;
  const ids = new Set(value.resources.map((item) => item.id));
  return (
    ids.size === value.resources.length &&
    new Set(value.unavailableResourceIds).size === value.unavailableResourceIds.length &&
    value.unavailableResourceIds.every((item: unknown) => id(item) && ids.has(item))
  );
}
