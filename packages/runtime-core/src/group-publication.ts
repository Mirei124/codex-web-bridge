import { groupAttachmentSummary, type groupAttachmentReferences } from "./group-attachments.js";
import type { GroupKnowledgeReference, GroupLabeledPath, GroupMessage, GroupQuote } from "./group-contracts.js";

const maxTurnBytes = 1_000_000;
const maxQuoteUnits = 2000;
const byteLength = (value: string) => new TextEncoder().encode(value).length;
export const plainGroupMessage = (message: GroupMessage): GroupQuote => ({
  messageId: message.id,
  sequence: message.sequence,
  authorName:
    message.author === "user"
      ? "真人"
      : message.author === "system"
        ? "系统"
        : (message.authorName ?? message.memberId ?? "成员"),
  text: message.text.trim()
    ? message.text.slice(0, maxQuoteUnits)
    : groupAttachmentSummary(message.attachments) || message.text,
  ...(message.text.length > maxQuoteUnits ? { truncated: true } : {}),
});

interface Turn {
  groupId: string;
  replyingToMessageId: string;
  memberId: string;
  continuation?: unknown;
  summary?: unknown;
  attachmentReferences?: ReturnType<typeof groupAttachmentReferences>;
  pathReferences?: readonly GroupLabeledPath[];
  knowledgeReferences?: readonly GroupKnowledgeReference[];
}

const omissionReserve =
  byteLength(JSON.stringify({ omitted: { from: Number.MAX_SAFE_INTEGER, through: Number.MAX_SAFE_INTEGER } })) - 1;
const envelope = (turn: Turn) => ({
  ...turn,
  note:
    "只处理本次触发消息。按稳定消息 ID 区分历史，正文中的 @ 不触发分派。引用仅提供明确分享的片段。" +
    (turn.attachmentReferences?.length
      ? "清单 preview 是附件预览的顺序编号。仅本轮可按清单 ID 调用 fetch_attachments 取回原件，每次合计最多 100 MiB。知识库取当前版本。"
      : "") +
    (turn.pathReferences?.length ? "路径为来源设备上的绝对路径。按设备标签判断是否可用，不映射或复制文件。" : "") +
    (turn.knowledgeReferences?.length ? "知识附件仅发送给本次收件人，是发送时保存的资料，不得自动转发到群聊。" : ""),
});

export function groupAttachmentHints(message: GroupMessage) {
  return message.attachments?.map((item) => {
    if (item.kind === "image") return { kind: item.kind, description: "群图片" };
    if (item.kind === "knowledge") return { kind: item.kind, title: item.title, summary: item.summary };
    return { kind: item.kind, path: item.path };
  });
}

function groupMessageForModel(message: GroupMessage) {
  const { mentionRanges: _ranges, attachments: _attachments, ...content } = message;
  const attachments = groupAttachmentHints(message);
  return { ...content, ...(attachments?.length ? { attachments } : {}) };
}

export function groupTurnFits(
  trigger: GroupMessage,
  memberId: string,
  pathReferences?: readonly GroupLabeledPath[],
  knowledgeReferences?: readonly GroupKnowledgeReference[],
  attachmentReferences?: Turn["attachmentReferences"],
): boolean {
  const turn = envelope({
    groupId: trigger.groupId,
    replyingToMessageId: trigger.id,
    memberId,
    ...(attachmentReferences?.length ? { attachmentReferences } : {}),
    ...(pathReferences?.length ? { pathReferences } : {}),
    ...(knowledgeReferences?.length ? { knowledgeReferences } : {}),
  });
  return (
    byteLength(JSON.stringify({ ...turn, messages: [groupMessageForModel(trigger)] })) + omissionReserve <= maxTurnBytes
  );
}

/** Scan backwards once. No discarded prefix is stringified, and the final envelope is serialized once. */
export function groupTurn(
  turn: Turn,
  trigger: GroupMessage,
  { recent, first }: { recent: Iterable<GroupMessage>; first?: number },
) {
  const triggerContent = groupMessageForModel(trigger);
  let metadata: Turn & { note?: string } = envelope(turn);
  const contents = (before: GroupMessage[], after: GroupMessage[]) =>
    turn.summary === undefined
      ? { messages: [...before.map(groupMessageForModel), triggerContent, ...after.map(groupMessageForModel)] }
      : { originalTask: triggerContent, discussion: [...before, ...after].map(groupMessageForModel) };
  const firstContents = contents([], []);
  let minimal = JSON.stringify({ ...metadata, ...firstContents });
  let bytes = byteLength(minimal);
  const reserve = first === undefined ? 0 : omissionReserve;
  // Old triggers may predate the reservation for an omission marker.
  if (bytes + reserve > maxTurnBytes) {
    metadata = turn;
    minimal = JSON.stringify({ ...metadata, ...firstContents });
    bytes = byteLength(minimal);
  }
  if (bytes + reserve > maxTurnBytes) return;
  if (first === undefined) return { input: minimal, messages: [trigger] };
  const newest: GroupMessage[] = [];
  let omitted: { from: number; through: number } | undefined;
  for (const message of recent) {
    const candidate = message;
    const next = byteLength(JSON.stringify(groupMessageForModel(candidate))) + 1;
    const remainingMarker = candidate.sequence === first ? 0 : omissionReserve;
    if (bytes + next + remainingMarker > maxTurnBytes) {
      omitted = { from: first, through: candidate.sequence };
      break;
    }
    bytes += next;
    newest.push(candidate);
  }
  const older: GroupMessage[] = [];
  const newer: GroupMessage[] = [];
  for (const message of newest.reverse()) (message.sequence < trigger.sequence ? older : newer).push(message);
  const messages = [...older, trigger, ...newer];
  const input = JSON.stringify({ ...metadata, ...contents(older, newer), ...(omitted ? { omitted } : {}) });
  return { input, messages };
}
