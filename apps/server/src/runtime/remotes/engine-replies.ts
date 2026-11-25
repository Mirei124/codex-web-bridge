import type { EngineConfigurationSummary, EngineImportPreview, EngineImportReceipt } from "@cwb/runtime-core";
import { record, uuid, RemoteError } from "./types.js";
const bad = (): never => {
  throw new RemoteError("远端引擎公开回执无效。", 502);
};
const object = (v: unknown) => (record(v) ? v : bad());
const string = (v: unknown, max = 800): string => (typeof v === "string" && v.length <= max ? v : bad());
const id = (v: unknown): string => (uuid(v) ? v : bad());
const revision = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : bad());
function origin(v: unknown): string {
  const text = string(v, 8192);
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== text) bad();
  } catch {
    bad();
  }
  return text;
}
export function engineSummaryReply(value: unknown): EngineConfigurationSummary {
  const v = object(value);
  if (
    !["codex", "claude"].includes(v.engine as string) ||
    !(v.engine === "claude" ? ["api-key", "bearer"] : ["api-key", "none", "chatgpt"]).includes(
      v.authentication as string,
    ) ||
    (v.engine === "claude" && v.reasoningEffort !== undefined) ||
    (v.reasoningEffort !== undefined &&
      !["none", "minimal", "low", "medium", "high", "xhigh"].includes(v.reasoningEffort as string)) ||
    (v.needsReimport !== undefined && typeof v.needsReimport !== "boolean") ||
    (v.expiresAt !== undefined && (!Number.isSafeInteger(v.expiresAt) || (v.expiresAt as number) <= 0))
  )
    bad();
  let boundAgents: EngineConfigurationSummary["boundAgents"];
  if (v.boundAgents !== undefined) {
    if (!Array.isArray(v.boundAgents) || v.boundAgents.length > 10000) return bad();
    boundAgents = v.boundAgents.map((entry) => {
      const agent = object(entry);
      const id = string(agent.id, 100);
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return bad();
      return { id, ...(agent.name === undefined ? {} : { name: string(agent.name, 100) }) };
    });
    if (new Set(boundAgents.map((agent) => agent.id)).size !== boundAgents.length) return bad();
  }
  return {
    id: id(v.id),
    revision: revision(v.revision),
    engine: v.engine as "codex" | "claude",
    name: string(v.name),
    model: string(v.model),
    endpointOrigin: origin(v.endpointOrigin),
    authentication: v.authentication as EngineConfigurationSummary["authentication"],
    ...(v.reasoningEffort === undefined ? {} : { reasoningEffort: v.reasoningEffort as string }),
    ...(v.needsReimport === undefined ? {} : { needsReimport: v.needsReimport as boolean }),
    ...(v.expiresAt === undefined ? {} : { expiresAt: v.expiresAt as number }),
    ...(boundAgents === undefined ? {} : { boundAgents }),
  };
}
export function engineSummariesReply(value: unknown) {
  if (!Array.isArray(value) || value.length > 10000) bad();
  return (value as unknown[]).map(engineSummaryReply);
}
export function enginePreviewReply(value: unknown): EngineImportPreview {
  const v = object(value);
  if (
    typeof v.supported !== "boolean" ||
    !["api-key", "bearer", "none", "chatgpt", "missing", "unsupported"].includes(v.authentication as string)
  )
    bad();
  const messages = (x: unknown): string[] => {
    if (!Array.isArray(x) || x.length > 100) bad();
    return (x as unknown[]).map((v) => string(v, 16384));
  };
  return {
    id: id(v.id),
    supported: v.supported as boolean,
    authentication: v.authentication as EngineImportPreview["authentication"],
    ...(v.model === undefined ? {} : { model: string(v.model) }),
    ...(v.endpointOrigin === undefined ? {} : { endpointOrigin: origin(v.endpointOrigin) }),
    issues: messages(v.issues),
    exclusions: messages(v.exclusions),
  };
}
export function engineReceiptReply(
  value: unknown,
  engine: "codex" | "claude",
  previewId: string,
  configurationId?: string,
): EngineImportReceipt {
  const v = object(value),
    base = { engine, previewId, ...(configurationId === undefined ? {} : { configurationId }) };
  if (v.engine !== engine || v.previewId !== previewId || v.configurationId !== configurationId) bad();
  if (v.state === "not_found") {
    if (v.reference !== undefined || v.configuration !== undefined) bad();
    return { ...base, state: "not_found" };
  }
  if (!["confirmed", "deleted"].includes(v.state as string)) bad();
  const r = object(v.reference),
    reference = { id: id(r.id), revision: revision(r.revision) };
  if (configurationId !== undefined && reference.id !== configurationId) bad();
  if (v.state === "deleted") {
    if (v.configuration !== undefined) bad();
    return { ...base, state: "deleted", reference };
  }
  const configuration = engineSummaryReply(v.configuration);
  if (
    configuration.id !== reference.id ||
    configuration.revision !== reference.revision ||
    configuration.engine !== engine
  )
    bad();
  return { ...base, state: "confirmed", reference, configuration };
}
export function engineSourceListingReply(
  value: unknown,
  kind: import("../engine-configuration/sources.js").EngineSourceKind,
) {
  const v = object(value);
  if (v.kind !== kind || !Array.isArray(v.entries) || v.entries.length > 200) bad();
  return {
    kind,
    path: string(v.path, 4096),
    parent: v.parent === null ? null : string(v.parent, 4096),
    entries: (v.entries as unknown[]).map((x) => {
      const entry = object(x);
      if (!["directory", "file"].includes(entry.kind as string)) bad();
      return {
        name: string(entry.name, 4096),
        path: string(entry.path, 4096),
        kind: entry.kind as "directory" | "file",
      };
    }),
    ...(v.cursor === undefined ? {} : { cursor: string(v.cursor, 8192) }),
  };
}
