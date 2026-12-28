import { Field } from "../components/ui/field";
import { Checkbox } from "../components/ui/checkbox";
import { ConfirmationDisclosure, ConfirmationSummary, Confirmation } from "../components/ui/confirmation";
import { FieldDescription } from "../components/ui/field-description";
import { NativeSelect } from "../components/ui/native-select";
import { useEffect, useId, useRef, useState } from "react";
import type {
  Agent,
  Group,
  GroupDelivery,
  GroupMember,
  GroupMembershipChange,
  RemoteDirectorySelection,
} from "@cwb/runtime-core";
import type { DesktopBridge, RemoteTarget } from "@cwb/desktop-contracts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { randomId } from "../random-id";
import { DirectoryPicker } from "./devices/directory-picker";
import { knownRejection, type DevicesClient } from "./devices/client";

interface SharedProps {
  group: Group;
  bridge: DesktopBridge;
  busy: boolean;
  run(action: () => Promise<void>): Promise<void>;
  reload(): Promise<void>;
}

export function AddLocalGroupMember({
  group,
  bridge,
  busy,
  run,
  reload,
  agents,
  members,
  defaultCwd,
}: SharedProps & {
  agents: readonly Agent[];
  members: readonly GroupMember[];
  defaultCwd: string;
}) {
  const id = useId();
  const [agent, setAgent] = useState("");
  const [alias, setAlias] = useState("");
  const [cwd, setCwd] = useState("");
  const [unknown, setUnknown] = useState(false);
  const candidates = agents.filter(
    (entry) => !entry.archived && !members.some((member) => !member.remote && member.agentId === entry.id),
  );
  return (
    <form
      className="grid min-w-0 gap-2 p-2"
      aria-label="添加本机群成员"
      onSubmit={(event) => {
        event.preventDefault();
        if (!(cwd || defaultCwd) || !candidates.some((entry) => entry.id === agent) || unknown) return;
        void run(async () => {
          try {
            await bridge.manageGroupMember({
              groupId: group.id,
              action: "add",
              expectedRevision: group.revision,
              id: randomId(),
              conversationId: randomId(),
              agentId: agent,
              cwd: cwd || defaultCwd,
              ...(alias.trim() ? { alias } : {}),
            });
          } catch (error) {
            if (!knownRejection(error)) setUnknown(true);
            throw error;
          }
          setAgent("");
          setAlias("");
          setCwd("");
          await reload();
        });
      }}
    >
      <Field>
        <Label htmlFor={`${id}-agent`}>本机 Agent</Label>
        <NativeSelect
          id={`${id}-agent`}
          value={agent}
          onChange={(event) => setAgent(event.target.value)}
          disabled={busy || unknown}
        >
          <option value="">选择本机 Agent</option>
          {candidates.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name ?? entry.id}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field>
        <Label htmlFor={`${id}-alias`}>群内别名</Label>
        <Input
          id={`${id}-alias`}
          maxLength={100}
          value={alias}
          disabled={busy || unknown}
          onChange={(event) => setAlias(event.target.value)}
        />
      </Field>
      <Button
        type="button"
        variant="outline"

        disabled={busy || unknown}
        onClick={() =>
          void run(async () => {
            const value = await bridge.chooseDirectory();
            if (value) setCwd(value);
          })
        }
      >
        选择成员目录
      </Button>
      {(cwd || defaultCwd) && <p>{cwd || defaultCwd}</p>}
      <Button type="submit" disabled={busy || unknown || !agent || !(cwd || defaultCwd)}>
        确认添加本机成员
      </Button>
      {unknown && (
        <Button
          type="button"
          variant="outline"

          onClick={() =>
            void run(async () => {
              await reload();
              setUnknown(false);
            })
          }
        >
          核对当前成员
        </Button>
      )}
    </form>
  );
}

