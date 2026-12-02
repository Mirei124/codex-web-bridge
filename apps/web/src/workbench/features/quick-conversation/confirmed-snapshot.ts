import { useEffect, useMemo } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { QuickConversationClient } from "./client";

/** Bridge the gap between an accepted queue receipt and the next authoritative snapshot. */
export function useConfirmedQuickStarts(
  snapshot: RuntimeSnapshot,
  client: QuickConversationClient,
  confirmed: ReturnType<QuickConversationClient["getState"]>["confirmed"],
): RuntimeSnapshot;
export function useConfirmedQuickStarts(
  snapshot: RuntimeSnapshot | undefined,
  client: QuickConversationClient,
  confirmed: ReturnType<QuickConversationClient["getState"]>["confirmed"],
): RuntimeSnapshot | undefined;
export function useConfirmedQuickStarts(
  snapshot: RuntimeSnapshot | undefined,
  client: QuickConversationClient,
  confirmed: ReturnType<QuickConversationClient["getState"]>["confirmed"],
) {
  useEffect(() => client.observe(snapshot), [client, snapshot, confirmed]);
  return useMemo(() => {
    if (!snapshot || !confirmed.size) return snapshot;
    const existing = new Set(snapshot.conversations.map((item) => item.id));
    const missing = [...confirmed.values()].filter(({ conversation }) => !existing.has(conversation.id));
    if (!missing.length) return snapshot;
    const executionIds = new Set(snapshot.executions.map((item) => item.id));
    return {
      ...snapshot,
      conversations: [...snapshot.conversations, ...missing.map(({ conversation }) => conversation)],
      executions: [
        ...snapshot.executions,
        ...missing.map(({ execution }) => execution).filter(({ id }) => !executionIds.has(id)),
      ],
    };
  }, [snapshot, confirmed]);
}
