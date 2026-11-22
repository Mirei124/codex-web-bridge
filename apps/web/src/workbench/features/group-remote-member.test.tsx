import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { GroupMember } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot, makeDevicesClient } from "../test-bridge";
import { GroupRemoteMember, type GroupRemoteDraft } from "./group-remote-member";
afterEach(cleanup);
const target = { hostId: "host", instanceId: "instance" },
  selection = {
    ...target,
    selectionId: "grant",
    path: "/remote/project",
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  },
  initial: GroupRemoteDraft = { id: "member", conversationId: "dedicated", hostId: "host", agentId: "a", selection };
const member: GroupMember = {
  id: "member",
  groupId: "g",
  conversationId: "dedicated",
  agentId: "a",
  completedThrough: 0,
  remote: {
    hostId: "host",
    instanceId: "instance",
    bindingId: "binding",
    setupRequestId: "setup",
    setupIntentHash: "hash",
    coordinatorId: "coordinator",
    cwd: "/remote/project",
    state: "unknown",
  },
};
async function setup() {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" });
  bridge.remoteHosts.mockResolvedValue([
    {
      id: "host",
      name: "设备",
      hostname: "fixture",
      apiOrigin: "https://api.example.test",
      remotePort: 12345,
      port: 22,
      username: "user",
      authentication: "password",
      node: "/node",
      serverEntry: "/server",
      dataDir: "/data",
      tokenFile: "/token",
      revision: 1,
      hostKeySha256: "SHA256:fixture",
    },
  ]);
  bridge.remoteHostState.mockResolvedValue({
    ...target,
    phase: "connected",
    runtime: { role: "worker" as const, instanceId: "instance", phase: "ready", healthy: true, cron: "suspended" },
  });
  bridge.remoteSnapshot.mockResolvedValue({
    ...target,
    snapshot: {
      ...emptySnapshot(),
      agents: [
        { id: "a", engine: "codex", name: "远端甲" },
        { id: "b", engine: "claude", name: "远端乙" },
      ],
    },
  });
  bridge.remoteAgentEngineConfiguration.mockImplementation(async (input) => ({
    agentId: input.agentId,
    configurationId: null,
  }));
  await devices.inventory();
  await devices.inspect("host");
  await devices.refresh(target);
  return { bridge, devices };
}
it("keeps an unknown remote setup identity and uses binding reconciliation without another admission", async () => {
  const { bridge, devices } = await setup(),
    done = vi.fn(async () => {});
  bridge.addRemoteGroupMember.mockResolvedValue(member);
  bridge.reconcileRemoteGroupMember.mockResolvedValue({ ...member, remote: { ...member.remote!, state: "ready" } });
  function View() {
    const [value, onChange] = useState(initial);
    return (
      <GroupRemoteMember
        groupId="g"
        bridge={bridge}
        devices={devices}
        value={value}
        onChange={onChange}
        run={async (action) => {
          await action();
        }}
        onDone={done}
        busy={false}
        onDevices={() => {}}
      />
    );
  }
  render(<View />);
  fireEvent.click(screen.getByRole("button", { name: "确认添加远端成员" }));
  await screen.findByRole("button", { name: "核对原成员绑定" });
  expect(screen.getByLabelText("远端 Agent")).toBeDisabled();
  expect(screen.getByRole("button", { name: "选择远端目录" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "核对原成员绑定" }));
  await screen.findByText("已找到原成员绑定，没有重新创建。");
  expect(bridge.addRemoteGroupMember).toHaveBeenCalledOnce();
  expect(bridge.addRemoteGroupMember.mock.calls[0][0]).toMatchObject({
    groupId: "g",
    id: "member",
    conversationId: "dedicated",
    selectionId: "grant",
  });
  expect(bridge.reconcileRemoteGroupMember).toHaveBeenCalledWith({ groupId: "g", memberId: "member" });
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(bridge.startRemoteHost).not.toHaveBeenCalled();
});
it("uses an explicitly fresh registration identity when changing Agent after a known rejection", async () => {
  const { bridge, devices } = await setup(),
    onChange = vi.fn();
  render(
    <GroupRemoteMember
      groupId="g"
      bridge={bridge}
      devices={devices}
      value={initial}
      onChange={onChange}
      run={async (action) => {
        await action();
      }}
      onDone={async () => {}}
      busy={false}
      onDevices={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "b" } });
  await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
  const next = onChange.mock.calls[0][0];
  expect(next.agentId).toBe("b");
  expect(next.id).not.toBe(initial.id);
  expect(next.conversationId).not.toBe(initial.conversationId);
  expect(bridge.addRemoteGroupMember).not.toHaveBeenCalled();
});
