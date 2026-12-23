import { Field, FieldContent } from "../components/ui/field";
import { FieldDescription } from "../components/ui/field-description";
import { NativeSelect } from "../components/ui/native-select";
import { randomId } from "../random-id";
import { useId, useState, useSyncExternalStore } from "react";
import type { RemoteDirectorySelection } from "@cwb/runtime-core";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { DirectoryPicker } from "./devices/directory-picker";
import { knownRejection, type DevicesClient } from "./devices/client";
export interface GroupRemoteDraft {
  id: string;
  conversationId: string;
  hostId: string;
  agentId: string;
  alias?: string;
  selection?: RemoteDirectorySelection;
  unknown?: boolean;
}
export const freshRemoteDraft = (): GroupRemoteDraft => ({
  id: randomId(),
  conversationId: randomId(),
  hostId: "",
  agentId: "",
});
export function GroupRemoteMember({
  groupId,
  bridge,
  devices,
  value,
  onChange,
  run,
  onDone,
  busy,
  onDevices,
}: {
  groupId: string;
  bridge: DesktopBridge;
  devices: DevicesClient;
  value: GroupRemoteDraft;
  onChange: (value: GroupRemoteDraft) => void;
  run: (action: () => Promise<void>) => Promise<void>;
  onDone: () => Promise<void>;
  busy: boolean;
  onDevices: (hostId?: string) => void;
}) {
  const fieldId = useId();
  const state = useSyncExternalStore(devices.subscribe, devices.getSnapshot),
    [picker, setPicker] = useState(false),
    [notice, setNotice] = useState<string>();
  const remote = state.states[value.hostId],
    target =
      remote?.phase === "connected" && remote.runtime
        ? { hostId: value.hostId, instanceId: remote.runtime.instanceId }
        : undefined,
    workspace = state.workspaces[value.hostId],
    usable = target && workspace?.target.instanceId === target.instanceId;
  const archived = !!usable && workspace.snapshot.agents.find((agent) => agent.id === value.agentId)?.archived;
  const inspect = () =>
    run(async () => {
      const remote = await devices.inspect(value.hostId);
      if (remote?.phase === "connected" && remote.runtime) {
        const current = { hostId: value.hostId, instanceId: remote.runtime.instanceId };
        await devices.refresh(current);
        if (!value.selection) {
          const selection = await devices
            .workspaceRead(current.hostId, async () => {
              const defaults = await devices.bridge.remoteWorkbenchPreferences(current);
              return defaults.preferences.defaultCwd
                ? devices.bridge.selectRemoteDirectory({ ...current, path: defaults.preferences.defaultCwd })
                : undefined;
            })
            .catch(() => undefined);
          if (selection) onChange({ ...value, selection });
        }
      } else setNotice("设备未连接，请到设备页显式连接；不会自动认证或启动。");
    });
  return (
    <section className="grid min-w-0 gap-2 p-2">
      <h3>添加远端成员</h3>
      <FieldDescription>成员固定使用所选设备、Agent和专用群会话，不复用私聊。</FieldDescription>
      <form
        className="grid min-w-0 gap-2"
        aria-label="添加远端群成员"
        onSubmit={(event) => {
          event.preventDefault();
          if (!value.selection || !target || value.unknown || archived) return;
          const intent = {
            groupId,
            id: value.id,
            hostId: value.hostId,
            instanceId: value.selection.instanceId,
            agentId: value.agentId,
            conversationId: value.conversationId,
            selectionId: value.selection.selectionId,
            ...(value.alias?.trim() ? { alias: value.alias.trim() } : {}),
          };
          void run(async () => {
            let result;
            try {
              result = await bridge.addRemoteGroupMember(intent);
            } catch (error) {
              if (!knownRejection(error)) onChange({ ...value, unknown: true });
              throw error;
            }
            if (result.remote?.state === "ready") {
              onChange(freshRemoteDraft());
              setNotice("远端成员已确认，后续消息可显式@。");
              await onDone();
            } else {
              onChange({ ...value, unknown: result.remote?.state !== "rejected" });
              setNotice(result.remote?.error ?? "成员绑定尚待核对，不会重建或重发。");
              await onDone();
            }
          });
        }}
      >
        <fieldset className="grid min-w-0 gap-2" disabled={busy || !!value.unknown}>
          <legend>执行设备与成员</legend>
          <Field>
            <Label htmlFor={`${fieldId}-group-remote-host`}>远端设备</Label>
            <NativeSelect
              id={`${fieldId}-group-remote-host`}
              required
              value={value.hostId}
              onChange={(event) => {
                onChange({ ...freshRemoteDraft(), hostId: event.target.value });
                setNotice(undefined);
              }}
            >
              <option value="">选择已登记设备</option>
              {state.hosts.map((host) => (
                <option key={host.id} value={host.id}>
                  {host.name} · {state.states[host.id]?.phase === "connected" ? "已连接" : "未连接或待核对"}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Button
            type="button"
            variant="outline"

            disabled={!value.hostId}
            onClick={() => void inspect()}
          >
            读取设备状态与 Agent
          </Button>
          <Button
            type="button"
            variant="ghost"

            onClick={() => onDevices(value.hostId || undefined)}
          >
            到设备页连接
          </Button>
          <Field>
            <Label htmlFor={`${fieldId}-group-remote-agent`}>远端 Agent</Label>
            <NativeSelect
              id={`${fieldId}-group-remote-agent`}
              required
              disabled={!usable}
              value={value.agentId}
              onChange={(event) =>
                onChange({
                  ...value,
                  id: randomId(),
                  conversationId: randomId(),
                  agentId: event.target.value,
                })
              }
            >
              <option value="">读取后选择 Agent</option>
              {archived && (
                <option value={value.agentId} disabled>
                  {workspace.snapshot.agents.find((agent) => agent.id === value.agentId)?.name ?? value.agentId} ·
                  已归档
                </option>
              )}
              {usable &&
                workspace.snapshot.agents
                  .filter((agent) => !agent.archived)
                  .map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name ?? agent.id} · {agent.engine}
                    </option>
                  ))}
            </NativeSelect>
          </Field>
          <Field>
            <Label htmlFor={`${fieldId}-group-remote-alias`}>远端群内别名</Label>
            <Input
              id={`${fieldId}-group-remote-alias`}
              value={value.alias ?? ""}
              maxLength={100}
              onChange={(event) => onChange({ ...value, alias: event.target.value })}
            />
          </Field>
          <Field>
            <Label htmlFor={`${fieldId}-group-remote-directory`}>远端工作目录</Label>
            <FieldContent>
              <Input id={`${fieldId}-group-remote-directory`} readOnly required value={value.selection?.path ?? ""} />
              <Button type="button" variant="outline" disabled={!usable} onClick={() => setPicker(true)}>
                选择远端目录
              </Button>
            </FieldContent>
          </Field>
        </fieldset>
        {archived && <p role="status">所选 Agent 已归档，请改选其他 Agent。</p>}
        <Button
          type="submit"
          disabled={
            busy ||
            !!value.unknown ||
            !value.agentId ||
            archived ||
            !value.selection ||
            !target ||
            value.selection.instanceId !== target.instanceId
          }
        >
          确认添加远端成员
        </Button>
      </form>
      {value.unknown && (
        <div role="status">
          <p>添加结果未确认，保留原成员身份。先显式连接原设备，再只读核对；不会再次创建。</p>
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const member = await bridge.reconcileRemoteGroupMember({ groupId, memberId: value.id });
                if (member.remote?.state === "ready") {
                  onChange(freshRemoteDraft());
                  setNotice("已找到原成员绑定，没有重新创建。");
                } else if (member.remote?.state === "rejected") {
                  onChange({ ...value, unknown: false });
                  setNotice(member.remote.error ?? "原请求明确未接受，可以重新选择。");
                } else setNotice(member.remote?.error ?? "绑定仍未确认，请检查原设备连接。");
                await onDone();
              })
            }
          >
            核对原成员绑定
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDevices(value.hostId)}>
            到原设备检查连接
          </Button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {picker && target && (
        <DirectoryPicker
          key={target.hostId + target.instanceId}
          client={devices}
          target={target}
          onClose={() => setPicker(false)}
          onSelect={(selection) => {
            onChange({ ...value, selection });
            setPicker(false);
          }}
        />
      )}
    </section>
  );
}
