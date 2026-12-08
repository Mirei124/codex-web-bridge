import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
import { engineConfigurationId, engineConfigurationInput, engineImportReceiptInput } from "./bridge-policy.js";
const bad = (): never => {
  throw Object.assign(Error("远端引擎配置请求无效。"), { statusCode: 400 });
};
const object = (v: unknown, fields: string[]) =>
  v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every((k) => fields.includes(k))
    ? (v as Record<string, unknown>)
    : bad();
const engine = (v: unknown): "codex" | "claude" => (v === "codex" || v === "claude" ? v : bad());
const kinds = ["codex-config", "claude-config", "codex-auth", "codex-mcp", "claude-mcp"];
type Names =
  | "previewRemoteMcpImport"
  | "confirmRemoteMcpImport"
  | "remoteMcpImportRecords"
  | "remoteMcpImportReceipt"
  | "remoteEngineSources"
  | "selectRemoteEngineSource"
  | "previewRemoteEngineImport"
  | "previewRemoteEngineAuthImport"
  | "remoteEngineImportReceipt"
  | "updateRemoteEngineConfiguration"
  | "removeRemoteEngineConfiguration"
  | "confirmRemoteEngineImport"
  | "confirmRemoteEngineAuthImport";
const fields: Record<Names, string[]> = {
  previewRemoteMcpImport: ["source", "selectionId", "json"],
  confirmRemoteMcpImport: ["source", "previewId"],
  remoteMcpImportRecords: [],
  remoteMcpImportReceipt: ["previewId"],
  remoteEngineSources: ["kind", "path", "cursor"],
  selectRemoteEngineSource: ["kind", "path"],
  previewRemoteEngineImport: ["engine", "configSelectionId", "authSelectionId"],
  previewRemoteEngineAuthImport: ["configurationId", "expectedRevision", "authSelectionId"],
  remoteEngineImportReceipt: ["engine", "previewId", "configurationId"],
  updateRemoteEngineConfiguration: ["configurationId", "engine", "patch"],
  removeRemoteEngineConfiguration: ["configurationId", "engine"],
  confirmRemoteEngineImport: ["engine", "previewId"],
  confirmRemoteEngineAuthImport: ["configurationId", "previewId"],
};
export function remoteEngineInput<K extends Names>(value: unknown, kind: K): Parameters<RemoteDesktopBridge[K]>[0] {
  const write = /^(update|remove|confirm)/.test(kind),
    v = object(value, ["hostId", "instanceId", ...(write ? ["requestId"] : []), ...fields[kind]]),
    result: Record<string, unknown> = {
      hostId: engineConfigurationId(v.hostId),
      instanceId: engineConfigurationId(v.instanceId),
    };
  if (write) result.requestId = engineConfigurationId(v.requestId);
  if (kind === "previewRemoteMcpImport" || kind === "confirmRemoteMcpImport")
    result.source = v.source === "json" ? "json" : engine(v.source);
  if (kind === "previewRemoteMcpImport") {
    if (result.source === "json") {
      if (v.selectionId !== undefined || typeof v.json !== "string" || v.json.length > 131072) return bad();
      result.json = v.json;
    } else {
      if (v.json !== undefined) return bad();
      result.selectionId = engineConfigurationId(v.selectionId);
    }
  }
  if (kind === "confirmRemoteMcpImport" || kind === "remoteMcpImportReceipt")
    result.previewId = engineConfigurationId(v.previewId);
  if (fields[kind].includes("configurationId") && kind !== "remoteEngineImportReceipt")
    result.configurationId = engineConfigurationId(v.configurationId);
  if (kind === "remoteEngineSources" || kind === "selectRemoteEngineSource") {
    if (!kinds.includes(v.kind as string)) bad();
    result.kind = v.kind;
    if (kind === "selectRemoteEngineSource" || v.path !== undefined) {
      if (typeof v.path !== "string" || !v.path.startsWith("/") || v.path.length > 4096 || /[\0\r\n]/.test(v.path))
        bad();
      result.path = v.path;
    }
    if (v.cursor !== undefined) {
      if (typeof v.cursor !== "string" || v.cursor.length > 8192) bad();
      result.cursor = v.cursor;
    }
  }
  if (kind === "previewRemoteEngineImport") {
    result.engine = engine(v.engine);
    result.configSelectionId = engineConfigurationId(v.configSelectionId);
    if (v.authSelectionId !== undefined) {
      if (result.engine !== "codex") bad();
      result.authSelectionId = engineConfigurationId(v.authSelectionId);
    }
  }
  if (kind === "previewRemoteEngineAuthImport") {
    if (!Number.isSafeInteger(v.expectedRevision) || (v.expectedRevision as number) < 1) bad();
    result.expectedRevision = v.expectedRevision;
    result.authSelectionId = engineConfigurationId(v.authSelectionId);
  }
  if (kind === "remoteEngineImportReceipt") {
    const { hostId, instanceId, ...input } = v;
    Object.assign(result, engineImportReceiptInput(input));
  }
  if (kind === "updateRemoteEngineConfiguration") {
    const patch = object(v.patch, [
      "expectedRevision",
      "name",
      "model",
      "baseUrl",
      "reasoningEffort",
      "authentication",
      "scope",
    ]);
    const checked = engineConfigurationInput({ ...patch, id: result.configurationId, engine: engine(v.engine) }, true);
    const { id, engine: configuredEngine, ...body } = checked;
    result.engine = configuredEngine;
    result.patch = body;
  }
  if (kind === "removeRemoteEngineConfiguration" || kind === "confirmRemoteEngineImport")
    result.engine = engine(v.engine);
  if (kind === "confirmRemoteEngineImport" || kind === "confirmRemoteEngineAuthImport")
    result.previewId = engineConfigurationId(v.previewId);
  return result as unknown as Parameters<RemoteDesktopBridge[K]>[0];
}
