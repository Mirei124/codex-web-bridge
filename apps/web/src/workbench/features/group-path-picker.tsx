import { useEffect, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { GroupMember, GroupPathReference } from "@cwb/runtime-core";

export function useGroupPathPicker(
  bridge: DesktopBridge,
  instanceId: string | undefined,
  groupId: string,
  members: readonly GroupMember[],
  query?: string,
) {
  const [selected, choose] = useState<string>();
  const member = members.find((entry) => entry.id === selected);
  const memberId = member?.id;
  const conversationId = member?.conversationId;
  const source = member?.remote?.instanceId;
  const key = JSON.stringify([instanceId, groupId, memberId, conversationId, source, query]);
  const [result, setResult] = useState<{
    key: string;
    entries: GroupPathReference[];
    partial?: boolean;
    error?: boolean;
  }>();
  useEffect(() => {
    if (!instanceId || query === undefined || !memberId || !conversationId) return;
    let current = true;
    const timer = setTimeout(() => {
      void (async () => {
        const before = await bridge.state();
        if (!current) return;
        if (before.status !== "ready" || before.instanceId !== instanceId) throw Error("原群已变化。");
        const reply = await bridge.groupSearchPaths({ groupId, memberId, conversationId, query });
        const after = await bridge.state();
        if (!current) return;
        if (
          after.status !== "ready" ||
          after.instanceId !== instanceId ||
          reply.scope.conversationId !== conversationId
        )
          throw Error("原群路径搜索已失效。");
        setResult({
          key,
          entries: reply.entries.map(({ path, kind }) => ({
            memberId,
            conversationId,
            path,
            kind,
            scopeId: reply.scope.scopeId,
          })),
          partial: reply.partial,
        });
      })().catch(() => {
        if (current) setResult({ key, entries: [], error: true });
      });
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [bridge, instanceId, groupId, memberId, conversationId, query, key]);
  const matched = query !== undefined && result?.key === key ? result : undefined;
  return {
    choose,
    member,
    entries: matched?.entries ?? [],
    loading: !!memberId && query !== undefined && !matched,
    partial: matched?.partial,
    error: matched?.error,
  };
}
