import { useEffect, useId, useRef, useState } from "react";
import type { DesktopBridge, RemoteTarget, RuntimeSnapshot } from "@cwb/desktop-contracts";
import { groupAliasKey, type Agent, type CreateGroupInput, type RemoteDirectorySelection } from "@cwb/runtime-core";
import { WindowScrollableDialog, DialogFooter } from "../components/ui/dialog";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Field, FieldContent } from "../components/ui/field";
import { FieldDescription } from "../components/ui/field-description";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { NativeSelect } from "../components/ui/native-select";
import { FormError } from "../components/ui/status";
import { randomId } from "../random-id";
import { errorMessage } from "../client";
import { AgentAvatar, useAvatarUpload } from "./agent-profile";
import { GroupSidebarAvatar } from "./group-sidebar";
import { DirectoryPicker } from "./devices/directory-picker";
import { knownRejection, type DevicesClient } from "./devices/client";
import { recentConversations } from "../navigation/conversation-status";
import { creationProof } from "./groups-client";

export interface GroupCreateMember {
  id: string;
  conversationId: string;
  agent: Agent;
  alias: string;
  cwd: string;
  device: string;
  remote?: RemoteTarget;
  selection?: RemoteDirectorySelection;
}

export interface GroupCreateDraft {
  id: string;
  name?: string;
  avatar: string | null;
  assistant?: string;
  members: GroupCreateMember[];
}

interface DeviceChoices {
  key: string;
  name: string;
  source?: RuntimeSnapshot;
  remote?: RemoteTarget;
  status?: string;
}

const memberKey = (agentId: string, remote?: RemoteTarget) =>
  JSON.stringify([remote?.hostId, remote?.instanceId, agentId]);
const displayName = ({ name, id }: Agent) => name?.trim() || id;
const newDraft = (): GroupCreateDraft => ({ id: randomId(), avatar: null, members: [] });
const draftName = (members: GroupCreateMember[]) => {
  const labels = members.map(({ agent }) => displayName(agent));
  return (
    labels.length <= 3 ? labels.join("、") || "新群聊" : `${labels.slice(0, 2).join("、")}等${labels.length}人`
  ).slice(0, 200);
};
const initialAlias = (agent: Agent, picks: GroupCreateMember[]) => {
  const label = displayName(agent).slice(0, 100);
  const used = new Set(picks.map(({ alias }) => groupAliasKey(alias)));
  let alias = label;
  for (let number = 2; used.has(groupAliasKey(alias)); number++) {
    const suffix = ` (${number})`;
    alias = label.slice(0, 100 - suffix.length) + suffix;
  }
  return alias;
};

