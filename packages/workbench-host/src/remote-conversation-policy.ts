import { isConversationProjectInput } from "@cwb/runtime-core";
import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
import { engineConfigurationId, executionId } from "./bridge-policy.js";
import { conversationStartInput, conversationTitleInput } from "./conversation-start-policy.js";
const extras = {
  remoteWorkbenchPreferences: [],
  remoteConversationStartReceipt: ["requestId"],
  startRemoteConversation: [
    "requestId",
    "id",
    "conversationId",
    "executionId",
    "agentId",
    "projectId",
    "selectionId",
    "preferencesRevision",
    "input",
    "images",
    "initialExecutionPreferences",
    "pathReferences",
  ],
  saveRemoteWorkbenchPreferences: [
    "requestId",
    "expectedRevision",
    "defaultAgentId",
    "selectionId",
    "onboardingHandled",
  ],
  moveRemoteConversationProject: ["requestId", "conversationId", "expectedRevision", "projectId"],
  renameRemoteConversation: ["requestId", "conversationId", "expectedRevision", "title"],
} as const;
type Name = keyof typeof extras;
const fail = (): never => {
  throw Object.assign(Error("远端会话参数无效。"), { statusCode: 400 });
};
/** The renderer supplies only an opaque cwd grant, never a remote filesystem path. */
export function remoteConversationInput<K extends Name>(
  value: unknown,
  kind: K,
): Parameters<RemoteDesktopBridge[K]>[0] {
  const keys: readonly string[] = ["hostId", "instanceId", ...extras[kind]];
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    fail();
  const v = value as Record<string, unknown>;
  engineConfigurationId(v.hostId);
  engineConfigurationId(v.instanceId);
  if (kind !== "remoteWorkbenchPreferences") engineConfigurationId(v.requestId);
  if (kind === "startRemoteConversation") {
    const { hostId: _, instanceId: __, requestId, selectionId, ...intent } = v;
    if (requestId !== intent.id) fail();
    if (selectionId !== undefined) engineConfigurationId(selectionId);
    conversationStartInput(
      { ...intent, ...(selectionId === undefined ? {} : { cwd: "selected" }) },
      new Set(["selected"]),
    );
  } else if (kind === "moveRemoteConversationProject") {
    const { hostId: _hostId, instanceId: _instanceId, requestId: _requestId, ...intent } = v;
    if (!isConversationProjectInput(intent)) fail();
  } else if (kind === "renameRemoteConversation") {
    conversationTitleInput({ conversationId: v.conversationId, expectedRevision: v.expectedRevision, title: v.title });
  } else if (kind === "saveRemoteWorkbenchPreferences") {
    if (
      !Number.isSafeInteger(v.expectedRevision) ||
      (v.expectedRevision as number) < 0 ||
      typeof v.onboardingHandled !== "boolean"
    )
      fail();
    if (v.defaultAgentId !== null) executionId(v.defaultAgentId);
    engineConfigurationId(v.selectionId);
  }
  return v as unknown as Parameters<RemoteDesktopBridge[K]>[0];
}