export function ManageGroupMember({
  group,
  bridge,
  busy,
  run,
  reload,
  member,
  displayName,
  devices,
  target,
  deliveries,
}: SharedProps & {
  member: GroupMember;
  displayName: string;
  devices: DevicesClient;
  target?: RemoteTarget;
  deliveries: readonly GroupDelivery[];
}) {
  const id = useId();
  const submitButton = useRef<HTMLButtonElement>(null);
  const restoreSubmit = useRef(false);
  useEffect(() => {
    if (busy || !restoreSubmit.current) return;
    restoreSubmit.current = false;
    const button = submitButton.current;
    if (
      button &&
      button.ownerDocument.activeElement === button.ownerDocument.body &&
      !button.disabled &&
      button.getClientRects().length
    )
      button.focus({ preventScroll: true });
  }, [busy]);
  const profile = { alias: member.alias ?? displayName, duty: member.duty ?? "", paused: !!member.paused };
  const [draft, setDraft] = useState<typeof profile & { revision: number }>();
  const { alias, duty, paused, revision: baseline } = draft ?? { ...profile, revision: group.revision };
  const updateDraft = (patch: Partial<typeof profile>) => {
    setDraft((previous) => {
      const next = { ...(previous ?? { ...profile, revision: group.revision }), ...patch };
      return next.alias === profile.alias && next.duty === profile.duty && next.paused === profile.paused
        ? undefined
        : next;
    });
  };
  const [confirm, setConfirm] = useState<"move" | "remove">();
  const [confirmationRevision, setConfirmationRevision] = useState(group.revision);
  const [plans, setPlans] = useState<string[]>();
  const [picker, setPicker] = useState(false);
  const [selection, setSelection] = useState<RemoteDirectorySelection>();
  const [cwd, setCwd] = useState("");
  const [unknown, setUnknown] = useState(false);
  const base = { expectedRevision: group.revision, memberId: member.id };
  const send = (input: GroupMembershipChange) =>
    void run(async () => {
      try {
        const result = await bridge.manageGroupMember({ ...input, groupId: group.id });
        if (input.action === "edit")
          setDraft((previous) => previous && { ...previous, revision: result.group.revision });
      } catch (error) {
        if (!knownRejection(error)) setUnknown(true);
        throw error;
      }
      setConfirm(undefined);
      setCwd("");
      setSelection(undefined);
      await reload();
      if (input.action === "edit") setDraft(undefined);
    });
  const locked = busy || unknown || !!member.pendingMove;
  const unfinished = deliveries.filter(
    (delivery) =>
      delivery.memberId === member.id &&
      (!delivery.conversationId || delivery.conversationId === member.conversationId) &&
      ["pending", "dispatching", "active", "unknown"].includes(delivery.state),
  );
  const inspectPlans = () =>
    void run(async () => {
      const value =
        member.remote && target
          ? await devices.workspaceRead(target.hostId, () => devices.bridge.remoteCronSnapshot(target))
          : !member.remote
            ? await bridge.cronSnapshot()
            : undefined;
      setPlans(
        value?.plans
          .filter((plan) => plan.action.payload.conversationId === member.conversationId)
          .map((plan) => plan.name),
      );
    });
  return (
    <ConfirmationDisclosure>
      <ConfirmationSummary>管理 {member.alias ?? displayName}</ConfirmationSummary>
      <div className="grid min-w-0 gap-2 p-2">
        <FieldDescription>成员 ID · {member.id}</FieldDescription>
        <form
          className="grid min-w-0 gap-2"
          aria-label="群成员资料"
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked) {
              restoreSubmit.current = event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement);
              send({ action: "edit", ...base, expectedRevision: baseline, alias, duty, paused });
            }
          }}
        >
          <Field>
            <Label htmlFor={`${id}-alias`}>群内别名</Label>
            <Input
              id={`${id}-alias`}
              required
              maxLength={100}
              value={alias}
              disabled={locked}
              onChange={(event) => updateDraft({ alias: event.target.value })}
            />
          </Field>
          <Field>
            <Label htmlFor={`${id}-duty`}>群内职责</Label>
            <Input
              id={`${id}-duty`}
              maxLength={400}
              value={duty}
              disabled={locked}
              onChange={(event) => updateDraft({ duty: event.target.value })}
            />
          </Field>
          <div className="relative flex items-center gap-2">
            <Checkbox
              id={`${id}-paused`}
              checked={paused}
              disabled={locked}
              onCheckedChange={(checked) => updateDraft({ paused: checked === true })}
            />
            <Label htmlFor={`${id}-paused`}>暂停成员接收本群分派</Label>
          </div>
          <Button ref={submitButton} type="submit" size="sm" disabled={locked}>
            保存成员资料
          </Button>
          {baseline !== group.revision && (
            <p role="status">
              群成员设置有变化，当前名称为 {member.alias ?? displayName}。
              <Button
                type="button"
                variant="ghost"

                disabled={locked}
                onClick={() => setDraft((previous) => previous && { ...previous, revision: group.revision })}
              >
                已核对，保留我的编辑
              </Button>
            </p>
          )}
        </form>
        <p>{member.cwd ?? member.remote?.cwd}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"

          disabled={locked || (!!member.remote && !target)}
          onClick={() => {
            setConfirmationRevision(group.revision);
            if (target) setPicker(true);
            else
              void run(async () => {
                const selected = await bridge.chooseDirectory();
                if (selected) {
                  setCwd(selected);
                  setConfirm("move");
                }
              });
          }}
        >
          更换成员目录
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"

          disabled={locked}
          onClick={() => {
            setConfirmationRevision(group.revision);
            setConfirm("remove");
          }}
        >
          移出群
        </Button>
        {picker && target && (
          <DirectoryPicker
            client={devices}
            target={target}
            onClose={() => setPicker(false)}
            onSelect={(value) => {
              setSelection(value);
              setCwd(value.path);
              setPicker(false);
              setConfirm("move");
            }}
          />
        )}
        {confirm && (
          <Confirmation aria-label={confirm === "move" ? "确认更换成员目录" : "确认移出成员"}>
            {confirm === "move" ? (
              <>
                <p>新分派将使用 {cwd}。已有分派留在原目录，原成员会话的计划将暂停。</p>
                {!!plans?.length && <p>换目录后，可在群里请该成员按名称复制原计划。Bash 副本需要重新批准。</p>}
              </>
            ) : (
              <p>未入队分派将撤销。已入队的任务在原会话收尾，原成员会话的计划将暂停。</p>
            )}
            {!!unfinished.length && (
              <ul>
                {unfinished.map((delivery) => (
                  <li key={delivery.id}>原分派 · {delivery.triggerMessageId}</li>
                ))}
              </ul>
            )}
            <Button
              type="button"
              variant="ghost"

              disabled={busy || (!!member.remote && !target)}
              onClick={inspectPlans}
            >
              核对原会话计划
            </Button>
            {plans &&
              (plans.length ? (
                <ul>
                  {plans.map((plan, index) => (
                    <li key={index}>原计划 · {plan}</li>
                  ))}
                </ul>
              ) : (
                <p>原会话没有计划。</p>
              ))}
            <Button
              type="button"
              variant={confirm === "remove" ? "destructive" : "default"}
              disabled={locked}
              onClick={() => {
                if (confirm === "remove") send({ action: "remove", ...base, expectedRevision: confirmationRevision });
                else if (!member.remote || (selection && target?.instanceId === selection.instanceId))
                  send({
                    action: "move",
                    ...base,
                    expectedRevision: confirmationRevision,
                    conversationId: randomId(),
                    ...(selection ? { selectionId: selection.selectionId, instanceId: selection.instanceId } : { cwd }),
                  });
              }}
            >
              {confirm === "move" ? "确认更换目录" : "确认移出群"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setConfirm(undefined)}>
              取消
            </Button>
          </Confirmation>
        )}
        {(unknown || member.pendingMove) && (
          <Button
            type="button"
            variant="outline"

            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (member.remote) await bridge.reconcileRemoteGroupMember({ groupId: group.id, memberId: member.id });
                await reload();
                setUnknown(false);
                setConfirm(undefined);
              })
            }
          >
            核对原成员操作
          </Button>
        )}
      </div>
    </ConfirmationDisclosure>
  );
}
