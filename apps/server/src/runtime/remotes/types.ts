import { canonicalServerOrigin, isKnowledgeDocumentId } from "@cwb/runtime-core";
import type { RemoteHostInput, RemoteHost, RemoteRuntime, RemoteOperation } from "@cwb/runtime-core";
export type { RemoteHostInput, RemoteHost, RemoteRuntime, RemoteState, RemoteOperation } from "@cwb/runtime-core";
import { isAbsolute } from "node:path";
export class RemoteError extends Error {
  constructor(
    message: string,
    readonly statusCode = 409,
  ) {
    super(message);
  }
}
export const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
export const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const fingerprint = (value: unknown): value is string =>
  typeof value === "string" && /^SHA256:[A-Za-z0-9+/]{43}$/.test(value);
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max && !/[\r\n\0]/.test(value);
const path = (value: unknown): value is string => text(value, 4096) && isAbsolute(value);

const fields = [
  "id",
  "name",
  "hostname",
  "port",
  "username",
  "authentication",
  "identityFile",
  "node",
  "serverEntry",
  "launch",
  "dataDir",
  "tokenFile",
  "codex",
  "claude",
  "remotePort",
  "apiOrigin",
];
export function validHostInput(value: unknown): value is RemoteHostInput {
  if (
    !record(value) ||
    Object.keys(value).some((key) => !fields.includes(key)) ||
    !uuid(value.id) ||
    !text(value.name, 200) ||
    !value.name.trim() ||
    !text(value.hostname, 253) ||
    !/^[A-Za-z0-9:][A-Za-z0-9.:-]*$/.test(value.hostname) ||
    !Number.isInteger(value.port) ||
    (value.port as number) < 1 ||
    (value.port as number) > 65535 ||
    !text(value.username, 128) ||
    !value.username.trim() ||
    !["ssh-agent", "identity-file", "password"].includes(value.authentication as string)
  )
    return false;
  if (value.authentication === "identity-file" ? !path(value.identityFile) : value.identityFile !== undefined)
    return false;
  if ("launch" in value) {
    const launch = value.launch;
    if (
      "node" in value ||
      "serverEntry" in value ||
      !record(launch) ||
      Object.keys(launch).sort().join(",") !== "executable,kind" ||
      launch.kind !== "single-executable" ||
      !path(launch.executable)
    )
      return false;
  } else if (![value.node, value.serverEntry].every(path)) return false;
  if (
    ![value.dataDir, value.tokenFile].every(path) ||
    [value.codex, value.claude].some((value) => value !== undefined && !path(value))
  )
    return false;
  try {
    canonicalServerOrigin(value.apiOrigin as string);
  } catch {
    return false;
  }
  return (
    Number.isInteger(value.remotePort) && (value.remotePort as number) >= 1 && (value.remotePort as number) <= 65535
  );
}
export function validHost(value: unknown): value is RemoteHost {
  if (!record(value) || value.revision !== 1) return false;
  if (value.kind === "direct")
    return (
      Object.keys(value).every((key) =>
        ["apiOrigin", "id", "instanceId", "kind", "name", "revision", "ssh"].includes(key),
      ) &&
      (value.ssh === undefined ||
        (record(value.ssh) && value.ssh.kind === undefined && value.ssh.id === value.id && validHost(value.ssh))) &&
      uuid(value.id) &&
      uuid(value.instanceId) &&
      text(value.name, 200) &&
      !!value.name.trim() &&
      directOrigin(value.apiOrigin)
    );
  if (!fingerprint(value.hostKeySha256)) return false;
  const { revision: _revision, hostKeySha256: _fingerprint, businessOrigin, ...input } = value;
  return (businessOrigin === undefined || directOrigin(businessOrigin)) && validHostInput(input);
}

export function directOrigin(value: unknown): value is string {
  if (!text(value, 4096)) return false;
  try {
    canonicalServerOrigin(value);
    return true;
  } catch {
    return false;
  }
}

