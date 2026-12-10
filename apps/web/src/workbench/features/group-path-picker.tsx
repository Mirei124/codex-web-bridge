import { useCallback, useEffect, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { GroupMember, GroupPathReference } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { usePathMention } from "./path-references/mention";

export function useGroupPathPicker(
  bridge: DesktopBridge,
  instanceId?: string,
  groupId?: string,
  members: readonly GroupMember[] = [],
) {
  const [selection, setSelection] = useState<{ groupId: string; memberId: string; conversationId: string }>();
  const member =
    selection?.groupId === groupId
      ? members.find((entry) => entry.id === selection?.memberId && entry.conversationId === selection.conversationId)
      : undefined;
  const memberId = member?.id;
  const conversationId = member?.conversationId;
  const search = useCallback(
    async (query: string, current: () => boolean) => {
      if (!instanceId || !groupId || !memberId || !conversationId) return { entries: [] };
      const before = await bridge.state();
      if (before.status !== "ready" || before.instanceId !== instanceId || !current())
        throw Error("原群路径搜索已失效。");
      const result = await bridge.groupSearchPaths({ groupId, memberId, conversationId, query });
      const after = await bridge.state();
      if (
        after.status !== "ready" ||
        after.instanceId !== instanceId ||
        !current() ||
        result.scope.conversationId !== conversationId
      )
        throw Error("原群路径搜索已失效。");
      return {
        entries: result.entries.map(({ path, kind }) => ({
          memberId,
          conversationId,
          path,
          kind,
          scopeId: result.scope.scopeId,
        })),
        partial: result.partial,
      };
    },
    [bridge, conversationId, groupId, instanceId, memberId],
  );
  const picker = usePathMention<GroupPathReference>(groupId ? search : undefined);
  useEffect(() => {
    picker.close();
    setSelection(undefined);
  }, [groupId, instanceId]);
  return {
    ...picker,
    member,
    choose(value: GroupMember) {
      setSelection({ groupId: value.groupId, memberId: value.id, conversationId: value.conversationId });
    },
    close() {
      picker.close();
      setSelection(undefined);
    },
  };
}

export function GroupPathPicker({
  id,
  picker,
  members,
  memberName,
  mention,
  reference,
  close,
}: {
  id: string;
  picker: ReturnType<typeof useGroupPathPicker>;
  members: readonly GroupMember[];
  memberName(member: GroupMember): string;
  mention(member: GroupMember): void;
  reference(path: GroupPathReference): void;
  close(): void;
}) {
  const { match, member, state, list } = picker;
  if (!match) return null;
  const term = match.query.trim().toLocaleLowerCase();
  return (
    <div
      className="path-reference-results"
      id={id}
      ref={list}
      role="group"
      aria-label="群成员与文件路径"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
          const current = buttons.findIndex((item) => item === event.target);
          const next = buttons[current + (event.key === "ArrowDown" ? 1 : -1)];
          if (next) {
            event.preventDefault();
            next.focus();
          }
        }
      }}
    >
      <div role="group" aria-label="群成员">
        {members
          .filter((entry) => memberName(entry).toLocaleLowerCase().includes(term))
          .map((entry) => (
            <Button
              key={entry.id}
              htmlType="button"
              size="small"
              theme="outline"
              type="tertiary"
              onClick={() => mention(entry)}
            >
              @ {memberName(entry)}
            </Button>
          ))}
      </div>
      <div role="group" aria-label="按成员工作目录查找">
        {!member && <p>选择成员工作目录，再按文件或目录名称搜索。</p>}
        {members.map((entry) => (
          <Button
            key={entry.id}
            htmlType="button"
            size="small"
            theme="borderless"
            type="tertiary"
            aria-pressed={member?.id === entry.id}
            onClick={() => picker.choose(entry)}
          >
            查找 {memberName(entry)} 的目录
          </Button>
        ))}
        {member && (
          <div role="group" aria-label={`${memberName(member)} 的文件和目录`}>
            {state.loading && <p role="status">正在查找路径…</p>}
            {state.error && <p role="status">无法读取所选成员的工作目录。</p>}
            {!state.loading && !state.error && !state.entries.length && <p role="status">没有匹配路径。</p>}
            {state.entries
              .filter((entry) => entry.memberId === member.id && entry.conversationId === member.conversationId)
              .map((entry) => (
                <Button
                  key={entry.path}
                  htmlType="button"
                  size="small"
                  theme="outline"
                  type="tertiary"
                  onClick={() => reference(entry)}
                >
                  {entry.kind === "directory" ? "目录" : "文件"} · {entry.path}
                </Button>
              ))}
            {state.partial && <p role="status">仅显示部分路径，可以输入更具体的名称。</p>}
          </div>
        )}
      </div>
      <Button htmlType="button" size="small" theme="borderless" type="tertiary" onClick={close}>
        关闭候选
      </Button>
    </div>
  );
}
