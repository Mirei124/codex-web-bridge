import { groupAttachmentHints } from "@cwb/runtime-core";
import { randomUUID } from "node:crypto";
import type {
  GroupDelivery,
  GroupHistoryPage,
  GroupHistoryQuery,
  GroupHistoryRequest,
  GroupHistoryResponse,
  GroupMember,
  GroupWorkerDelivery,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import { contextHash } from "./context.js";
import { groupInputHash } from "./worker.js";

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown, minimum: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;
const id = (value: unknown) => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const bodyUnits = 4096;
const scanLimit = 32;
const pageLimit = 8;

export function groupHistoryQueryError(value: unknown): string | undefined {
  if (!object(value) || Object.keys(value).some((key) => !["from", "through", "keyword", "cursor"].includes(key)))
    return "群历史只接受 from、through、keyword 和 cursor。";
  const { from, through, keyword, cursor } = value;
  if (from !== undefined && !integer(from, 1)) return "from 必须是正整数。";
  if (through !== undefined && !integer(through, 1)) return "through 必须是正整数。";
  if (integer(from, 1) && integer(through, 1) && from > through) return "from 不能大于 through。";
  if (keyword !== undefined && (typeof keyword !== "string" || keyword.length > 200 || !keyword.trim()))
    return "keyword 必须是非空白字符串，最多 200 字符。";
  if (cursor !== undefined) {
    if (
      !object(cursor) ||
      Object.keys(cursor).length !== 2 ||
      !integer(cursor.sequence, 1) ||
      !integer(cursor.offset, 0)
    )
      return "cursor 必须包含正整数 sequence 和非负整数 offset。";
    if (keyword !== undefined && cursor.offset !== 0) return "按 keyword 搜索时 cursor.offset 必须为 0。";
  }
}

export function isGroupHistoryQuery(value: unknown): value is GroupHistoryQuery {
  return groupHistoryQueryError(value) === undefined;
}

export function isGroupHistoryRequest(value: unknown): value is GroupHistoryRequest {
  return (
    object(value) &&
    Object.keys(value).length === 5 &&
    id(value.id) &&
    id(value.executionId) &&
    integer(value.attempt, 1) &&
    typeof value.contextHash === "string" &&
    /^[0-9a-f]{64}$/.test(value.contextHash) &&
    isGroupHistoryQuery(value.query)
  );
}

export function groupHistoryPage(
  store: RuntimeStorage,
  delivery: GroupDelivery,
  query: GroupHistoryQuery,
): GroupHistoryPage {
  const scope = delivery.toolContext?.history;
  if (!scope || delivery.browserReady) return { messages: [] };
  const from = Math.max(scope.after + 1, query.from ?? 1),
    through = Math.min(scope.through, query.through ?? scope.through),
    start = Math.max(from, query.cursor?.sequence ?? from);
  const messages: GroupHistoryPage["messages"][number][] = [];
  if (start > through) return { messages };
  let scanned = 0,
    scannedUnits = 0;
  for (const message of store.groups.historyRows(delivery.groupId, start, through)) {
    if (scanned++ >= scanLimit || scannedUnits >= 256_000 || messages.length >= pageLimit)
      return { messages, next: { sequence: message.sequence, offset: 0 } };

    const attachments = groupAttachmentHints(message);
    const previews = attachments?.length ? [...attachments] : undefined;
    if (previews)
      for (const item of previews)
        if (typeof item.path === "string" && item.path.length > 256) item.path = item.path.slice(0, 255) + "…";
    scannedUnits +=
      message.text.length + (message.quote?.text.length ?? 0) + (previews ? JSON.stringify(previews).length : 0);
    const match = query.keyword === undefined ? undefined : message.text.indexOf(query.keyword);
    const quoteMatch = query.keyword === undefined ? undefined : message.quote?.text.indexOf(query.keyword);
    const quoted = match === -1 && quoteMatch !== undefined && quoteMatch >= 0;
    if (match === -1 && !quoted) continue;
    const text = quoted ? message.quote!.text : message.text;
    const offset =
      query.keyword === undefined
        ? message.sequence === query.cursor?.sequence
          ? query.cursor.offset
          : 0
        : Math.max(0, (quoted ? quoteMatch! : match!) - 128);
    if (offset > text.length) continue;
    let end = Math.min(text.length, offset + (query.keyword === undefined ? bodyUnits : 512));
    // Keep surrogate pairs together across pages.
    if (end < text.length && (text.charCodeAt(end) & 0xfc00) === 0xdc00) end++;
    messages.push({
      id: message.id,
      sequence: message.sequence,
      authorName:
        message.authorName ??
        (message.author === "user" ? "真人" : message.author === "system" ? "系统" : (message.memberId ?? "成员")),
      createdAt: message.createdAt,
      text: text.slice(offset, end),
      offset,
      ...(offset === 0 && !quoted && previews ? { attachments: previews } : {}),
      ...(offset > 0 || end < text.length ? { partial: true } : {}),
      ...(quoted ? { quoted: true } : {}),
      ...(message.quote ? { quote: message.quote } : {}),
    });
    if (query.keyword === undefined && end < text.length)
      return { messages, next: { sequence: message.sequence, offset: end } };
  }
  return { messages };
}

interface Pending {
  bindingId: string;
  request: GroupHistoryRequest;
  finish: (result?: GroupHistoryResponse) => void;
}

/** Worker relay holds one read per attempt. Nothing is persisted or retried as a mutation. */
export class GroupHistoryRelay {
  private readonly pending = new Map<string, Pending>();
  list(bindingId: string) {
    return [...this.pending.values()]
      .filter((entry) => entry.bindingId === bindingId)
      .slice(0, 4)
      .map((entry) => entry.request);
  }
  cancel(executionId?: string, attempt?: number) {
    for (const { request, finish } of this.pending.values())
      if (
        executionId === undefined ||
        (executionId === request.executionId && (attempt === undefined || attempt === request.attempt))
      )
        finish();
  }
  async read(bindingId: string, request: Omit<GroupHistoryRequest, "id">, signal: AbortSignal) {
    if (
      signal.aborted ||
      this.pending.size >= 64 ||
      [...this.pending.values()].some(
        ({ request: current }) => current.executionId === request.executionId && current.attempt === request.attempt,
      )
    )
      throw new RuntimeServiceError("已有群历史查询，请稍后再读。", 409);
    const id = randomUUID();
    const response = await new Promise<GroupHistoryResponse | undefined>((resolve) => {
      const finish = (result?: GroupHistoryResponse) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        this.pending.delete(id);
        resolve(result);
      };
      const abort = () => finish();
      const timer = setTimeout(abort, 12_000);
      timer.unref();
      signal.addEventListener("abort", abort, { once: true });
      this.pending.set(id, { bindingId, request: { ...request, id }, finish });
    });
    if (!response || "unavailable" in response)
      throw new RuntimeServiceError("协调端未能确认当前历史查询。请保持连接后重新读取。", 503);
    return response.page;
  }
  resolve(bindingId: string, id: string, result: GroupHistoryResponse) {
    const pending = this.pending.get(id);
    if (pending?.bindingId !== bindingId) return false;
    pending.finish(result);
    return true;
  }
}

