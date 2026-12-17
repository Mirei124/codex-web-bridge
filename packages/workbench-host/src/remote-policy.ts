import { canonicalServerOrigin, validRemoteBootstrapTarget } from "@cwb/runtime-core";
import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
import { isAbsolute } from "node:path";
import {
  agentInput,
  engineConfigurationInput,
  messageInput,
  steeringInput,
  responseInput,
  executionId,
} from "./bridge-policy.js";
class InvalidRemoteInput extends Error {
  readonly statusCode = 400;
}
function object(value: unknown, keys: readonly string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new InvalidRemoteInput("远端请求包含不支持的字段。");
  return value as Record<string, unknown>;
}
const uuid = (value: unknown): string => {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value))
    throw new InvalidRemoteInput("远端设备、实例或意图 ID 无效。");
  return value;
};
function text(value: unknown, max = 4096) {
  if (typeof value !== "string" || !value || value.length > max || /[\0\r\n]/.test(value))
    throw new InvalidRemoteInput("远端字段为空、过长或格式无效。");
  return value;
}
function path(value: unknown) {
  const result = text(value);
  if (!isAbsolute(result)) throw new InvalidRemoteInput("路径必须为绝对路径。");
  return result;
}
function password(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value || value.length > 16_384 || value.includes("\0"))
    throw new InvalidRemoteInput("SSH 密码无效。");
  return value;
}
export const remoteHostId = (value: unknown) => uuid(value);
export function remotePreviewInput(
  value: unknown,
  identities: ReadonlySet<string>,
): Parameters<RemoteDesktopBridge["previewRemoteHost"]>[0] {
  const input = object(value, [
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
  ]);
  const hostname = text(input.hostname, 253);
  if (
    !/^[A-Za-z0-9:][A-Za-z0-9.:-]*$/.test(hostname) ||
    !Number.isInteger(input.port) ||
    (input.port as number) < 1 ||
    (input.port as number) > 65535 ||
    !["password", "ssh-agent", "identity-file"].includes(input.authentication as string)
  )
    throw new InvalidRemoteInput("SSH 主机、端口或认证方式无效。");
  if (input.authentication === "identity-file") {
    if (typeof input.identityFile !== "string" || !identities.has(input.identityFile))
      throw new InvalidRemoteInput("请使用专用 SSH 身份文件选择器授权执行设备私钥。");
  } else if (input.identityFile !== undefined) throw new InvalidRemoteInput("当前认证方式不接受执行设备身份文件。");
  if (!Number.isInteger(input.remotePort) || (input.remotePort as number) < 1 || (input.remotePort as number) > 65535)
    throw new InvalidRemoteInput("远端服务端口无效。");
  let apiOrigin: string;
  try {
    apiOrigin = canonicalServerOrigin(input.apiOrigin as string);
  } catch {
    throw new InvalidRemoteInput("API 地址必须为明确的 HTTP 或 HTTPS origin，不含路径或凭据。");
  }
  let launch:
    | { node: string; serverEntry: string; launch?: never }
    | { launch: { kind: "single-executable"; executable: string }; node?: never; serverEntry?: never };
  if ("launch" in input) {
    if ("node" in input || "serverEntry" in input)
      throw new InvalidRemoteInput("单文件启动不能同时提供 Node 或脚本入口。");
    const value = object(input.launch, ["kind", "executable"]);
    if (value.kind !== "single-executable") throw new InvalidRemoteInput("远端启动方式无效。");
    launch = { launch: { kind: "single-executable", executable: path(value.executable) } };
  } else launch = { node: path(input.node), serverEntry: path(input.serverEntry) };
  return {
    ...launch,
    id: uuid(input.id),
    name: text(input.name, 200),
    hostname,
    port: input.port as number,
    username: text(input.username, 128),
    authentication: input.authentication as "password" | "ssh-agent" | "identity-file",
    ...(input.identityFile !== undefined ? { identityFile: path(input.identityFile) } : {}),
    dataDir: path(input.dataDir),
    tokenFile: path(input.tokenFile),
    ...(input.codex !== undefined ? { codex: path(input.codex) } : {}),
    ...(input.claude !== undefined ? { claude: path(input.claude) } : {}),
    remotePort: input.remotePort as number,
    apiOrigin,
  };
}
export function remoteConfirmInput(value: unknown) {
  const input = object(value, ["previewId", "fingerprint", "password"]);
  if (typeof input.fingerprint !== "string" || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(input.fingerprint))
    throw new InvalidRemoteInput("SSH 指纹格式无效。");
  return {
    previewId: uuid(input.previewId),
    fingerprint: input.fingerprint,
    ...(input.password !== undefined ? { password: password(input.password) } : {}),
  };
}
export function remoteHistoryInput(value: unknown) {
  const input = object(value, ["hostId", "instanceId"]);
  if (input.instanceId !== undefined && input.hostId === undefined)
    throw new InvalidRemoteInput("指定历史实例时必须提供已登记设备。");
  return {
    ...(input.hostId !== undefined ? { hostId: uuid(input.hostId) } : {}),
    ...(input.instanceId !== undefined ? { instanceId: uuid(input.instanceId) } : {}),
  };
}
export function remoteStopInput(value: unknown) {
  const input = object(value, ["hostId", "instanceId"]);
  return { hostId: uuid(input.hostId), instanceId: uuid(input.instanceId) };
}
export function remoteStopReviewInput(value: unknown) {
  const input = object(value, ["hostId", "instanceId", "operationId", "password"]);
  return {
    hostId: uuid(input.hostId),
    instanceId: uuid(input.instanceId),
    operationId: uuid(input.operationId),
    ...(input.password !== undefined ? { password: password(input.password) } : {}),
  };
}
export function remoteConnectionInput(value: unknown) {
  const input = object(value, ["hostId", "password", "apiOrigin", "confirmInstanceId"]);
  let apiOrigin: string | undefined;
  if (input.apiOrigin !== undefined) {
    try {
      apiOrigin = canonicalServerOrigin(input.apiOrigin as string);
    } catch {
      throw new InvalidRemoteInput("业务地址必须为 HTTP 或 HTTPS origin。");
    }
  }
  return {
    hostId: uuid(input.hostId),
    ...(apiOrigin ? { apiOrigin } : {}),
    ...(input.confirmInstanceId !== undefined ? { confirmInstanceId: uuid(input.confirmInstanceId) } : {}),
    ...(input.password !== undefined ? { password: password(input.password) } : {}),
  };
}
export function remoteLifecycleInput(value: unknown, stop: true): Parameters<RemoteDesktopBridge["stopRemoteHost"]>[0];
export function remoteLifecycleInput(
  value: unknown,
  stop?: false,
): Parameters<RemoteDesktopBridge["startRemoteHost"]>[0];
export function remoteLifecycleInput(value: unknown, stop = false) {
  const input = object(value, [
    "hostId",
    "operationId",
    "expectedRevision",
    "password",
    ...(stop ? ["instanceId"] : []),
  ]);
  if (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 1)
    throw new InvalidRemoteInput("主机版本无效。");
  return {
    hostId: uuid(input.hostId),
    operationId: uuid(input.operationId),
    expectedRevision: input.expectedRevision as number,
    ...(stop ? { instanceId: uuid(input.instanceId) } : {}),
    ...(input.password !== undefined ? { password: password(input.password) } : {}),
  };
}
type TargetInputs = {
  snapshot: Parameters<RemoteDesktopBridge["remoteSnapshot"]>[0];
  profiles: Parameters<RemoteDesktopBridge["remoteEngineConfigurations"]>[0];
  directories: Parameters<RemoteDesktopBridge["remoteDirectoryList"]>[0];
  select: Parameters<RemoteDesktopBridge["selectRemoteDirectory"]>[0];
  binding: Parameters<RemoteDesktopBridge["remoteAgentEngineConfiguration"]>[0];
  execution: Parameters<RemoteDesktopBridge["remoteExecution"]>[0];
  operations: Parameters<RemoteDesktopBridge["remoteRuntimeOperations"]>[0];
};
export function remoteTargetInput<K extends keyof TargetInputs>(value: unknown, kind: K): TargetInputs[K];
export function remoteTargetInput(
  value: unknown,
  kind: "snapshot" | "profiles" | "directories" | "select" | "binding" | "execution" | "operations" = "snapshot",
) {
  const extra = {
    snapshot: [],
    profiles: [],
    directories: ["path", "cursor"],
    select: ["path"],
    binding: ["agentId"],
    execution: ["executionId"],
    operations: [],
  } as const;
  const input = object(value, ["hostId", "instanceId", ...extra[kind]]),
    result: Record<string, unknown> = { hostId: uuid(input.hostId) };
  if (kind !== "operations" || input.instanceId !== undefined) result.instanceId = uuid(input.instanceId);
  if (kind === "directories") {
    if (input.path !== undefined) result.path = path(input.path);
    if (input.cursor !== undefined) result.cursor = text(input.cursor, 8192);
  }
  if (kind === "select") result.path = path(input.path);
  if (kind === "binding") result.agentId = executionId(input.agentId);
  if (kind === "execution") result.executionId = executionId(input.executionId);
  return result;
}
type MutationInputs = {
  agent: Parameters<RemoteDesktopBridge["createRemoteAgent"]>[0];
  profile: Parameters<RemoteDesktopBridge["createRemoteEngineConfiguration"]>[0];
  binding: Parameters<RemoteDesktopBridge["selectRemoteEngineConfiguration"]>[0];
  conversation: Parameters<RemoteDesktopBridge["createRemoteConversation"]>[0];
  directory: Parameters<RemoteDesktopBridge["changeRemoteDirectory"]>[0];
  message: Parameters<RemoteDesktopBridge["sendRemoteMessage"]>[0];
  cancel: Parameters<RemoteDesktopBridge["cancelRemoteExecution"]>[0];
  reconcile: Parameters<RemoteDesktopBridge["reconcileRemoteExecution"]>[0];
  steer: Parameters<RemoteDesktopBridge["steerRemoteMessage"]>[0];
  respond: Parameters<RemoteDesktopBridge["respondRemote"]>[0];
};
export function remoteMutationInput<K extends keyof MutationInputs>(value: unknown, kind: K): MutationInputs[K];
export function remoteMutationInput(
  value: unknown,
  kind:
    | "agent"
    | "profile"
    | "binding"
    | "conversation"
    | "directory"
    | "message"
    | "cancel"
    | "reconcile"
    | "steer"
    | "respond",
) {
  const fields = {
    agent: ["agent"],
    profile: ["configuration"],
    binding: ["agentId", "configurationId"],
    conversation: ["conversation"],
    directory: ["conversationId", "selectionId"],
    message: ["execution"],
    cancel: ["executionId"],
    reconcile: ["executionId"],
    steer: ["steering"],
    respond: ["response"],
  } as const;
  const input = object(value, ["hostId", "instanceId", "requestId", ...fields[kind]]),
    result: Record<string, unknown> = {
      hostId: uuid(input.hostId),
      instanceId: uuid(input.instanceId),
      requestId: uuid(input.requestId),
    };
  switch (kind) {
    case "agent":
      result.agent = agentInput(input.agent);
      break;
    case "profile": {
      const config = engineConfigurationInput(input.configuration);
      if (
        !input.configuration ||
        typeof input.configuration !== "object" ||
        !("engine" in input.configuration) ||
        !["codex", "claude"].includes(input.configuration.engine as string)
      )
        throw new InvalidRemoteInput("请明确选择远端配置的引擎。");
      result.configuration = config;
      break;
    }
    case "binding":
      result.agentId = executionId(input.agentId);
      result.configurationId = input.configurationId === null ? null : uuid(input.configurationId);
      break;
    case "conversation": {
      const item = object(input.conversation, ["id", "agentId", "projectId", "title", "selectionId"]);
      if (item.projectId === undefined && item.selectionId === undefined)
        throw new InvalidRemoteInput("请先选择项目或此设备目录。");
      result.conversation = {
        id: executionId(item.id),
        agentId: executionId(item.agentId),
        ...(item.projectId === undefined ? {} : { projectId: executionId(item.projectId) }),
        ...(item.selectionId === undefined ? {} : { selectionId: uuid(item.selectionId) }),
        ...(item.title !== undefined ? { title: text(item.title, 100) } : {}),
      };
      break;
    }
    case "directory":
      result.conversationId = executionId(input.conversationId);
      result.selectionId = uuid(input.selectionId);
      break;
    case "message":
      result.execution = messageInput(input.execution);
      break;
    case "cancel":
    case "reconcile":
      result.executionId = executionId(input.executionId);
      break;
    case "steer":
      result.steering = steeringInput(input.steering);
      break;
    case "respond":
      result.response = responseInput(input.response);
      break;
  }
  return result;
}
type ProjectReadInputs = {
  list: Parameters<RemoteDesktopBridge["remoteProjects"]>[0];
  project: Parameters<RemoteDesktopBridge["remoteProject"]>[0];
  operation: Parameters<RemoteDesktopBridge["remoteProjectOperation"]>[0];
};
export function remoteProjectTargetInput<K extends keyof ProjectReadInputs>(
  value: unknown,
  kind: K,
): ProjectReadInputs[K] {
  const input = object(value, [
      "hostId",
      "instanceId",
      ...(kind === "project" ? ["projectId"] : kind === "operation" ? ["requestId"] : []),
    ]),
    result: Record<string, unknown> = { hostId: uuid(input.hostId), instanceId: uuid(input.instanceId) };
  if (kind === "project") result.projectId = executionId(input.projectId);
  if (kind === "operation") result.requestId = uuid(input.requestId);
  return result as unknown as ProjectReadInputs[K];
}
type ProjectMutationInputs = {
  create: Parameters<RemoteDesktopBridge["createRemoteProject"]>[0];
  update: Parameters<RemoteDesktopBridge["updateRemoteProject"]>[0];
};
export function remoteProjectMutationInput<K extends keyof ProjectMutationInputs>(
  value: unknown,
  kind: K,
): ProjectMutationInputs[K] {
  const input = object(value, [
      "hostId",
      "instanceId",
      "requestId",
      ...(kind === "create" ? ["project"] : ["projectId", "patch"]),
    ]),
    result: Record<string, unknown> = {
      hostId: uuid(input.hostId),
      instanceId: uuid(input.instanceId),
      requestId: uuid(input.requestId),
    };
  const label = (value: unknown) => {
    const result = text(value, 100);
    if (!result.trim() || /[\u0000-\u001f\u007f]/.test(result)) throw new InvalidRemoteInput("项目名称或分组无效。");
    return result;
  };
  if (kind === "create") {
    const project = object(input.project, ["id", "name", "group", "selectionId", "defaultAgentId"]);
    result.project = {
      id: executionId(project.id),
      name: label(project.name),
      selectionId: uuid(project.selectionId),
      ...(project.group === undefined ? {} : { group: label(project.group) }),
      ...(project.defaultAgentId === undefined ? {} : { defaultAgentId: executionId(project.defaultAgentId) }),
    };
  } else {
    result.projectId = executionId(input.projectId);
    const patch = object(input.patch, [
      "expectedRevision",
      "name",
      "group",
      "archived",
      "selectionId",
      "defaultAgentId",
    ]);
    if (
      !Number.isSafeInteger(patch.expectedRevision) ||
      (patch.expectedRevision as number) < 1 ||
      !Object.keys(patch).some((key) => key !== "expectedRevision") ||
      (patch.archived !== undefined && typeof patch.archived !== "boolean")
    )
      throw new InvalidRemoteInput("项目版本或更新字段无效。");
    result.patch = {
      expectedRevision: patch.expectedRevision,
      ...(patch.name === undefined ? {} : { name: label(patch.name) }),
      ...(patch.group === undefined ? {} : { group: patch.group === null ? null : label(patch.group) }),
      ...(patch.selectionId === undefined ? {} : { selectionId: uuid(patch.selectionId) }),
      ...(patch.archived === undefined ? {} : { archived: patch.archived }),
      ...(patch.defaultAgentId === undefined
        ? {}
        : { defaultAgentId: patch.defaultAgentId === null ? null : executionId(patch.defaultAgentId) }),
    };
  }
  return result as unknown as ProjectMutationInputs[K];
}

export function remoteBootstrapInput(value: unknown, identities: ReadonlySet<string>) {
  if (
    !validRemoteBootstrapTarget(value) ||
    (value.authentication === "identity-file" && !identities.has(value.identityFile!))
  )
    throw new InvalidRemoteInput("SSH 探测参数无效；身份文件需通过执行设备选择器授权。");
  return value;
}
export function remoteBootstrapProbeInput(value: unknown) {
  const input = object(value, ["challengeId", "fingerprint", "password"]);
  const challengeId = uuid(input.challengeId),
    fingerprint = text(input.fingerprint, 100);
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint)) throw new InvalidRemoteInput("SSH 指纹格式无效。");
  const secret = password(input.password);
  return { challengeId, fingerprint, ...(secret === undefined ? {} : { password: secret }) };
}
