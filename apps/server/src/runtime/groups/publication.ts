import type { GroupOutboxEntry, GroupPublication } from "@cwb/runtime-core";
import { requestHash } from "../remotes/runtime-actions.js";

export const groupActionHash = ({
  kind,
  memberIds,
  text,
  quoteMessageId,
  summarize,
  all,
}: Pick<GroupOutboxEntry, "kind" | "memberIds" | "text" | "quoteMessageId" | "summarize" | "all">) =>
  requestHash(
    kind === "dispatch"
      ? { kind, memberIds, ...(summarize ? { summarize } : {}) }
      : { kind, text, memberIds, ...(all ? { all } : {}), ...(quoteMessageId ? { quoteMessageId } : {}) },
  );

export const groupRejection = (publication: Extract<GroupPublication, { state: "rejected" }>) =>
  ({
    "member-left": "有目标或原成员已离群，整条消息未发布。请重新读取名册、选择目标后用新请求发送。",
    "source-unavailable": "当前公开触发消息不可核对，整条消息未发布。",
    "quote-unavailable": "引用不在本轮可读公开范围内，整条消息未发布。",
    "too-large": "本次消息和引用超过分派输入上限，整条消息未发布。请缩短正文。",
  })[publication.reason];
