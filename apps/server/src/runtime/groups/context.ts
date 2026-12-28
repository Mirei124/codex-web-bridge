import { isImageUploadId, type GroupToolContext, type GroupWorkerBinding } from "@cwb/runtime-core";
import { requestHash } from "../remotes/runtime-actions.js";
import { RuntimeServiceError } from "../service-errors.js";
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export const contextHash = (context?: GroupToolContext) => requestHash(context ?? null);
export function checkToolContext(
  value: unknown,
  binding?: GroupWorkerBinding,
): asserts value is GroupToolContext | undefined {
  if (value === undefined) return;
  if (
    !object(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "coordinatorId",
          "canMentionAll",
          "attachmentIds",
          "localAttachmentPaths",
          "groupId",
          "memberId",
          "triggerMessageId",
          "sourceEpochId",
          "readableMessageIds",
          "history",
          "purpose",
          "roster",
          "dispatchRootExecutionId",
        ].includes(key),
    ) ||
    (value.attachmentIds !== undefined &&
      (!Array.isArray(value.attachmentIds) ||
        value.attachmentIds.length > 36 ||
        !value.attachmentIds.every(isImageUploadId) ||
        new Set(value.attachmentIds).size !== value.attachmentIds.length)) ||
    (value.localAttachmentPaths !== undefined &&
      (!Array.isArray(value.localAttachmentPaths) ||
        value.localAttachmentPaths.length > 20 ||
        !Array.isArray(value.attachmentIds) ||
        value.localAttachmentPaths.some(
          (item) =>
            !object(item) ||
            Object.keys(item).length !== 3 ||
            !isImageUploadId(item.id) ||
            !(value.attachmentIds as unknown[]).includes(item.id) ||
            !id(item.bindingId) ||
            !object(item.reference) ||
            Object.keys(item.reference).some(
              (field) => !["scopeId", "path", "kind", "sourceConversationId"].includes(field),
            ) ||
            typeof item.reference.scopeId !== "string" ||
            !/^[a-f0-9]{64}$/.test(item.reference.scopeId) ||
            typeof item.reference.path !== "string" ||
            !item.reference.path ||
            item.reference.path.length > 4096 ||
            !["file", "directory"].includes(item.reference.kind as string) ||
            (item.reference.sourceConversationId !== undefined && !id(item.reference.sourceConversationId)),
        ))) ||
    (value.canMentionAll !== undefined && value.canMentionAll !== true) ||
    ![value.coordinatorId, value.groupId, value.memberId, value.triggerMessageId, value.sourceEpochId].every(id) ||
    !["reply", "router", "summary"].includes(value.purpose as string) ||
    (value.dispatchRootExecutionId !== undefined && (!id(value.dispatchRootExecutionId) || !!binding)) ||
    (value.readableMessageIds !== undefined &&
      (!Array.isArray(value.readableMessageIds) ||
        value.readableMessageIds.length > 513 ||
        value.readableMessageIds.some((messageId) => !id(messageId)) ||
        new Set(value.readableMessageIds).size !== value.readableMessageIds.length)) ||
    (value.history !== undefined &&
      (!object(value.history) ||
        Object.keys(value.history).length !== 2 ||
        !Number.isSafeInteger(value.history.after) ||
        (value.history.after as number) < 0 ||
        !Number.isSafeInteger(value.history.through) ||
        (value.history.through as number) < (value.history.after as number))) ||
    !Array.isArray(value.roster) ||
    value.roster.length < 1 ||
    value.roster.length > 100 ||
    value.roster.some(
      (peer) =>
        !object(peer) ||
        Object.keys(peer).some((key) => !["id", "name", "duty", "accepting"].includes(key)) ||
        !id(peer.id) ||
        typeof peer.name !== "string" ||
        peer.name.length > 200 ||
        (peer.duty !== undefined && (typeof peer.duty !== "string" || peer.duty.length > 400)) ||
        (peer.accepting !== undefined && typeof peer.accepting !== "boolean"),
    ) ||
    new Set(value.roster.map((peer) => peer.id)).size !== value.roster.length ||
    !value.roster.some((peer) => peer.id === value.memberId)
  )
    throw new RuntimeServiceError("群工具上下文无效或超过范围上限。", 400);
  if (
    binding &&
    (value.coordinatorId !== binding.coordinatorId ||
      value.groupId !== binding.groupId ||
      value.memberId !== binding.memberId)
  )
    throw new RuntimeServiceError("群工具上下文不属于当前worker绑定。", 409);
}