export async function remoteGroupHistory(
  store: RuntimeStorage,
  member: GroupMember,
  request: GroupHistoryRequest,
  lookup: (deliveryId: string) => Promise<GroupWorkerDelivery>,
): Promise<GroupHistoryResponse> {
  const remote = member.remote,
    delivery = store.groups.deliveryForExecution(request.executionId);
  if (
    !remote ||
    !delivery ||
    delivery.groupId !== member.groupId ||
    delivery.memberId !== member.id ||
    (delivery.conversationId ?? store.groups.member(member.id)?.conversationId) !== member.conversationId ||
    store.groups.memberBinding(member.id, member.conversationId)?.remote?.bindingId !== remote.bindingId ||
    !["dispatching", "active", "unknown"].includes(delivery.state) ||
    !delivery.toolContext?.history ||
    contextHash(delivery.toolContext) !== request.contextHash
  )
    return { unavailable: true };
  const proof = await lookup(delivery.id);
  if (
    proof.id !== delivery.id ||
    proof.bindingId !== remote.bindingId ||
    proof.dataId !== remote.dataId ||
    proof.coordinatorId !== remote.coordinatorId ||
    proof.groupId !== member.groupId ||
    proof.memberId !== member.id ||
    proof.agentId !== member.agentId ||
    proof.conversationId !== member.conversationId ||
    proof.executionId !== request.executionId ||
    proof.execution?.id !== request.executionId ||
    proof.execution.status !== "running" ||
    proof.execution.attempts !== request.attempt ||
    proof.contextHash !== request.contextHash ||
    !delivery.input ||
    proof.inputHash !== groupInputHash(delivery.input)
  )
    return { unavailable: true };
  return { page: groupHistoryPage(store, delivery, request.query) };
}
