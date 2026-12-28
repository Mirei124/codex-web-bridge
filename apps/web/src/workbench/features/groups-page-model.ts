import { sameGroupMentionRanges } from "@cwb/runtime-core";
import { composerProjection } from "../components/composer-editor";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { CreateGroupInput, Group, GroupMember, StoredPendingRequest } from "@cwb/runtime-core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { randomId } from "../random-id";
import { useAction } from "../use-workbench";
import { knownRejection, type DevicesClient } from "./devices/client";
import { freshRemoteDraft, type GroupRemoteDraft } from "./group-remote-member";
import {
  GroupsClient,
  creationProof,
  groupIntentWithMentionRanges,
  messageProof,
  type GroupMessageDraft,
} from "./groups-client";
interface CreateDraft {
  id: string;
  name: string;
  members: Record<string, CreateGroupInput["members"][number]>;
  unknown?: CreateGroupInput;
}
interface RoutingDraft {
  expectedRevision: number;
  mode: "mentions" | "assistant";
  assistantMemberId?: string;
}
const newCreate = (): CreateDraft => ({ id: randomId(), name: "", members: {} });
const routing = (group: Group): RoutingDraft => ({
  expectedRevision: group.revision,
  mode: group.mode,
  ...(group.assistantMemberId ? { assistantMemberId: group.assistantMemberId } : {}),
});
export function useGroupsModel({
  client,
  bridge,
  devices,
  snapshot,
  active,
  ready,
  selected,
  onSelect,
  onDevices,
  instanceId,
  onBrowser,
  onConfigureAgent,
}: {
  client: GroupsClient;
  bridge: DesktopBridge;
  devices: DevicesClient;
  snapshot?: RuntimeSnapshot;
  active: boolean;
  ready: boolean;
  selected?: string;
  onSelect: (id: string | undefined) => void | boolean | Promise<void | boolean>;
  onDevices: (
    hostId?: string,
    conversationId?: string,
    groupName?: string,
    groupId?: string,
    instanceId?: string,
    pendingRequest?: StoredPendingRequest,
  ) => void;
  instanceId?: string;
  onBrowser?: (agentId: string) => void;
  onConfigureAgent?: (agentId: string, hostId?: string, instanceId?: string) => void;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot),
    deviceState = useSyncExternalStore(devices.subscribe, devices.getSnapshot),
    { run, busy, error, clearError } = useAction();
  const [defaultCwd, setDefaultCwd] = useState("");
  const [creating, setCreating] = useState(false),
    [create, setCreate] = useState<CreateDraft>(newCreate),
    [routingDrafts, setRoutingDrafts] = useState<Record<string, RoutingDraft>>({}),
    [remoteDrafts, setRemoteDrafts] = useState<Record<string, GroupRemoteDraft>>({}),
    [settingsUnknown, setSettingsUnknown] = useState<Record<string, boolean>>({}),
    [comparisons, setComparisons] = useState<Record<string, Group>>({}),
    [notice, setNotice] = useState<string>();
  const current = selected ? state.snapshots[selected] : undefined,
    group = current?.group;
  const messageDraft = selected ? client.draft(instanceId, selected) : undefined;
  const members = current?.members ?? [],
    staleMentions = messageDraft?.mentions.filter((id) => !members.some((member) => member.id === id)) ?? [],
    modeDraft = group ? (routingDrafts[group.id] ?? routing(group)) : undefined;
  const stableRemote = useRef<Record<string, GroupRemoteDraft>>({});
  if (selected && !remoteDrafts[selected]) stableRemote.current[selected] ??= freshRemoteDraft();
  const locked = busy || !ready,
    settingsLocked = locked || !!(selected && settingsUnknown[selected]);
  useEffect(() => {
    if (active && ready) {
      void devices.inventory();
      return client.watch(selected, instanceId);
    }
  }, [client, devices, active, ready, selected, instanceId]);
  useEffect(() => {
    setDefaultCwd("");
    if (!ready || !active) return;
    let current = true;
    void bridge
      .workbenchPreferences()
      .then((value) => {
        if (current) setDefaultCwd(value.preferences.defaultCwd ?? "");
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [active, ready, bridge, instanceId]);
  const act = (action: () => Promise<void>) => {
    setNotice(undefined);
    return run(action);
  };
  const updateMessage = (value: GroupMessageDraft) => {
    if (selected) client.setDraft(instanceId, selected, value);
  };
  const memberAgent = (member?: GroupMember) => {
    if (!member) return undefined;
    const workspace = member.remote && deviceState.workspaces[member.remote.hostId];
    return (
      member.remote
        ? workspace?.target.instanceId === member.remote.instanceId
          ? workspace.snapshot
          : undefined
        : snapshot
    )?.agents.find((agent) => agent.id === member.agentId);
  };
  const memberName = (member?: GroupMember) => {
    if (!member) return "未知成员";
    const agent = memberAgent(member),
      device = member.remote
        ? (deviceState.hosts.find((host) => host.id === member.remote!.hostId)?.name ?? "远端设备")
        : "本机";
    return `${member.alias ?? agent?.name ?? member.agentId} · ${device}`;
  };
  const reload = async () => {
    if (selected) await client.reload(selected);
    else await client.reload();
  };
  const canShareKnowledge =
    !!messageDraft?.mentions.length ||
    (group?.mode === "assistant" && members.some((member) => member.id === group.assistantMemberId));
  const send = () => {
    if (
      !selected ||
      !messageDraft ||
      (!messageDraft.text.trim() && !messageDraft.paths.length && !messageDraft.knowledgeReferences?.length) ||
      (!!messageDraft.knowledgeReferences?.length && !canShareKnowledge) ||
      staleMentions.length > 0 ||
      messageDraft.unknown ||
      messageDraft.sending ||
      busy ||
      !ready ||
      settingsUnknown[selected]
    )
      return;
    const projected = messageDraft.document && composerProjection(messageDraft.document);
    const ranges = projected?.text === messageDraft.text ? projected.mentionRanges : [];
    const intent = groupIntentWithMentionRanges(
      {
        groupId: selected,
        id: messageDraft.id,
        text: messageDraft.text,
        mentions: [...messageDraft.mentions],
        ...(messageDraft.paths.length ? { paths: [...messageDraft.paths] } : {}),
        ...(messageDraft.knowledgeReferences?.length
          ? { knowledgeReferences: [...messageDraft.knowledgeReferences] }
          : {}),
        ...(messageDraft.quoteMessageId ? { quoteMessageId: messageDraft.quoteMessageId } : {}),
      },
      ranges,
    );
    void act(async () => {
      if (
        (!intent.text.trim() && !intent.paths?.length && !intent.knowledgeReferences?.length) ||
        new TextEncoder().encode(intent.text).byteLength > 1000000
      )
        throw Object.assign(new Error("群消息为空或超过1MB，草稿已保留。"), { statusCode: 400 });
      client.setDraft(instanceId, intent.groupId, { ...messageDraft, sending: true });
      try {
        const result = await bridge.postGroupMessage(intent);
        if (
          result.id !== intent.id ||
          result.groupId !== intent.groupId ||
          result.text !== intent.text ||
          result.quote?.messageId !== intent.quoteMessageId ||
          result.author !== "user" ||
          JSON.stringify(result.mentions) !== JSON.stringify(intent.mentions) ||
          !sameGroupMentionRanges(result.mentionRanges, intent.mentionRanges)
        )
          throw new Error("消息回执内容未确认，请只读核对原身份。");
      } catch (failure) {
        client.setDraft(instanceId, intent.groupId, {
          ...messageDraft,
          ...(!knownRejection(failure) ? { unknown: intent } : {}),
        });
        throw failure;
      }
      client.setDraft(instanceId, intent.groupId);
      await client.reload(intent.groupId);
    });
  };
  const checkMessage = () => {
    if (!messageDraft?.unknown) return;
    const intent = messageDraft.unknown;
    void act(async () => {
      const proof = await client.reload(intent.groupId);
      if (
        proof &&
        messageProof(proof, intent) &&
        ((!intent.paths?.length && !intent.knowledgeReferences?.length) ||
          (await bridge.groupMessageProof(intent)).accepted)
      ) {
        client.setDraft(instanceId, intent.groupId);
        setNotice("已找到原消息，没有重新发送。");
      } else setNotice("仍未找到原消息，保留草稿与身份；不会重发，请检查服务状态。");
    });
  };
  const control = (kind: "pause" | "continue" | "routing") => {
    if (!group) return;
    const id = group.id,
      expectedRevision = kind === "routing" ? modeDraft!.expectedRevision : group.revision;
    void act(async () => {
      try {
        if (kind === "pause")
          await bridge.setGroupPaused({ groupId: id, expectedRevision, paused: !group.rounds?.manualPaused });
        else if (kind === "continue") await bridge.continueGroup({ groupId: id, expectedRevision });
        else await bridge.configureGroupRouting({ groupId: id, ...modeDraft! });
      } catch (failure) {
        if (!knownRejection(failure)) setSettingsUnknown((existing) => ({ ...existing, [id]: true }));
        else if ((failure as { statusCode?: number }).statusCode === 409) {
          const value = await client.reload(id);
          if (value) setComparisons((existing) => ({ ...existing, [id]: value.group }));
        }
        throw failure;
      }
      if (kind === "routing")
        setRoutingDrafts((existing) => {
          const next = { ...existing };
          delete next[id];
          return next;
        });
      await client.reload(id);
      setNotice("群设置已更新；已保存消息的路由保持不变。");
    });
  };
  const proveCreate = async (intent: CreateGroupInput) => {
    const [proof, workspace] = await Promise.all([bridge.groupSnapshot(intent.id), bridge.snapshot()]);
    creationProof(proof, intent, workspace.conversations);
    setCreate(newCreate());
    setCreating(false);
    onSelect(intent.id);
    await client.reload(intent.id);
    setNotice("群聊已创建，成员使用独立专用会话。");
  };

  return {
    client,
    bridge,
    devices,
    snapshot,
    active,
    ready,
    selected,
    onSelect,
    onDevices,
    instanceId,
    onBrowser,
    onConfigureAgent,
    state,
    deviceState,
    run,
    busy,
    error,
    clearError,
    creating,
    setCreating,
    defaultCwd,
    create,
    setCreate,
    setRoutingDrafts,
    remoteDrafts,
    setRemoteDrafts,
    settingsUnknown,
    setSettingsUnknown,
    comparisons,
    setComparisons,
    notice,
    current,
    group,
    messageDraft,
    members,
    staleMentions,
    canShareKnowledge,
    modeDraft,
    stableRemote,
    locked,
    settingsLocked,
    act,
    updateMessage,
    memberName,
    memberAgent,
    reload,
    send,
    checkMessage,
    control,
    proveCreate,
  };
}
