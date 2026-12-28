import { useEffect, useState } from "react";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { GroupMember } from "@cwb/runtime-core";
import type { DevicesClient, DeviceWorkspace } from "./devices/client";

interface ModelRead {
  key: string;
  label: string;
}

export function GroupMemberFacts({
  member,
  active,
  instanceId,
  bridge,
  devices,
  local,
  remote,
  device,
  assistant,
  groupPaused,
}: {
  member: GroupMember;
  active: boolean;
  instanceId?: string;
  bridge: DesktopBridge;
  devices: DevicesClient;
  local?: RuntimeSnapshot;
  remote?: DeviceWorkspace;
  device: string;
  assistant: boolean;
  groupPaused: boolean;
}) {
  const verifiedRemote =
    member.remote?.state === "ready" &&
    remote?.target.hostId === member.remote.hostId &&
    remote.target.instanceId === member.remote.instanceId
      ? remote
      : undefined;
  const snapshot = member.remote ? verifiedRemote?.snapshot : local;
  const agent = snapshot?.agents.find(({ id }) => id === member.agentId);
  const conversation = snapshot?.conversations.find(
    (value) => value.id === member.conversationId && value.agentId === member.agentId,
  );
  const modelOverride = conversation?.executionPreferences?.model ?? agent?.executionPreferences?.model;
  const binding = verifiedRemote?.bindings[member.agentId];
  const cachedRemoteModel =
    binding === null
      ? "未绑定引擎配置"
      : verifiedRemote?.profiles.find(({ id, engine }) => id === binding && engine === agent?.engine)?.model;
  const remoteTarget = verifiedRemote?.target;
  const readKey =
    active &&
    !modelOverride &&
    instanceId &&
    agent &&
    (member.remote ? remoteTarget && cachedRemoteModel === undefined : true)
      ? JSON.stringify([instanceId, remoteTarget, member.groupId, member.id, agent.id, agent.engine])
      : undefined;
  const [modelRead, setModelRead] = useState<ModelRead>();
  useEffect(() => {
    if (!readKey || !agent) return;
    let current = true;
    const stillConnected = () => {
      if (!remoteTarget) return current;
      const state = devices.getSnapshot();
      return (
        current &&
        state.states[remoteTarget.hostId]?.phase === "connected" &&
        state.workspaces[remoteTarget.hostId]?.target.instanceId === remoteTarget.instanceId
      );
    };
    const read = async () => {
      if (!stillConnected()) return "不可用";
      const binding = remoteTarget
        ? await bridge.remoteAgentEngineConfiguration({ ...remoteTarget, agentId: agent.id })
        : await bridge.agentEngineConfiguration(agent.id);
      if (!stillConnected() || binding.agentId !== agent.id) return "不可用";
      if (binding.configurationId === null) return "未绑定引擎配置";
      const configurations = remoteTarget
        ? await bridge.remoteEngineConfigurations(remoteTarget)
        : await bridge.engineConfigurations();
      return (
        configurations.find(({ id, engine }) => id === binding.configurationId && engine === agent.engine)?.model ??
        "不可用"
      );
    };
    const pending = remoteTarget ? devices.workspaceRead(remoteTarget.hostId, read) : read();
    void pending
      .then((label) => {
        if (stillConnected()) setModelRead({ key: readKey, label });
      })
      .catch(() => {
        if (stillConnected()) setModelRead({ key: readKey, label: "不可用" });
      });
    return () => {
      current = false;
    };
  }, [bridge, devices, readKey]);
  const boundModel =
    cachedRemoteModel ??
    (modelRead?.key === readKey ? (modelRead?.label ?? "不可用") : readKey ? "正在读取…" : "不可用");
  const facts = [
    ["群内角色", assistant ? "群助理" : "成员"],
    [
      "状态",
      member.paused
        ? "暂停接单"
        : member.remote && !verifiedRemote
          ? "远端资料不可用"
          : agent?.manuallyPaused
            ? "Agent 已暂停"
            : "未暂停接单",
    ],
    ["群派发", groupPaused ? "已暂停后续派发" : "未暂停"],
    ["执行设备", device],
    ["引擎", agent ? (agent.engine === "claude" ? "Claude Code" : "Codex") : "不可用"],
    ["默认模型", modelOverride ?? boundModel],
    ["工作目录", conversation?.cwd ?? (member.remote ? verifiedRemote && member.remote.cwd : member.cwd) ?? "不可用"],
  ];
  return (
    <dl className="grid min-w-0 gap-2">
      {facts.map(([label, value]) => (
        <div key={label} className="grid min-w-0 gap-1">
          <dt>{label}</dt>
          <dd className="wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