export interface OperationInput {
  operationId: string;
  expectedRevision: number;
  instanceId?: string;
  password?: string;
}
export function validOperation(value: unknown): value is RemoteOperation {
  return (
    record(value) &&
    Object.keys(value).every((key) =>
      [
        "operationId",
        "hostId",
        "hostRevision",
        "type",
        "instanceId",
        "state",
        "createdAt",
        "updatedAt",
        "error",
        "runtime",
      ].includes(key),
    ) &&
    uuid(value.operationId) &&
    uuid(value.hostId) &&
    value.hostRevision === 1 &&
    ["start", "stop"].includes(value.type as string) &&
    (value.type === "stop" ? uuid(value.instanceId) : value.instanceId === undefined) &&
    ["sending", "accepted", "rejected", "unknown"].includes(value.state as string) &&
    text(value.createdAt, 40) &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    text(value.updatedAt, 40) &&
    Number.isFinite(Date.parse(value.updatedAt)) &&
    (value.error === undefined || text(value.error, 1000)) &&
    (value.state === "accepted"
      ? validRuntime(value.runtime) &&
        value.runtime.phase === (value.type === "start" ? "ready" : "stopped") &&
        (value.type !== "stop" || value.runtime.instanceId === value.instanceId)
      : value.runtime === undefined)
  );
}
export function validRuntime(value: unknown): value is RemoteRuntime {
  return (
    record(value) &&
    Object.keys(value).every((key) => ["instanceId", "phase", "healthy", "cron", "role"].includes(key)) &&
    uuid(value.instanceId) &&
    value.role === "worker" &&
    ["ready", "stopping", "stop_failed", "stopped"].includes(value.phase as string) &&
    typeof value.healthy === "boolean" &&
    ["running", "suspended"].includes(value.cron as string)
  );
}

export const remoteActions = [
  "confirmMcpImport",
  "createCronPlan",
  "updateCronPlan",
  "setCronPlanEnabled",
  "runCronPlan",
  "stopCronBash",
  "cancelCronPending",
  "removeCronPlan",
  "updateEngineConfiguration",
  "removeEngineConfiguration",
  "confirmEngineImport",
  "confirmEngineAuthImport",
  "saveAgentDocument",
  "undoAgentMemory",
  "createGroupBinding",
  "deliverGroup",
  "createSkill",
  "updateSkill",
  "restoreDiscoveredSkill",
  "removeSkill",
  "createMcp",
  "updateMcp",
  "testMcp",
  "removeMcp",
  "selectAgentResources",
  "createKnowledge",
  "saveKnowledge",
  "pinKnowledge",
  "knowledgeHistory",
  "createProject",
  "updateProject",
  "updateAgentProfile",
  "setAgentArchived",
  "setAgentPaused",
  "createAgent",
  "createEngineConfiguration",
  "bindEngineConfiguration",
  "saveExecutionPreferences",
  "startConversation",
  "moveConversationProject",
  "renameConversation",
  "saveWorkbenchPreferences",
  "createConversation",
  "changeDirectory",
  "sendMessage",
  "cancelExecution",
  "continueConfiguration",
  "reconcileExecution",
  "steerMessage",
  "respond",
] as const;
export function validMutation(value: unknown): value is import("@cwb/runtime-core").RemoteMutation {
  if (
    !record(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "requestId",
          "hostId",
          "instanceId",
          "action",
          "target",
          "requestHash",
          "nativeRequestHash",
          "engineImport",
          "mcpImport",
          "cronManual",
          "statusCode",
          "state",
          "createdAt",
          "updatedAt",
          "error",
          "resultRef",
        ].includes(key),
    ) ||
    !validEngineImportReference(value) ||
    !validMcpImportReference(value) ||
    !validCronManualReference(value) ||
    !uuid(value.requestId) ||
    !uuid(value.hostId) ||
    !uuid(value.instanceId) ||
    !remoteActions.includes(value.action as (typeof remoteActions)[number]) ||
    !(
      (text(value.target, 100) && /^[-_A-Za-z0-9]+$/.test(value.target)) ||
      ((value.action === "createKnowledge" || value.action === "saveKnowledge" || value.action === "pinKnowledge") &&
        isKnowledgeDocumentId(value.target))
    ) ||
    typeof value.requestHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.requestHash) ||
    ((value.action === "createProject" ||
      value.action === "updateProject" ||
      value.action === "startConversation" ||
      value.action === "saveExecutionPreferences" ||
      value.nativeRequestHash !== undefined) &&
      (typeof value.nativeRequestHash !== "string" || !/^[a-f0-9]{64}$/.test(value.nativeRequestHash))) ||
    !["sending", "accepted", "rejected", "unknown"].includes(value.state as string) ||
    !text(value.createdAt, 40) ||
    !text(value.updatedAt, 40) ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !Number.isFinite(Date.parse(value.updatedAt)) ||
    (value.error !== undefined && !text(value.error, 1000)) ||
    (value.statusCode !== undefined &&
      (value.state !== "rejected" ||
        !Number.isInteger(value.statusCode) ||
        (value.statusCode as number) < 400 ||
        (value.statusCode as number) > 499))
  )
    return false;
  if (value.resultRef === undefined) return true;
  if (!record(value.resultRef)) return false;
  return Object.entries(value.resultRef).every(([key, value]) => {
    if (["id", "agentId", "conversationId", "configurationId"].includes(key))
      return (
        (key === "configurationId" && value === null) ||
        (typeof value === "string" && /^[-_A-Za-z0-9]{1,100}$/.test(value))
      );
    if (key === "revision") return Number.isSafeInteger(value) && (value as number) > 0;
    if (key === "responded") return typeof value === "boolean";
    if (key === "state" || key === "status")
      return (
        typeof value === "string" &&
        [
          "queued",
          "running",
          "retrying",
          "completed",
          "failed",
          "cancelled",
          "unknown",
          "paused",
          "sending",
          "accepted",
          "rejected",
          "responding",
          "submitted",
          "resolved",
        ].includes(value)
      );
    return false;
  });
}

