import { validAttachmentFetchRequest } from "../groups/attachment-relay.js";
import { validCronGroupIntent, type GroupOutboxPage } from "@cwb/runtime-core";
import { isGroupHistoryRequest } from "../groups/history.js";
import { validNativeResult } from "./runtime-actions.js";
import { record, RemoteError } from "./types.js";

export function groupOutboxReply(value: unknown, bindingId: string): GroupOutboxPage {
  if (
    !record(value) ||
    !record(value.binding) ||
    !validNativeResult("createGroupBinding", bindingId, value.binding) ||
    !Array.isArray(value.entries) ||
    value.entries.some((entry) => !record(entry)) ||
    Buffer.byteLength(JSON.stringify(value), "utf8") > 2_000_000 ||
    value.entries.length > 20 ||
    (value.scheduled !== undefined &&
      (!Array.isArray(value.scheduled) ||
        value.scheduled.length > 4 ||
        !value.scheduled.every(validCronGroupIntent))) ||
    (value.history !== undefined &&
      (!Array.isArray(value.history) || value.history.length > 4 || !value.history.every(isGroupHistoryRequest))) ||
    (value.attachmentFetches !== undefined &&
      (!Array.isArray(value.attachmentFetches) ||
        value.attachmentFetches.length > 4 ||
        !value.attachmentFetches.every(validAttachmentFetchRequest))) ||
    typeof value.more !== "boolean"
  )
    throw new RemoteError("远端群工具账本格式无效。", 502);
  return value as unknown as GroupOutboxPage;
}
