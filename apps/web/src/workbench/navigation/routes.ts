import { isKnowledgeDocumentId } from "@cwb/runtime-core";
/** URL state contains identifiers only. Drafts and transport capabilities belong to their clients. */
export type NavigationContext = { agentId?: string; projectId?: string };
export const plainKinds = [
  "welcome",
  "preferences",
  "agent-settings",
  "local-server",
  "create-agent",
  "resources",
  "knowledge",
  "cron",
  "engine-configurations",
] as const;
export type PlainKind = (typeof plainKinds)[number];
export type WorkbenchRoute =
  | ({ kind: PlainKind } & NavigationContext)
  | { kind: "conversation"; conversationId: string }
  | ({
      kind: "native-conversation";
      associationId: string;
      nativeDeviceId: string;
      hostId?: string;
      remoteInstanceId?: string;
    } & NavigationContext)
  | { kind: "directory-conversation"; draftId: string }
  | { kind: "project" | "project-conversation"; projectId: string; agentId?: string }
  | { kind: "project-editor"; projectId?: string; agentId?: string }
  | { kind: "create-conversation"; agentId?: string; projectId?: string }
  | { kind: "agent-configuration"; agentId: string; projectId?: string }
  | ({ kind: "knowledge"; documentId?: string } & NavigationContext)
  | ({ kind: "groups"; groupId?: string } & NavigationContext)
  | ({ kind: "browser"; browserAgentId?: string } & NavigationContext)
  | ({
      kind: "devices";
      hostId?: string;
      remoteConversationId?: string;
      remoteAgentId?: string;
      remoteProjectId?: string;
      remoteView?: "projects" | "agent-settings" | "conversation";
      remoteInstanceId?: string;
      remoteCronRunId?: string;
      remoteDocumentId?: string;
      remoteDraftId?: string;
      groupId?: string;
    } & NavigationContext);
export const invalidRouteMessage = "此链接无效或目标已不存在，已返回工作台首页。";
const fields = [
  "associationId",
  "nativeDeviceId",
  "draftId",
  "agentId",
  "projectId",
  "conversationId",
  "groupId",
  "hostId",
  "remoteConversationId",
  "remoteAgentId",
  "remoteProjectId",
  "remoteView",
  "remoteInstanceId",
  "remoteCronRunId",
  "remoteDocumentId",
  "remoteDraftId",
  "browserAgentId",
  "documentId",
] as const;
const identifier = (value: string) => value.length > 0 && value.length <= 512 && !/[\u0000-\u0020\u007f]/u.test(value);
export function routeToHash(route: WorkbenchRoute): string {
  const params = new URLSearchParams();
  for (const key of fields) {
    const value = key in route ? (route as unknown as Record<string, string>)[key] : undefined;
    if (value !== undefined) params.set(key, value);
  }
  return `#/${route.kind}${params.size ? `?${params}` : ""}`;
}
/** Strict parsing rejects unknown fields, duplicate keys and malformed percent encodings. */
export function routeFromHash(hash: string): WorkbenchRoute | undefined {
  if (!hash || hash === "#" || hash === "#/") return { kind: "welcome" };
  try {
    decodeURIComponent(hash);
  } catch {
    return undefined;
  }
  const match = /^#\/([a-z-]+)(?:\?([^#]*))?$/u.exec(hash);
  if (!match) return undefined;
  const kind = match[1];
  const params = new URLSearchParams(match[2]);
  const allowed =
    kind === "conversation"
      ? ["conversationId"]
      : kind === "native-conversation"
        ? ["associationId", "nativeDeviceId", "hostId", "remoteInstanceId", "projectId"]
        : kind === "directory-conversation"
          ? ["draftId"]
          : kind === "devices"
            ? [
                "agentId",
                "projectId",
                "hostId",
                "remoteConversationId",
                "remoteAgentId",
                "remoteProjectId",
                "remoteView",
                "remoteInstanceId",
                "remoteCronRunId",
                "remoteDocumentId",
                "remoteDraftId",
                "groupId",
              ]
            : kind === "browser"
              ? ["agentId", "projectId", "browserAgentId"]
              : kind === "groups"
                ? ["agentId", "projectId", "groupId"]
                : kind === "knowledge"
                  ? ["agentId", "projectId", "documentId"]
                  : ["agentId", "projectId"];
  const values: Record<string, string> = {};
  for (const [key, value] of params) {
    if (
      !allowed.includes(key) ||
      key in values ||
      !(key === "documentId" || key === "remoteDocumentId" ? isKnowledgeDocumentId(value) : identifier(value))
    )
      return undefined;
    values[key] = value;
  }
  if (kind === "authorizations") return { kind: "welcome" };
  if (
    kind === "native-conversation" &&
    (!values.associationId || !values.nativeDeviceId || !!values.hostId !== !!values.remoteInstanceId)
  )
    return undefined;
  if (kind === "conversation" && !values.conversationId) return undefined;
  if (kind === "directory-conversation" && !values.draftId) return undefined;
  if (["project", "project-conversation"].includes(kind) && !values.projectId) return undefined;
  if (kind === "agent-configuration" && !values.agentId) return undefined;
  if (kind === "devices") {
    const targets = [
      values.remoteConversationId,
      values.remoteAgentId,
      values.remoteProjectId,
      values.remoteCronRunId,
      values.remoteDocumentId,
      values.remoteDraftId,
    ].filter(Boolean);
    if (
      values.remoteView &&
      (!["projects", "agent-settings", "conversation"].includes(values.remoteView) ||
        !values.hostId ||
        targets.length ||
        values.groupId)
    )
      return undefined;
    if ((values.remoteDocumentId || values.remoteDraftId) && !values.remoteInstanceId) return undefined;
    if ((targets.length || values.groupId || values.remoteInstanceId) && !values.hostId) return undefined;
    if (
      targets.length > 1 ||
      (values.groupId &&
        (values.remoteAgentId ||
          values.remoteProjectId ||
          values.remoteCronRunId ||
          values.remoteDocumentId ||
          values.remoteDraftId))
    )
      return undefined;
  }
  if (
    ![
      ...plainKinds,
      "conversation",
      "native-conversation",
      "directory-conversation",
      "project",
      "project-conversation",
      "project-editor",
      "create-conversation",
      "agent-configuration",
      "groups",
      "browser",
      "devices",
    ].includes(kind)
  )
    return undefined;
  return { kind, ...values } as WorkbenchRoute;
}
