import {
  validExecutionPreferences,
  validFirstConversationImages,
  validFirstConversationPathReferences,
  validFirstConversationPathSearch,
} from "@cwb/runtime-core";
import type { ConversationStartInput, ConversationTitleInput } from "@cwb/runtime-core";
const fail = (): never => {
  throw Object.assign(Error("会话参数无效。"), { statusCode: 400 });
};
const object = (value: unknown, keys: string[]) => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    fail();
  return value as Record<string, unknown>;
};
const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
export function conversationStartInput(value: unknown, directories: Set<string>): ConversationStartInput {
  const v = object(value, [
    "id",
    "conversationId",
    "executionId",
    "agentId",
    "projectId",
    "cwd",
    "preferencesRevision",
    "input",
    "images",
    "initialExecutionPreferences",
    "pathReferences",
  ]);
  if (
    (v.initialExecutionPreferences !== undefined && !validExecutionPreferences(v.initialExecutionPreferences)) ||
    ![v.id, v.conversationId, v.executionId].every(id) ||
    (v.agentId !== undefined && !id(v.agentId)) ||
    (v.projectId !== undefined && !id(v.projectId)) ||
    typeof v.input !== "string" ||
    (v.pathReferences !== undefined && !validFirstConversationPathReferences(v.pathReferences)) ||
    (v.images !== undefined && !validFirstConversationImages(v.images)) ||
    (!v.input.trim() && !(v.images as unknown[] | undefined)?.length) ||
    v.input.length > 1_000_000 ||
    (v.preferencesRevision !== undefined &&
      (!Number.isSafeInteger(v.preferencesRevision) || (v.preferencesRevision as number) < 0))
  )
    fail();
  if (v.cwd !== undefined && (typeof v.cwd !== "string" || !directories.has(v.cwd))) fail();
  if (v.cwd === undefined && v.projectId === undefined && v.preferencesRevision === undefined) fail();
  return v as unknown as ConversationStartInput;
}
export function firstConversationPathSearchInput(
  value: unknown,
): Parameters<import("@cwb/desktop-contracts").DesktopBridge["searchFirstConversationPaths"]>[0] {
  const v = object(value, ["id", "conversationId", "executionId", "cwd", "query", "remote", "selectionId"]);
  if (v.remote !== undefined) {
    const remote = object(v.remote, ["hostId", "instanceId"]);
    const { remote: _remote, selectionId, ...query } = v;
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
    if (
      v.cwd !== undefined ||
      !validFirstConversationPathSearch({ ...query, cwd: "/" }) ||
      ![remote.hostId, remote.instanceId, selectionId].every((value) => typeof value === "string" && uuid.test(value))
    )
      fail();
    return v as ReturnType<typeof firstConversationPathSearchInput>;
  }
  if (!validFirstConversationPathSearch(v)) fail();
  return v as ReturnType<typeof firstConversationPathSearchInput>;
}
export function conversationTitleInput(value: unknown): ConversationTitleInput {
  const v = object(value, ["conversationId", "expectedRevision", "title"]);
  if (
    !id(v.conversationId) ||
    !Number.isSafeInteger(v.expectedRevision) ||
    (v.expectedRevision as number) < 0 ||
    typeof v.title !== "string" ||
    !v.title.trim() ||
    v.title.trim().length > 120 ||
    /[\x00-\x1f\x7f]/.test(v.title)
  )
    fail();
  return v as unknown as ConversationTitleInput;
}
