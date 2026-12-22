import { useEffect, useId, useState } from "react";
import type { WorkspaceTarget } from "@cwb/desktop-contracts";
import type { GroupPathReference, GroupPathTarget, WorkspaceScope } from "@cwb/runtime-core";
import { NativeSelect } from "../../components/ui/native-select";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { Button } from "../../components/ui/button";
import type { GroupsClient } from "../groups-client";

export interface GroupReferenceWorkspace {
  groups: GroupsClient;
  instanceId: string;
  current(): boolean;
}

export function GroupTreeReferenceChoice({
  owner,
  target,
  scope,
  entry,
  added,
}: {
  owner: GroupReferenceWorkspace;
  target: WorkspaceTarget;
  scope: WorkspaceScope;
  entry: Pick<GroupPathReference, "kind" | "path">;
  added(candidate: GroupPathTarget): void;
}) {
  const [opened, setOpened] = useState(false);
  const [targets, setTargets] = useState<GroupPathTarget[]>();
  const [choice, setChoice] = useState("");
  const [error, setError] = useState(false);
  const selectId = useId();
  const { groups, instanceId } = owner;
  const hostId = target.remote?.hostId;
  const workerId = target.remote?.instanceId;
  useEffect(() => {
    if (!opened) return;
    let alive = true;
    void (async () => {
      try {
        const before = await groups.bridge.state();
        if (before.status !== "ready" || before.instanceId !== instanceId) throw Error();
        const result = await groups.bridge.groupPathTargets(
          hostId && workerId ? { remote: { hostId, instanceId: workerId } } : {},
        );
        const after = await groups.bridge.state();
        if (after.status !== "ready" || after.instanceId !== instanceId) throw Error();
        if (alive) setTargets(result);
      } catch {
        if (alive) setError(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [opened, groups, instanceId, hostId, workerId]);
  const key = (value: GroupPathTarget) => JSON.stringify([value.groupId, value.memberId, value.conversationId]);
  const candidate = targets?.length === 1 ? targets[0] : targets?.find((value) => key(value) === choice);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 py-2 wrap-anywhere" role="group" aria-label="添加路径到群草稿">
      {!opened ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpened(true)}>
          加入群草稿
        </Button>
      ) : (
        <>
          {!targets && !error && <FieldDescription role="status">正在读取同设备群成员。</FieldDescription>}
          {error && <FormError>路径未加入，请核对来源与草稿。</FormError>}
          {targets?.length === 0 && <p>此设备暂无可用的群成员。</p>}
          {targets && targets.length > 1 ? (
            <>
              <Label htmlFor={selectId}>同设备群与成员</Label>
              <NativeSelect id={selectId} value={choice} onChange={(event) => setChoice(event.target.value)}>
                <option value="">请选择群与成员</option>
                {targets.map((value) => (
                  <option key={key(value)} value={key(value)}>
                    {value.groupName} · {value.memberName}
                  </option>
                ))}
              </NativeSelect>
            </>
          ) : (
            candidate && (
              <p>
                {candidate.groupName} · {candidate.memberName}
              </p>
            )
          )}
          {candidate && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (
                  !owner.current() ||
                  !groups.addPath(instanceId, candidate.groupId, {
                    ...entry,
                    memberId: candidate.memberId,
                    conversationId: candidate.conversationId,
                    sourceConversationId: scope.conversationId,
                    scopeId: scope.scopeId,
                    ...(hostId && workerId ? { sourceHostId: hostId, sourceInstanceId: workerId } : {}),
                  })
                )
                  setError(true);
                else added(candidate);
              }}
            >
              添加路径到群
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"

            onClick={() => {
              setOpened(false);
              setError(false);
              setTargets(undefined);
              setChoice("");
            }}
          >
            取消加入群
          </Button>
        </>
      )}
    </div>
  );
}