export function validReview(value: unknown): value is import("@cwb/runtime-core").RemoteReview {
  return (
    record(value) &&
    Object.keys(value).every((key) =>
      [
        "hostId",
        "instanceId",
        "unconfirmedStart",
        "needsReview",
        "reason",
        "cronPause",
        "recordedAt",
        "resolvedAt",
      ].includes(key),
    ) &&
    uuid(value.hostId) &&
    (value.instanceId === undefined || uuid(value.instanceId)) &&
    typeof value.unconfirmedStart === "boolean" &&
    typeof value.needsReview === "boolean" &&
    value.reason === "offline-exit" &&
    value.cronPause === "unconfirmed" &&
    text(value.recordedAt, 40) &&
    Number.isFinite(Date.parse(value.recordedAt)) &&
    (value.resolvedAt === undefined || (text(value.resolvedAt, 40) && Number.isFinite(Date.parse(value.resolvedAt))))
  );
}

function validEngineImportReference(value: Record<string, unknown>): boolean {
  const confirmation = value.action === "confirmEngineImport" || value.action === "confirmEngineAuthImport",
    v = value.engineImport;
  if (!confirmation) return v === undefined;
  if (
    !record(v) ||
    Object.keys(v).some((k) => !["engine", "previewId", "configurationId"].includes(k)) ||
    !["codex", "claude"].includes(v.engine as string) ||
    !uuid(v.previewId)
  )
    return false;
  return value.action === "confirmEngineImport"
    ? v.configurationId === undefined && value.target === v.previewId
    : v.engine === "codex" && uuid(v.configurationId) && value.target === v.configurationId;
}
function validMcpImportReference(value: Record<string, unknown>) {
  const reference = value.mcpImport;
  if (value.action !== "confirmMcpImport") return reference === undefined;
  return (
    record(reference) &&
    Object.keys(reference).every((key) => ["source", "previewId"].includes(key)) &&
    ["codex", "claude", "json"].includes(reference.source as string) &&
    uuid(reference.previewId) &&
    reference.previewId === value.target
  );
}

function validCronManualReference(value: Record<string, unknown>): boolean {
  const v = value.cronManual;
  if (value.action !== "runCronPlan") return v === undefined;
  return (
    record(v) &&
    Object.keys(v).every((k) => ["planId", "manualRequestId"].includes(k)) &&
    typeof v.planId === "string" &&
    /^[-_A-Za-z0-9]{1,100}$/.test(v.planId) &&
    typeof v.manualRequestId === "string" &&
    /^[-_A-Za-z0-9]{1,100}$/.test(v.manualRequestId) &&
    v.planId === value.target
  );
}