export function GroupCreateDialog({
  bridge,
  devices,
  deviceState,
  snapshot,
  owner,
  instanceId,
  ready,
  defaultCwd,
  open,
  onClose,
  onClosed,
  onCreated,
}: {
  bridge: DesktopBridge;
  devices: DevicesClient;
  deviceState: ReturnType<DevicesClient["getSnapshot"]>;
  snapshot?: RuntimeSnapshot;
  owner: Document;
  instanceId: string;
  ready: boolean;
  defaultCwd: string;
  open: boolean;
  onClose(): void;
  onClosed(): void;
  onCreated(id: string): void | Promise<void>;
}) {
  const id = useId();
  const [step, setStep] = useState<1 | 2>(1);
  const [draft, setDraft] = useState<GroupCreateDraft>(newDraft);
  const [query, setQuery] = useState("");
  const [picker, setPicker] = useState<{ member: GroupCreateMember; invoker: HTMLElement }>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();
  const search = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const upload = useAvatarUpload({
    selected: !!draft.avatar,
    onBusy: () => {},
    onChange: (avatar) => setDraft((value) => ({ ...value, avatar })),
  });
  const members = [...draft.members.filter(({ remote }) => !remote), ...draft.members.filter(({ remote }) => remote)];
  const name = draft.name ?? draftName(members);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState<CreateGroupInput>();
  const locked = busy || !!unknown;
  const mutating = useRef(false);
  const attempted = useRef(false);
  const acknowledged = useRef(false);
  const catalogue: DeviceChoices[] = [
    { key: "primary", name: "主 Server", source: snapshot },
    ...deviceState.hosts.map((host): DeviceChoices => {
      const state = deviceState.states[host.id];
      if (state?.phase !== "connected" || !state.runtime) return { key: host.id, name: host.name, status: "未连接" };
      const remote = { hostId: host.id, instanceId: state.runtime.instanceId };
      const workspace = deviceState.workspaces[host.id];
      const source = workspace?.target.instanceId === remote.instanceId ? workspace.snapshot : undefined;
      return { key: host.id, name: host.name, remote, source, status: source ? undefined : "Agent 清单尚未读取" };
    }),
  ];
  const hostKey = JSON.stringify(deviceState.hosts.map(({ id }) => id));
  const catalogueRead = useRef(0);
  const readDevices = async () => {
    if (!ready) return;
    const ticket = ++catalogueRead.current;
    setReading(true);
    setError(undefined);
    const current = () => live.current && ticket === catalogueRead.current && devices.sources.owner === instanceId;
    try {
      const outcomes = await Promise.allSettled(
        deviceState.hosts.map(async ({ id: hostId }) => {
          const state = await devices.inspectWhenIdle(hostId, current);
          if (current() && state?.phase === "connected" && state.runtime)
            await devices.refreshPendingSnapshot({ hostId, instanceId: state.runtime.instanceId }, true);
        }),
      );
      if (current() && outcomes.some((value) => value.status === "rejected"))
        setError("部分设备的 Agent 清单未读取，可重新读取。");
    } finally {
      if (current()) setReading(false);
    }
  };
  const live = useRef(false);
  useEffect(() => {
    live.current = open;
    if (open) void readDevices();
    else setReading(false);
    return () => {
      ++catalogueRead.current;
      live.current = false;
    };
  }, [open, hostKey]);
  const update = (member: GroupCreateMember, patch: Partial<GroupCreateMember>) =>
    setDraft((current) => ({
      ...current,
      members: current.members.map((value) => (value.id === member.id ? { ...value, ...patch } : value)),
    }));
  const remove = (id: string) =>
    setDraft((current) => ({
      ...current,
      assistant: current.assistant === id ? undefined : current.assistant,
      members: current.members.filter((item) => item.id !== id),
    }));
  const select = (agent: Agent, device: DeviceChoices) => {
    const key = memberKey(agent.id, device.remote);
    const pick = draft.members.find((item) => memberKey(item.agent.id, item.remote) === key);
    if (pick) remove(pick.id);
    else
      setDraft((current) => ({
        ...current,
        members: [
          ...current.members,
          {
            id: randomId(),
            conversationId: randomId(),
            agent,
            alias: initialAlias(agent, current.members),
            cwd:
              recentConversations(
                device.source?.conversations.filter((value) => value.agentId === agent.id && !value.purpose) ?? [],
              )[0]?.cwd ?? (device.remote ? "" : defaultCwd),
            device: device.name,
            remote: device.remote,
          },
        ],
      }));
  };
  const updateDirectory = (member: GroupCreateMember, patch: Pick<GroupCreateMember, "cwd" | "selection">) => {
    if (!member.remote || member.cwd === patch.cwd || !attempted.current) {
      update(member, patch);
      return;
    }
    const id = randomId();
    setDraft((value) => ({
      ...value,
      assistant: value.assistant === member.id ? id : value.assistant,
      members: value.members.map((entry) =>
        entry.id === member.id ? { ...entry, ...patch, id, conversationId: randomId() } : entry,
      ),
    }));
  };
  const pickLocal = async (member: GroupCreateMember) => {
    try {
      const cwd = await bridge.chooseDirectory();
      if (cwd && live.current && devices.sources.owner === instanceId) updateDirectory(member, { cwd });
    } catch (failure) {
      if (live.current) setError(errorMessage(failure, "未能选择成员目录。"));
    }
  };
  const memberAvailable = ({ agent, remote }: GroupCreateMember) =>
    catalogue.some(
      (device) =>
        memberKey(agent.id, device.remote) === memberKey(agent.id, remote) &&
        device.source?.agents.some((entry) => entry.id === agent.id && !entry.archived),
    );
  const fillDefaults = async () => {
    const targets = new Map(
      members
        .filter((member) => member.remote && !member.cwd)
        .map((member) => [JSON.stringify(member.remote), member.remote!]),
    );
    const values = await Promise.allSettled(
      [...targets].map(
        async ([key, target]) =>
          [
            key,
            await devices.workspaceRead(target.hostId, async () => {
              const scope = devices.sources.capture(target);
              const value = await bridge.remoteWorkbenchPreferences(target);
              devices.sources.assert(scope, true);
              return value.preferences.defaultCwd;
            }),
          ] as const,
      ),
    );
    if (!live.current || devices.sources.owner !== instanceId) return;
    const defaults = new Map(values.flatMap((value) => (value.status === "fulfilled" ? [value.value] : [])));
    setDraft((draft) => ({
      ...draft,
      members: draft.members.map((member) =>
        member.cwd
          ? member
          : { ...member, cwd: (member.remote ? defaults.get(JSON.stringify(member.remote)) : defaultCwd) ?? "" },
      ),
    }));
  };
  const prove = async (intent: CreateGroupInput) => {
    const [proof, workspace, profile] = await Promise.all([
      bridge.groupSnapshot(intent.id),
      intent.members.length ? bridge.snapshot() : Promise.resolve(undefined),
      intent.avatar ? bridge.groupProfile(intent.id) : Promise.resolve(undefined),
    ]);
    creationProof(proof, intent, workspace?.conversations ?? []);
    if (intent.avatar && (profile?.avatar !== intent.avatar || profile?.lastRequestId !== intent.id))
      throw Error("原群头像无法核对，请重新读取。");
    if (!live.current || devices.sources.owner !== instanceId) return;
    await onCreated(intent.id);
    setUnknown(undefined);
    acknowledged.current = false;
    setDraft(newDraft());
    setStep(1);
  };
  const checkOriginal = async (intent: CreateGroupInput) => {
    try {
      await prove(intent);
    } catch (failure) {
      if (!live.current) return;
      if (!acknowledged.current && (failure as { statusCode?: number }).statusCode === 404) {
        setUnknown(undefined);
        setError("尚未找到原群聊。请检查设备和目录后重新创建。");
      } else setError("无法核对原群聊。请检查主服务连接后重新读取。");
    }
  };
  const submit = async () => {
    if (mutating.current || !ready || unknown) return;
    mutating.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const ensureCurrent = () => {
        if (!live.current || devices.sources.owner !== instanceId) throw Error("主服务已切换，未发送原建群请求。");
      };
      const locals: CreateGroupInput["members"][number][] = [];
      const remotes: NonNullable<CreateGroupInput["remoteMembers"]>[number][] = [];
      for (const member of members) {
        if (!memberAvailable(member) || !member.cwd) throw Error("请核对每位成员的设备和工作目录。");
        const fields = {
          id: member.id,
          agentId: member.agent.id,
          conversationId: member.conversationId,
          alias: member.alias.trim(),
        };
        if (member.remote) {
          const target = member.remote;
          const scope = devices.sources.capture(target);
          const selection = await devices.workspaceRead(target.hostId, () =>
            bridge.selectRemoteDirectory({ ...target, path: member.cwd }),
          );
          devices.sources.assert(scope, true);
          if (selection.hostId !== target.hostId || selection.instanceId !== target.instanceId)
            throw Error("目录回执不属于原设备实例。");
          remotes.push({ ...fields, ...target, cwd: selection.path, selectionId: selection.selectionId });
        } else {
          let cwd = member.cwd;
          if (cwd !== defaultCwd) {
            const selected = await bridge.selectPrimarySource({ purpose: "cwd", path: cwd });
            if (selected.instanceId !== instanceId || selected.purpose !== "cwd") throw Error("目录回执不属于主服务。");
            cwd = selected.path;
          }
          locals.push({ ...fields, cwd });
        }
        ensureCurrent();
      }
      const intent: CreateGroupInput = {
        id: draft.id,
        name: name.trim(),
        members: locals,
        remoteMembers: remotes,
        ...(draft.assistant ? { assistantMemberId: draft.assistant } : {}),
        ...(draft.avatar ? { avatar: draft.avatar } : {}),
      };
      ensureCurrent();
      attempted.current = true;
      try {
        await bridge.createGroup(intent);
      } catch (failure) {
        const status = (failure as { statusCode?: number }).statusCode;
        if (!knownRejection(failure) || status === 423) {
          setUnknown(intent);
          if (status !== 423) await checkOriginal(intent);
          else setError("原建群请求仍在处理，请稍后核对。");
          return;
        }
        throw failure;
      }
      acknowledged.current = true;
      setUnknown(intent);
      try {
        await prove(intent);
      } catch {
        if (live.current) setError("未能读取已提交的群聊。请核对原群创建结果。");
      }
    } catch (failure) {
      if (live.current) {
        const message = errorMessage(failure, "");
        setError(
          /[\u3400-\u9fff]/u.test(message) ? message : "创建群聊失败，请检查主服务连接、成员设备和工作目录后重试。",
        );
      }
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  };
  const check = async () => {
    if (!unknown || mutating.current || !ready) return;
    mutating.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await checkOriginal(unknown);
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  };
  const aliases = draft.members.map(({ alias }) => groupAliasKey(alias));
  const invalid =
    !name.trim() ||
    /[\u0000-\u001f\u007f]/u.test(name.trim()) ||
    aliases.some((alias) => !alias || /[\u0000-\u001f\u007f]/u.test(alias)) ||
    new Set(aliases).size !== aliases.length;
  const close = () => {
    if (busy || upload.busy) return;
    if (!unknown) {
      setDraft(newDraft());
      setQuery("");
      setStep(1);
      setError(undefined);
      attempted.current = false;
      acknowledged.current = false;
    }
    onClose();
  };
  useEffect(() => {
    if (step !== 2 || !defaultCwd || unknown || busy) return;
    setDraft((value) =>
      value.members.some((member) => !member.remote && !member.cwd)
        ? {
            ...value,
            members: value.members.map((member) =>
              !member.remote && !member.cwd ? { ...member, cwd: defaultCwd } : member,
            ),
          }
        : value,
    );
  }, [step, defaultCwd, unknown, busy]);
  const stepFocus = () => {
    const target = step === 1 ? search.current : nameField.current;
    const dialog = target?.closest('[role="dialog"], dialog');
    if (dialog) dialog.scrollTop = 0;
    target?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (open) stepFocus();
  }, [step, open]);
  return (
    <>
      <WindowScrollableDialog
        owner={owner}
        title="新建群聊"
        closeLabel="关闭新建群聊"
        open={open}
        onRequestClose={close}
        onOpen={stepFocus}
        onClosed={onClosed}
      >
        <FieldDescription>
          {step === 1 ? "选择成员，也可以先创建空群。" : "为群聊和每位成员设置工作方式。"}
        </FieldDescription>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (step === 1) {
              setStep(2);
              void fillDefaults();
            } else if (!invalid && !upload.busy && !unknown) void submit();
          }}
        >
          <fieldset disabled={locked} className="grid min-w-0 gap-3">
            {step === 1 ? (
              <>
                <Field>
                  <Label htmlFor={`${id}-search`}>搜索可选 Agent</Label>
                  <FieldContent>
                    <Input
                      ref={search}
                      id={`${id}-search`}
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={!ready || reading}
                      onClick={() => void readDevices()}
                    >
                      读取设备
                    </Button>
                  </FieldContent>
                </Field>
                {catalogue.map((device) => (
                  <fieldset key={device.key} className="grid min-w-0 gap-2">
                    <legend className="wrap-anywhere">{device.name}</legend>
                    {device.status && <FieldDescription>{device.status}</FieldDescription>}
                    {device.source?.agents
                      .filter(
                        (agent) =>
                          !agent.archived &&
                          `${displayName(agent)} ${device.name}`
                            .toLocaleLowerCase()
                            .includes(query.trim().toLocaleLowerCase()),
                      )
                      .map((agent) => {
                        const key = memberKey(agent.id, device.remote);
                        const checked = draft.members.some(
                          (member) => memberKey(member.agent.id, member.remote) === key,
                        );
                        return (
                          <Label key={key} className="flex min-w-0 items-center gap-2 wrap-anywhere">
                            <Checkbox
                              checked={checked}
                              disabled={!checked && members.length >= 20}
                              onCheckedChange={() => select(agent, device)}
                            />
                            <AgentAvatar size="small" agent={agent} />
                            <span>
                              {displayName(agent)} · {agent.engine === "claude" ? "Claude Code" : "Codex"}
                            </span>
                          </Label>
                        );
                      })}
                  </fieldset>
                ))}
                {draft.members.length > 0 && (
                  <section aria-label="已选成员" className="grid min-w-0 gap-2">
                    <h3>已选成员 · {draft.members.length}</h3>
                    {draft.members.map((member) => (
                      <div
                        className="flex min-w-0 flex-wrap items-center justify-between gap-2 wrap-anywhere"
                        key={member.id}
                      >
                        <span>
                          {displayName(member.agent)} · {member.device}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`移除 ${displayName(member.agent)} · ${member.device}`}
                          onClick={() => remove(member.id)}
                        >
                          移除
                        </Button>
                      </div>
                    ))}
                  </section>
                )}
              </>
            ) : (
              <>
                <Field>
                  <Label htmlFor={`${id}-name`}>群名称</Label>
                  <Input
                    ref={nameField}
                    id={`${id}-name`}
                    required
                    maxLength={200}
                    value={name}
                    onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                  />
                </Field>
                <section aria-label="群头像" className="flex min-w-0 flex-wrap items-center gap-2">
                  <GroupSidebarAvatar
                    name={name}
                    avatar={draft.avatar}
                    members={draft.members.map(({ agent, device, remote }) => ({
                      agentId: agent.id,
                      name: device,
                      ...remote,
                    }))}
                    profile={(value) =>
                      draft.members.find(
                        ({ agent, remote }) =>
                          memberKey(agent.id, remote) ===
                          memberKey(
                            value.agentId,
                            value.hostId && value.instanceId
                              ? { hostId: value.hostId, instanceId: value.instanceId }
                              : undefined,
                          ),
                      )?.agent ?? { name: value.name }
                    }
                  />
                  {upload.input}
                  {upload.button}
                  {draft.avatar && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setDraft((current) => ({ ...current, avatar: null }))}
                    >
                      使用自动头像
                    </Button>
                  )}
                  {upload.issue}
                </section>
                <Field>
                  <Label htmlFor={`${id}-routing`}>回复模式</Label>
                  <NativeSelect
                    id={`${id}-routing`}
                    value={draft.assistant ? "assistant" : "mentions"}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        assistant: event.target.value === "assistant" ? current.members[0]?.id : undefined,
                      }))
                    }
                  >
                    <option value="mentions">仅 @ 指派</option>
                    <option value="assistant" disabled={!draft.members.length}>
                      助理分派
                    </option>
                  </NativeSelect>
                </Field>
                {draft.assistant && (
                  <Field>
                    <Label htmlFor={`${id}-assistant`}>群助理</Label>
                    <NativeSelect
                      id={`${id}-assistant`}
                      value={draft.assistant}
                      onChange={(event) => setDraft((current) => ({ ...current, assistant: event.target.value }))}
                    >
                      {draft.members.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.alias} · {member.device}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                )}
                {draft.members.map((member) => (
                  <fieldset key={member.id} className="grid min-w-0 gap-2">
                    <legend className="wrap-anywhere">
                      {displayName(member.agent)} · {member.device}
                    </legend>
                    {!memberAvailable(member) && <FieldDescription>原设备或 Agent 当前不可用。</FieldDescription>}
                    <Field>
                      <Label htmlFor={`${id}-${member.id}-alias`}>群内别名</Label>
                      <Input
                        id={`${id}-${member.id}-alias`}
                        maxLength={100}
                        value={member.alias}
                        onChange={(event) => update(member, { alias: event.target.value })}
                      />
                    </Field>
                    <Field>
                      <Label htmlFor={`${id}-${member.id}-cwd`}>成员工作目录</Label>
                      <FieldContent>
                        <Input id={`${id}-${member.id}-cwd`} value={member.cwd} readOnly />
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!ready || !memberAvailable(member)}
                          onClick={(event) =>
                            member.remote ? setPicker({ member, invoker: event.currentTarget }) : void pickLocal(member)
                          }
                        >
                          选择成员目录
                        </Button>
                      </FieldContent>
                    </Field>
                  </fieldset>
                ))}
                {invalid && <FieldDescription>请输入群名称，并为各位成员使用有效且不同的群内别名。</FieldDescription>}
              </>
            )}
          </fieldset>
          {unknown && (
            <div role="status">
              <FieldDescription>创建结果未确认，先核对原群身份。</FieldDescription>
              <Button type="button" variant="outline" disabled={busy || !ready} onClick={() => void check()}>
                核对原群创建结果
              </Button>
            </div>
          )}
          {error && <FormError>{error}</FormError>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={close}>
              取消
            </Button>
            {step === 2 && (
              <Button type="button" variant="outline" disabled={locked} onClick={() => setStep(1)}>
                上一步
              </Button>
            )}
            <Button
              type="submit"
              disabled={
                !ready ||
                busy ||
                (step === 2 &&
                  (invalid ||
                    upload.busy ||
                    !!unknown ||
                    members.some((member) => !member.cwd || !memberAvailable(member))))
              }
            >
              {step === 1 ? "下一步" : "创建群聊"}
            </Button>
          </DialogFooter>
        </form>
      </WindowScrollableDialog>
      {open && picker?.member.remote && (
        <DirectoryPicker
          client={devices}
          target={picker.member.remote}
          sourceInvoker={picker.invoker}
          onClose={() => setPicker(undefined)}
          onSelect={(selection) => {
            updateDirectory(picker.member, { cwd: selection.path, selection });
            setPicker(undefined);
          }}
        />
      )}
    </>
  );
}
