import { composerText, replaceComposerText } from "../test-composer";
import { Toaster } from "../components/ui/sonner";
import { PendingFocusContext } from "./pending/focus";
import { requestKey, workerPendingSource } from "./pending/target";
import { DevicesClient } from "./devices/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workbench } from "../Workbench";
import { DevicesPage } from "./devices-page";
import { RemoteWorkspace } from "./devices/workspace";
import { RemoteEngineConfigurations } from "./engine-configurations/remote-page";
import { DirectoryPicker } from "./devices/directory-picker";
import { makeBridge, emptySnapshot, deferred, makeDevicesClient } from "../test-bridge";
import type {
  EngineConfigurationSummary,
  RemoteHost,
  RemoteState,
  RemoteMutation,
  RemoteDirectoryListing,
} from "@cwb/runtime-core";
const target = { hostId: "host", instanceId: "instance" };
const host: RemoteHost = {
  id: "host",
  name: "工作设备",
  hostname: "example.test",
  apiOrigin: "https://api.example.test",
  remotePort: 12345,
  port: 22,
  username: "user",
  authentication: "password",
  node: "/usr/bin/node",
  serverEntry: "/service/cli.js",
  dataDir: "/data",
  tokenFile: "/token",
  revision: 1,
  hostKeySha256: "SHA256:fixture",
};
const connected: RemoteState = {
  hostId: "host",
  phase: "connected",
  runtime: { role: "worker" as const, instanceId: "instance", phase: "ready", healthy: true, cron: "suspended" },
};
const operation = (state: RemoteMutation["state"], requestId: string): RemoteMutation => ({
  ...target,
  requestId,
  action: "createEngineConfiguration",
  target: "configuration",
  requestHash: "hash",
  state,
  createdAt: "now",
  updatedAt: "now",
});
afterEach(cleanup);
function fixture() {
  const { bridge } = makeBridge();
  bridge.remoteHosts.mockResolvedValue([host]);
  bridge.remoteHostState.mockResolvedValue(connected);
  bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  bridge.remoteEngineConfigurations.mockResolvedValue([]);
  return { bridge, client: makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }) };
}
async function openProfile(client: ReturnType<typeof makeDevicesClient>) {
  render(
    <>
      <Toaster />
      <RemoteEngineConfigurations
        devices={client}
        workspace={{ target, snapshot: emptySnapshot(), profiles: [], bindings: {} }}
        connected
        generation={1}
        active
        ready
        deviceLabel="执行设备"
        onClose={() => {}}
        onPicking={() => {}}
      />
    </>,
  );
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "新建配置" }), { button: 0 });
  await screen.findByRole("form", { name: "新建引擎配置" });
}
function fillProfile() {
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "远端配置" } });
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "fixture-model" } });
  fireEvent.change(screen.getByLabelText("Responses 接口地址"), { target: { value: "http://127.0.0.1:1234/v1" } });
  fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "write-only-key" } });
}
it("filters by the business address and restores detail without changing the table query", async () => {
  const { bridge, client } = fixture();
  const second = { ...host, id: "other-device", name: host.name, apiOrigin: "https://api.example.test:8443" };
  bridge.remoteHosts.mockResolvedValue([host, second]);
  render(
    <DevicesPage
      client={client}
      desktop={{ status: "ready", ownership: "owned", instanceId: "test-runtime" }}
      active
      onLocal={() => {}}
    />,
  );
  expect(
    screen.getByText("单文件 Server 无需另装 Node。用服务脚本启动时需提供 Node 路径。执行引擎需在远端自行安装。"),
  ).toBeVisible();
  const table = screen.getByRole("table", { name: "设备列表" });
  expect(table).toHaveAttribute("data-slot", "table");
  expect(within(table).getAllByRole("columnheader")).toHaveLength(5);
  expect(screen.getByRole("region", { name: "设备表格可横向滚动" })).toHaveAttribute("tabindex", "0");
  const rows = await within(table).findAllByRole("button", { name: "工作设备" });
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveAttribute("title", host.name);
  expect(rows[0]).toHaveAttribute("data-slot", "item");
  expect(within(table).getByText("https://api.example.test")).toHaveAttribute("title", host.apiOrigin);
  expect(within(table).getByText(second.apiOrigin)).toHaveAttribute("title", second.apiOrigin);
  const search = screen.getByRole("searchbox", { name: "搜索执行设备" });
  fireEvent.change(search, { target: { value: "missing" } });
  expect(within(table).queryByRole("button", { name: "工作设备" })).not.toBeInTheDocument();
  expect(within(table).getByRole("button", { name: "本机" })).toBeVisible();
  expect(screen.getAllByText("没有匹配的远端设备。")).toHaveLength(1);
  fireEvent.change(search, { target: { value: "8443" } });
  const original = within(table).getByRole("button", { name: host.name });
  fireEvent.click(original);
  await waitFor(() => expect(screen.getByRole("complementary", { name: "设备详情" })).toHaveFocus());
  expect(
    within(screen.getByRole("complementary", { name: "设备详情" })).getByRole("heading", { name: host.name }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: host.name }).closest("header")).toHaveClass(
    "@max-detail-standard:flex-col",
    "@max-detail-standard:items-stretch",
  );
  fireEvent.click(screen.getByRole("button", { name: "关闭设备详情" }));
  expect(screen.queryByRole("complementary", { name: "设备详情" })).not.toBeInTheDocument();
  expect(search).toHaveValue("8443");
  await waitFor(() => expect(original).toHaveFocus());
  fireEvent.click(original);
  expect(screen.getByRole("complementary", { name: "设备详情" })).toBeVisible();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

describe("remote device workbench", () => {
  it("opens from an empty local Agent list, keeps registration drafts across pages and never connects implicitly", async () => {
    const { bridge, client } = fixture();
    const view = render(
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active
        onLocal={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "登记远端设备" }));
    fireEvent.change(screen.getByLabelText("设备名称"), { target: { value: "保留的设备草稿" } });
    const origin = screen.getByLabelText("API 地址（HTTP/HTTPS origin）");
    expect(origin).toHaveAttribute("type", "url");
    expect(origin).toBeRequired();
    fireEvent.change(origin, { target: { value: "https://api.other.test" } });
    expect(screen.getByLabelText("远端服务端口（固定）")).toHaveValue(43123);
    view.rerender(
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active={false}
        onLocal={() => {}}
      />,
    );
    view.rerender(
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active
        onLocal={() => {}}
      />,
    );
    expect(screen.getByLabelText("设备名称")).toHaveValue("保留的设备草稿");
    expect(screen.getByLabelText("API 地址（HTTP/HTTPS origin）")).toHaveValue("https://api.other.test");
    expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
    expect(bridge.startRemoteHost).not.toHaveBeenCalled();
  });
  it("does not let connecting device A open device B or clear B's credential draft", async () => {
    const { bridge, client } = fixture();
    bridge.remoteHosts.mockResolvedValue([host, { ...host, id: "other", name: "另一设备" }]);
    bridge.remoteHostState.mockImplementation(async (id) => ({ hostId: id, phase: "disconnected" }));
    const connecting = deferred<RemoteState>();
    bridge.connectRemoteHost.mockReturnValue(connecting.promise);
    render(
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active
        onLocal={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /工作设备/ }));
    fireEvent.change(screen.getByLabelText("本次 SSH 密码"), { target: { value: "password-A" } });
    fireEvent.click(screen.getByRole("button", { name: "连接并核对" }));
    await waitFor(() => expect(bridge.connectRemoteHost).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /另一设备/ }));
    fireEvent.change(screen.getByLabelText("本次 SSH 密码"), { target: { value: "password-B" } });
    connecting.resolve(connected);
    await waitFor(() => expect(client.getSnapshot().states.host?.phase).toBe("connected"));
    expect(screen.getByLabelText("本次 SSH 密码")).toHaveValue("password-B");
    expect(screen.getByRole("button", { name: "打开远端工作区" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "另一设备" })).toBeInTheDocument();
  });
  it("loads an already-connected workspace after reload using readonly requests without reconnecting or starting", async () => {
    const { bridge, client } = fixture();
    const diagnostics = deferred<Awaited<ReturnType<typeof bridge.engineDiagnostics>>>();
    bridge.engineDiagnostics.mockReturnValue(diagnostics.promise);
    render(
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active
        onLocal={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /工作设备/ }));
    await waitFor(() => expect(client.getSnapshot().states.host?.phase).toBe("connected"));
    await waitFor(() => expect(bridge.engineDiagnostics).toHaveBeenCalledWith(expect.objectContaining({ target })));
    fireEvent.click(screen.getByRole("button", { name: "打开远端工作区" }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "正在读取工作区…" })).toBeDisabled();
    expect(bridge.remoteSnapshot).not.toHaveBeenCalled();
    diagnostics.resolve({ programs: [], modelChecks: [] });
    await screen.findByLabelText("远端 Agent");
    expect(bridge.remoteSnapshot.mock.calls).toEqual([[target]]);
    expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
    expect(bridge.startRemoteHost).not.toHaveBeenCalled();
    expect(bridge.sendRemoteMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "先连接此设备" })).not.toBeInTheDocument();
  });
  it.each(["switch device", "leave page", "offline", "new instance", "reconnected"] as const)(
    "cancels a pending workspace open when users %s",
    async (change) => {
      const { bridge, client } = fixture();
      const diagnostics = deferred<Awaited<ReturnType<typeof bridge.engineDiagnostics>>>();
      const second = { ...host, id: "other", name: "另一设备" };
      const offline: RemoteState = { hostId: host.id, phase: "disconnected" };
      bridge.remoteHosts.mockResolvedValue([host, second]);
      bridge.remoteHostState.mockImplementation(async (id) =>
        id === host.id ? connected : { hostId: id, phase: "disconnected" },
      );
      bridge.engineDiagnostics.mockImplementation((input) =>
        input.target?.hostId === target.hostId
          ? diagnostics.promise
          : Promise.resolve({ programs: [], modelChecks: [] }),
      );
      const page = (active: boolean) => (
        <DevicesPage
          client={client}
          desktop={{ status: "ready", instanceId: "test-runtime" }}
          active={active}
          onLocal={() => {}}
        />
      );
      const view = render(page(true));
      fireEvent.click(await screen.findByRole("button", { name: /工作设备/ }));
      await waitFor(() => expect(bridge.engineDiagnostics).toHaveBeenCalledWith(expect.objectContaining({ target })));
      fireEvent.click(screen.getByRole("button", { name: "打开远端工作区" }));
      expect(screen.getByRole("button", { name: "正在读取工作区…" })).toBeDisabled();
      if (change === "switch device") {
        fireEvent.click(screen.getByRole("button", { name: /另一设备/ }));
      } else if (change === "leave page") {
        view.rerender(page(false));
      } else {
        await act(async () => {
          client.setState(
            change === "new instance"
              ? { ...connected, runtime: { ...connected.runtime!, instanceId: "replacement" } }
              : offline,
          );
          if (change === "reconnected") client.setState(connected);
        });
      }
      await act(async () => diagnostics.resolve({ programs: [], modelChecks: [] }));
      if (change === "leave page") view.rerender(page(true));
      if (change === "switch device") expect(screen.getByRole("heading", { name: second.name })).toBeVisible();
      expect(screen.getByRole("button", { name: "打开远端工作区" })).toBeEnabled();
      expect(screen.queryByRole("combobox", { name: "远端 Agent" })).not.toBeInTheDocument();
      expect(bridge.remoteSnapshot).not.toHaveBeenCalled();
      expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
      expect(bridge.startRemoteHost).not.toHaveBeenCalled();
    },
  );
  it("does not open a workspace from a late snapshot after switching devices", async () => {
    const { bridge, client } = fixture();
    const snapshot = deferred<Awaited<ReturnType<typeof bridge.remoteSnapshot>>>();
    bridge.remoteSnapshot.mockReturnValueOnce(snapshot.promise);
    bridge.remoteHosts.mockResolvedValue([host, { ...host, id: "other", name: "另一设备" }]);
    bridge.remoteHostState.mockImplementation(async (id) =>
      id === host.id ? connected : { hostId: id, phase: "disconnected" },
    );
    render(
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active
        onLocal={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /工作设备/ }));
    await waitFor(() => expect(client.getSnapshot().states.host?.phase).toBe("connected"));
    fireEvent.click(screen.getByRole("button", { name: "打开远端工作区" }));
    await waitFor(() => expect(bridge.remoteSnapshot).toHaveBeenCalledWith(target));
    fireEvent.click(screen.getByRole("button", { name: /另一设备/ }));
    await act(async () => snapshot.resolve({ ...target, snapshot: emptySnapshot() }));
    expect(screen.getByRole("heading", { name: "另一设备" })).toBeVisible();
    expect(screen.getByRole("button", { name: "打开远端工作区" })).toBeEnabled();
    expect(screen.queryByRole("combobox", { name: "远端 Agent" })).not.toBeInTheDocument();
    expect(bridge.remoteSnapshot.mock.calls).toEqual([[target]]);
  });
  it("keeps the direct connection notice without opening a requested workspace from a replacement instance", async () => {
    const { bridge, client } = fixture();
    const disconnected: RemoteState = { hostId: host.id, phase: "disconnected" };
    client.setState(disconnected);
    bridge.remoteHosts.mockResolvedValue([
      {
        id: host.id,
        kind: "direct",
        name: host.name,
        apiOrigin: host.apiOrigin,
        revision: 1,
        instanceId: target.instanceId,
      },
    ]);
    bridge.remoteHostState.mockResolvedValue(disconnected);
    bridge.connectDirectRemoteHost.mockResolvedValue({
      ...connected,
      runtime: { ...connected.runtime!, instanceId: "replacement" },
    });
    render(
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active
        requested={{ ...target, view: "projects", nonce: 1 }}
        onLocal={() => {}}
      />,
    );
    await screen.findByText("请先显式连接此执行设备，再查看项目。");
    fireEvent.change(screen.getByLabelText("Worker 连接凭据"), { target: { value: "test-only" } });
    fireEvent.click(screen.getByRole("button", { name: "重新验证连接" }));
    expect(await screen.findByText("业务连接已重新验证。")).toBeVisible();
    expect(screen.getByText("设备实例已变化，请核对目标后再打开记录。")).toBeVisible();
    expect(screen.getByRole("button", { name: "打开远端工作区" })).toBeEnabled();
    expect(screen.queryByRole("region", { name: "远端项目" })).not.toBeInTheDocument();
    expect(bridge.connectDirectRemoteHost).toHaveBeenCalledTimes(1);
    expect(bridge.remoteSnapshot).not.toHaveBeenCalled();
  });
  it("allows recovery connection/stop after local shutdown failed, but gates new work", async () => {
    const { client } = fixture();
    render(
      <DevicesPage
        client={client}
        desktop={{ status: "failed", instanceId: "test-runtime", serviceOnline: true, remoteRecoveryOnly: true }}
        active
        onLocal={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /工作设备/ }));
    expect(screen.getByRole("button", { name: "登记远端设备" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "显式启动远端" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "连接并核对" })).not.toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "确认停止此远端实例" })).not.toBeDisabled());
  });
  it("keeps the entity ID but changes a rejected mutation ID before submitting corrected profile fields", async () => {
    const { bridge, client } = fixture();
    bridge.createRemoteEngineConfiguration
      .mockImplementationOnce(async (input) => ({
        operation: operation("rejected", input.requestId),
        state: connected,
      }))
      .mockImplementationOnce(async (input) => {
        const saved = {
          id: input.configuration.id,
          name: input.configuration.name,
          engine: input.configuration.engine,
          model: input.configuration.model,
          revision: 1,
          authentication: "api-key" as const,
          endpointOrigin: "http://127.0.0.1:1234",
          enabled: true,
          hasKey: true,
          boundAgents: [],
        };
        bridge.remoteEngineConfigurations.mockResolvedValue([saved]);
        return { operation: operation("accepted", input.requestId), state: connected, result: saved };
      });
    await openProfile(client);
    fillProfile();
    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
    await screen.findByRole("alert");
    fireEvent.change(screen.getByLabelText("模型"), { target: { value: "corrected-model" } });
    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
    expect(
      (await screen.findByText("已保存，下一轮执行使用新配置。")).closest("[data-sonner-toast]"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("模型")).toHaveValue("corrected-model");
    expect(screen.getByRole("button", { name: /远端配置/ })).toBeVisible();
    const [first, second] = bridge.createRemoteEngineConfiguration.mock.calls.map((call) => call[0]);
    expect(first.requestId).not.toBe(second.requestId);
    expect(first.configuration.id).toBe(second.configuration.id);
    expect(second.configuration.model).toBe("corrected-model");
    expect(bridge.createRemoteEngineConfiguration).toHaveBeenCalledTimes(2);
  });
  it("allows correcting a rejected Agent request without changing its fixed engine or entity identity", async () => {
    const { bridge, client } = fixture();
    bridge.remoteWorkbenchPreferences.mockResolvedValue({
      preferences: { revision: 0, defaultAgentId: null, defaultCwd: "/", onboardingHandled: false },
      nativeDefaults: {} as never,
    });
    bridge.remoteEngineConfigurations.mockResolvedValue([]);
    bridge.setupAgent
      .mockRejectedValueOnce(Object.assign(new Error("名称被拒绝"), { statusCode: 409 }))
      .mockImplementationOnce(async ({ target: _target, ...intent }) => ({
        state: "accepted",
        intent,
        agent: { id: intent.agentId, name: intent.name, engine: intent.engine },
        configurationId: intent.configurationId,
        resourceWarning: { skippedSkills: 0, duplicateSkills: 0, skippedMcp: 0, limit: "tool-count" },
      }));
    render(
      <>
        <Toaster />
        <RemoteWorkspace
          client={client}
          workspace={{ target, snapshot: emptySnapshot(), profiles: [], bindings: {} }}
          connected
          connectionGeneration={1}
          writable
          busy={false}
          pollPaused={() => {}}
        />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
    expect(screen.queryByRole("button", { name: "更多设置" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("名称")).toHaveValue("Codex 助理");
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "被拒绝的名称" } });
    fireEvent.click(screen.getByRole("button", { name: "导入或新建引擎配置" }));
    fireEvent.click(await screen.findByRole("button", { name: "返回新建 Agent" }));
    expect(screen.getByLabelText("名称")).toHaveValue("被拒绝的名称");
    await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
    fireEvent.change(screen.getByLabelText("执行引擎"), { target: { value: "claude" } });
    fireEvent.click(screen.getByRole("button", { name: "选择头像 🐱" }));
    fireEvent.click(screen.getByRole("button", { name: "创建 Agent" }));
    await screen.findByText("名称被拒绝");
    expect(screen.queryByText(/Agent 已创建。/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "修正后名称" } });
    fireEvent.click(screen.getByRole("button", { name: "创建 Agent" }));
    await waitFor(() => expect(bridge.setupAgent).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/可用工具超过 100 项，初始清单为空/)).toBeVisible();
    const [first, second] = bridge.setupAgent.mock.calls.map((call) => call[0]);
    expect(second.id).not.toBe(first.id);
    expect(second).toEqual({
      ...first,
      id: second.id,
      name: "修正后名称",
      engine: "claude",
      target,
      avatar: "🐱",
    });
    expect(bridge.createRemoteAgent).not.toHaveBeenCalled();
  });
  it("locks an unknown profile result and does not treat a failed readonly check as evidence", async () => {
    const { bridge, client } = fixture();
    bridge.createRemoteEngineConfiguration.mockImplementation(async (input) => ({
      operation: operation("unknown", input.requestId),
      state: connected,
    }));
    await openProfile(client);
    bridge.remoteEngineConfigurations.mockRejectedValue(new Error("offline"));
    fillProfile();
    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
    await screen.findByText(/保存结果尚未确认/);
    expect(screen.getByLabelText("API Key")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "核对保存结果" }));
    await screen.findByText("offline");
    expect(screen.getByRole("button", { name: "结束本次未确认编辑" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "保存配置" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "核对保存结果" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "核对保存结果" })).toBeEnabled());
    expect(screen.getByLabelText("API Key")).toHaveValue("write-only-key");
    expect(bridge.createRemoteEngineConfiguration).toHaveBeenCalledTimes(1);
  });
  it("uses a remote directory capability and never the local filesystem picker", async () => {
    const { bridge, client } = fixture();
    const list: RemoteDirectoryListing = { ...target, path: "/remote/a", parent: "/remote", entries: [] };
    bridge.remoteDirectoryList.mockResolvedValue(list);
    bridge.selectRemoteDirectory.mockResolvedValue({
      ...target,
      path: "/remote/a",
      selectionId: "remote-grant",
      expiresAt: "future",
    });
    const select = vi.fn();
    render(<DirectoryPicker client={client} target={target} onSelect={select} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "选择此目录" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "选择此目录" }));
    await waitFor(() => expect(select).toHaveBeenCalledWith(expect.objectContaining({ selectionId: "remote-grant" })));
    expect(bridge.selectRemoteDirectory).toHaveBeenCalledWith({ ...target, path: "/remote/a" });
    expect(bridge.chooseDirectory).not.toHaveBeenCalled();
  });
  it("preserves an unknown message and clears its obsolete warning only after explicit acknowledgement", async () => {
    const { bridge, client } = fixture();
    const snapshot = {
      ...emptySnapshot(),
      agents: [{ id: "agent", engine: "codex", name: "远端助理" }],
      conversations: [{ id: "conversation", agentId: "agent", cwd: "/remote", title: "远端讨论" }],
    };
    bridge.sendRemoteMessage.mockImplementation(async (input) => ({
      operation: { ...operation("unknown", input.requestId), action: "sendMessage" },
      state: connected,
    }));
    bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot });
    bridge.remoteEngineConfigurations.mockResolvedValue([
      {
        id: "configuration",
        engine: "codex",
        revision: 1,
        name: "测试配置",
        model: "test-model",
        endpointOrigin: "http://localhost:1234",
        authentication: "none",
        boundAgents: [{ id: "agent" }],
      },
    ]);
    bridge.remoteAgentEngineConfiguration.mockResolvedValue({ agentId: "agent", configurationId: "configuration" });
    expect(await client.refresh(target)).toBe(true);
    expect(bridge.remoteAgentEngineConfiguration).not.toHaveBeenCalled();
    render(
      <RemoteWorkspace
        client={client}
        workspace={client.getSnapshot().workspaces.host!}
        connected
        connectionGeneration={1}
        writable
        busy={false}
        pollPaused={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("远端 Agent"), { target: { value: "agent" } });
    fireEvent.change(screen.getByLabelText("远端会话"), { target: { value: "conversation" } });
    replaceComposerText(screen.getByLabelText("消息"), "不可重复的提问");
    await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeDisabled());
    await screen.findByText("发送原请求结果待核对；不会自动重发。");
    expect(screen.getByRole("region", { name: /会话消息/ })).toHaveAttribute("tabindex", "0");
    expect(composerText(screen.getByLabelText("消息"))).toBe("不可重复的提问");
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "不再重发此条，继续" }));
    expect(composerText(screen.getByLabelText("消息"))).toBe("");
    await waitFor(() => expect(screen.queryByText("发送原请求结果待核对；不会自动重发。")).not.toBeInTheDocument());
    expect(bridge.sendRemoteMessage).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot().mutations.host[0].state).toBe("unknown");
  });
});
it("opens the requested connected worker in a read-only group execution area without exposing private send/directory actions", async () => {
  const { bridge, client } = fixture();
  const inFlight = deferred<void>();
  const existing = client.run(target.hostId, () => inFlight.promise);
  bridge.remoteSnapshot.mockResolvedValue({
    ...target,
    snapshot: {
      ...emptySnapshot(),
      agents: [{ id: "a", engine: "codex", name: "远端助手" }],
      conversations: [
        {
          id: "worker",
          agentId: "a",
          cwd: "/remote/work",
          title: "worker-only",
          purpose: { kind: "group-worker", groupId: "group-id", memberId: "worker-member" },
        },
      ],
    },
  });
  bridge.remoteAgentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: null });
  render(
    <DevicesPage
      client={client}
      desktop={{ status: "ready", instanceId: "test-runtime" }}
      active
      requested={{ hostId: "host", conversationId: "worker", groupName: "来源群", groupId: "group-id", nonce: 1 }}
      onLocal={() => {}}
    />,
  );
  await screen.findByRole("heading", { name: host.name });
  expect(bridge.remoteHostState).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: "群成员执行与授权" })).not.toBeInTheDocument();
  inFlight.resolve();
  await existing;
  const area = await screen.findByRole("region", { name: "群成员执行与授权" });
  expect(await screen.findByRole("heading", { name: "群 来源群 · 远端助手" })).toBeInTheDocument();
  await waitFor(() => expect(area).toHaveFocus());
  expect(screen.queryByRole("option", { name: "worker-only" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "发送" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "会话更多操作" })).not.toBeInTheDocument();
  expect(bridge.remoteSnapshot).toHaveBeenCalledWith(target);
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(bridge.startRemoteHost).not.toHaveBeenCalled();
});
it("retains the exact pending Worker group request focus during route updates", async () => {
  const { bridge, client } = fixture();
  const request = {
    executionId: "group-execution",
    conversationId: "worker",
    requestId: "approval",
    method: "item/commandExecution/requestApproval",
    state: "pending" as const,
    attempt: 1,
    nativeTurnId: "turn",
    params: { command: "echo group" },
  };
  bridge.remoteSnapshot.mockResolvedValue({
    ...target,
    snapshot: {
      ...emptySnapshot(),
      agents: [{ id: "a", engine: "codex", name: "远端助手" }],
      conversations: [
        {
          id: "worker",
          agentId: "a",
          cwd: "/remote/work",
          purpose: { kind: "group-worker", groupId: "group-id", memberId: "worker-member" },
        },
      ],
      pending: [request],
    },
  });
  bridge.remoteAgentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: null });
  const focus = {
    source: workerPendingSource("test-runtime", "host", "instance"),
    conversationId: "worker",
    key: requestKey(request),
  };
  const view = (nonce: number, pending = focus) => (
    <PendingFocusContext.Provider value={pending}>
      <DevicesPage
        client={client}
        desktop={{ status: "ready", instanceId: "test-runtime" }}
        active
        requested={{ hostId: "host", conversationId: "worker", groupName: "来源群", groupId: "group-id", nonce }}
        onLocal={() => {}}
      />
    </PendingFocusContext.Provider>
  );
  const rendered = render(view(1));
  const area = await screen.findByRole("region", { name: "群成员执行与授权" });
  const card = area.querySelector<HTMLElement>("[data-slot=confirmation][data-pending-target]")!;
  await waitFor(() => expect(card).toHaveFocus());
  rendered.rerender(view(2));
  await waitFor(() => expect(card).toHaveFocus());
  const decision = within(card).getByRole("button", { name: "允许本次" });
  decision.focus();
  rendered.rerender(view(3));
  expect(decision).toHaveFocus();
  // A normal group entry (no matching focus) still scrolls and focuses the activity region.
  rendered.rerender(view(4, { ...focus, key: "unrelated" }));
  await waitFor(() => expect(area).toHaveFocus());
  expect(bridge.respondRemote).not.toHaveBeenCalled();
});
it("targets a requested offline device's connection page without automatically starting or authenticating", async () => {
  const { bridge, client } = fixture();
  bridge.remoteHostState.mockResolvedValue({ hostId: "host", phase: "disconnected" });
  render(
    <DevicesPage
      client={client}
      desktop={{ status: "ready", instanceId: "test-runtime" }}
      active
      requested={{ hostId: "host", conversationId: "worker", nonce: 1 }}
      onLocal={() => {}}
    />,
  );
  await screen.findByText("请先显式连接此执行设备，再处理群成员执行与授权。");
  expect(bridge.remoteSnapshot).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(bridge.startRemoteHost).not.toHaveBeenCalled();
});

it("shows separate CLI and model status on the real device details before opening a Worker workspace", async () => {
  const { bridge } = fixture();
  const profile: EngineConfigurationSummary = {
    id: "shared-test-id",
    engine: "codex",
    name: "主端配置",
    model: "primary-model",
    endpointOrigin: "https://fixture.test",
    authentication: "none",
    revision: 2,
  };
  const mainTime = "2026-12-06T12:00:00.000Z";
  const workerTime = "2026-12-07T12:00:00.000Z";
  bridge.engineConfigurations.mockResolvedValue([profile]);
  bridge.remoteEngineConfigurations.mockResolvedValue([
    { ...profile, name: "Worker 配置", model: "worker-model" },
    { ...profile, id: "untested", name: "未测试配置", model: "untested-model", engine: "claude" },
  ]);
  bridge.engineDiagnostics.mockImplementation(async ({ target, command }) => ({
    programs: [
      {
        engine: "codex",
        available: true,
        path: command?.kind === "program" && command.path ? command.path : target ? "/worker/codex" : "/primary/codex",
        version: target ? "2.3.4" : "1.2.3",
      },
      { engine: "claude", available: false },
    ],
    modelChecks: [
      {
        requestId: "prior-check",
        configurationId: profile.id,
        status: target ? "failed" : "passed",
        revision: target ? 1 : 2,
        startedAt: target ? workerTime : mainTime,
      },
    ],
  }));

  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "设备" }));
  expect(await screen.findByText("/primary/codex")).toBeVisible();
  expect(screen.getByText("1.2.3")).toBeVisible();
  expect(screen.getByText("不可用")).toBeVisible();
  expect(await screen.findByText("配置已保存 · primary-model · 修订 2")).toBeVisible();
  expect(screen.getByText(`上次真实模型测试 · 已验证 · ${new Date(mainTime).toLocaleString()}`)).toBeVisible();

  fireEvent.click(await screen.findByRole("button", { name: /工作设备/ }));
  expect(await screen.findByText("/worker/codex")).toBeVisible();
  expect(screen.getByText("2.3.4")).toBeVisible();
  expect(await screen.findByText("配置已保存 · worker-model · 修订 2")).toBeVisible();
  expect(screen.getByText(/旧修订 1，当前修订尚未验证/)).toHaveTextContent(
    `测试失败 · ${new Date(workerTime).toLocaleString()}`,
  );
  expect(screen.getByText(/尚无真实模型测试记录/)).toBeVisible();
  const workerSummary = within(screen.getByRole("region", { name: "引擎配置与模型测试" }));
  expect(workerSummary.queryByText(/primary-model/)).not.toBeInTheDocument();
  expect(bridge.remoteEngineConfigurations).toHaveBeenCalledWith(target);
  expect(bridge.remoteAgentEngineConfiguration).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();

  const form = within(screen.getByRole("form", { name: "Codex 程序设置" }));
  fireEvent.click(form.getByRole("button", { name: "重新检测" }));
  await waitFor(() => expect(form.getByLabelText("指定绝对可执行路径")).toBeEnabled());
  fireEvent.change(form.getByLabelText("指定绝对可执行路径"), { target: { value: "relative" } });
  expect(form.getByRole("button", { name: "检测并使用此路径" })).toBeDisabled();
  fireEvent.change(form.getByLabelText("指定绝对可执行路径"), { target: { value: "/custom/worker/codex" } });
  fireEvent.click(form.getByRole("button", { name: "检测并使用此路径" }));
  expect(await screen.findByText("/custom/worker/codex")).toBeVisible();
  expect(bridge.engineDiagnostics.mock.calls.map(([input]) => input)).toEqual([
    {},
    { target },
    { target, command: { kind: "program", engine: "codex" } },
    { target, command: { kind: "program", engine: "codex", path: "/custom/worker/codex" } },
  ]);
});

it("registers only the selected launch mode from the real Workbench and invalidates previews when it changes", async () => {
  const { bridge } = makeBridge();
  bridge.previewRemoteHost.mockResolvedValue({
    previewId: "preview",
    fingerprint: "SHA256:fixture",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "设备" }));
  fireEvent.click(screen.getByRole("button", { name: "登记远端设备" }));
  for (const [label, value] of [
    ["设备名称", "单文件设备"],
    ["SSH 主机", "ssh.test"],
    ["API 地址（HTTP/HTTPS origin）", "https://api.test"],
    ["SSH 用户名", "user"],
    ["远端应用数据目录", "/data"],
    ["远端令牌文件", "/token"],
    ["远端 Node 路径", "/node"],
    ["远端服务入口", "/entry"],
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const mode = screen.getByLabelText("服务启动方式");
  fireEvent.change(mode, { target: { value: "single-executable" } });
  expect(screen.queryByLabelText("远端 Node 路径")).not.toBeInTheDocument();
  const executable = screen.getByLabelText("远端单文件程序路径");
  expect(executable).toBeRequired();
  fireEvent.change(executable, { target: { value: "/literal program $(false)" } });
  fireEvent.click(screen.getByRole("button", { name: "预览主机指纹" }));
  await screen.findByText("确认 SSH 主机指纹");
  const first = bridge.previewRemoteHost.mock.calls[0]![0];
  expect(first).toMatchObject({ launch: { kind: "single-executable", executable: "/literal program $(false)" } });
  expect(first).not.toHaveProperty("node");
  expect(first).not.toHaveProperty("serverEntry");
  expect(first).not.toHaveProperty("mode");
  fireEvent.click(screen.getByRole("checkbox", { name: "我已核对该主机指纹" }));
  expect(screen.getByRole("button", { name: "确认登记设备" })).not.toBeDisabled();
  fireEvent.change(mode, { target: { value: "node-script" } });
  expect(screen.queryByRole("button", { name: "确认登记设备" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("远端 Node 路径")).toHaveValue("/node");
  expect(screen.queryByLabelText("远端单文件程序路径")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "预览主机指纹" }));
  await screen.findByText("确认 SSH 主机指纹");
  const second = bridge.previewRemoteHost.mock.calls[1]![0];
  expect(second).toMatchObject({ node: "/node", serverEntry: "/entry" });
  expect(second).not.toHaveProperty("launch");
  fireEvent.change(mode, { target: { value: "single-executable" } });
  expect(screen.getByLabelText("远端单文件程序路径")).toHaveValue("/literal program $(false)");
  fireEvent.click(screen.getByRole("button", { name: "预览主机指纹" }));
  await screen.findByText("确认 SSH 主机指纹");
  fireEvent.change(screen.getByLabelText("远端单文件程序路径"), { target: { value: "/changed" } });
  expect(screen.queryByRole("button", { name: "确认登记设备" })).not.toBeInTheDocument();
  expect(bridge.confirmRemoteHost).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("initializes a real desktop owner before child inventory and rereads same-ready owner replacement", async () => {
  const { bridge } = makeBridge();
  bridge.remoteHosts
    .mockResolvedValueOnce([{ ...host, name: "Owner A device" }])
    .mockResolvedValueOnce([{ ...host, name: "Owner B device" }]);
  const client = new DevicesClient(bridge);
  const view = render(
    <DevicesPage client={client} desktop={{ status: "ready", instanceId: "primary-A" }} active onLocal={() => {}} />,
  );
  await waitFor(() => expect(client.getSnapshot().hosts[0]?.name).toBe("Owner A device"));
  expect(client.sources.owner).toBe("primary-A");
  view.rerender(
    <DevicesPage client={client} desktop={{ status: "ready", instanceId: "primary-B" }} active onLocal={() => {}} />,
  );
  await waitFor(() => expect(client.getSnapshot().hosts[0]?.name).toBe("Owner B device"));
  expect(bridge.remoteHosts).toHaveBeenCalledTimes(2);
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
  expect(client.getSnapshot().workspaces).toEqual({});
});
it("does not launch child inventory or writable device flows with an unknown primary identity", async () => {
  const { bridge } = makeBridge();
  const client = new DevicesClient(bridge);
  render(<DevicesPage client={client} desktop={{ status: "ready" }} active onLocal={() => {}} />);
  expect(bridge.remoteHosts).not.toHaveBeenCalled();
  expect(client.sources.ownerAvailable).toBe(false);
});

it("previews an exact Worker stop and reads a lost receipt without dispatching another stop", async () => {
  const { bridge, client } = fixture();
  bridge.previewRemoteStop.mockResolvedValue({
    instanceId: target.instanceId,
    observedAt: new Date().toISOString(),
    execution: { running: 1, queued: 3, pausedQueued: 2, blocked: 2, requests: 1, unknown: 1 },
    plans: { enabled: 1, paused: 0, activeRuns: 1, unknownRuns: 2 },
  });
  bridge.stopRemoteHost.mockRejectedValue(Error("lost response"));
  bridge.reviewRemoteStop.mockResolvedValue({ observation: "unknown" });
  render(
    <DevicesPage client={client} active desktop={{ status: "ready", instanceId: "test-runtime" }} onLocal={() => {}} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: /工作设备/ }));
  const preview = screen.getByRole("button", { name: "确认停止此远端实例" });
  await waitFor(() => expect(preview).toBeEnabled());
  fireEvent.click(preview);
  const before = await screen.findByRole("dialog");
  expect(within(before).getByText(/配置待处理 2/)).toBeVisible();
  expect(within(before).getByText(/结果待核对 2/)).toBeVisible();
  expect(bridge.stopRemoteHost).not.toHaveBeenCalled();
  fireEvent.click(within(before).getByRole("button", { name: "确认停止" }));
  const review = await screen.findByRole("button", { name: "只读核对" });
  fireEvent.click(review);
  await waitFor(() => expect(bridge.reviewRemoteStop).toHaveBeenCalledTimes(1));
  const sent = bridge.stopRemoteHost.mock.calls[0]![0];
  expect(bridge.reviewRemoteStop).toHaveBeenCalledWith({ ...target, operationId: sent.operationId });
  expect(bridge.stopRemoteHost).toHaveBeenCalledTimes(1);
});
it("opens current Worker Agent settings from the function rail without exposing management in its conversation toolbar", async () => {
  const { bridge } = fixture();
  bridge.snapshot.mockResolvedValue({ ...emptySnapshot(), agents: [{ id: "a", name: "主 Agent", engine: "codex" }] });
  const otherTarget = { hostId: "other", instanceId: "other-instance" };
  bridge.remoteHosts.mockResolvedValue([
    host,
    { ...host, id: otherTarget.hostId, apiOrigin: "https://api.example.test:43210" },
  ]);
  bridge.remoteHostState.mockImplementation(async (id) =>
    id === otherTarget.hostId
      ? { ...connected, hostId: id, runtime: { ...connected.runtime!, instanceId: otherTarget.instanceId } }
      : connected,
  );
  bridge.remoteSnapshot.mockImplementation(async (requested) => ({
    ...requested,
    snapshot: {
      ...emptySnapshot(),
      agents: [
        { id: "a", name: requested.hostId === target.hostId ? "远端 Agent A" : "远端 Agent B", engine: "codex" },
      ],
      conversations: [{ id: "worker-c", agentId: "a", cwd: "/tmp", title: "远端会话 A" }],
    },
  }));
  render(<Workbench bridge={bridge} />);
  const rail = within(await screen.findByRole("navigation", { name: "工作台功能" }));
  const devices = rail.getByRole("button", { name: "设备" });
  const settings = rail.getByRole("button", { name: "Agent 设置" });
  const findAgent = (name: RegExp) =>
    waitFor(() => within(screen.getByRole("list", { name: "Agent 配置列表" })).getByRole("button", { name }));
  const chooseDevice = (id: string) =>
    fireEvent.change(screen.getByLabelText("管理执行设备"), { target: { value: id } });
  fireEvent.click(devices);
  const table = within(await screen.findByRole("table", { name: "设备列表" }));
  fireEvent.click((await table.findAllByRole("button", { name: "工作设备" }))[0]!);
  fireEvent.click(await screen.findByRole("button", { name: "打开远端工作区" }));
  await screen.findByLabelText("远端会话");
  expect(screen.queryByRole("button", { name: "配置 Agent" })).toBeNull();
  expect(screen.queryByRole("button", { name: "引擎配置" })).toBeNull();
  expect(screen.queryByRole("button", { name: "新建 Agent" })).toBeNull();
  fireEvent.click(settings);
  expect(await screen.findByRole("heading", { name: "Agent 设置" })).toBeVisible();
  const agentA = await findAgent(/远端 Agent A/);
  expect(agentA).toBeVisible();
  expect(screen.queryByRole("button", { name: /主 Agent/ })).toBeNull();
  expect(settings).toHaveAttribute("aria-current", "page");
  expect(devices).not.toHaveAttribute("aria-current");
  const picker = screen.getByLabelText("管理执行设备");
  expect(picker).toHaveValue("host");
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(agentA);
  fireEvent.change(await screen.findByLabelText("Agent 名称"), { target: { value: "远端未保存" } });
  fireEvent.click(screen.getByRole("button", { name: "选择头像 🦊" }));
  expect(agentA).toBeVisible();
  chooseDevice("other");
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
  const agentB = await findAgent(/远端 Agent B/);
  fireEvent.click(agentB);
  expect(await screen.findByLabelText("Agent 名称")).toHaveValue("远端 Agent B");
  expect(screen.getByRole("button", { name: "选择头像 🦊" })).toHaveAttribute("aria-pressed", "false");
  expect(agentB).toBeVisible();
  chooseDevice("host");
  const returnedAgentA = await findAgent(/远端 Agent A/);
  fireEvent.click(returnedAgentA);
  expect(await screen.findByLabelText("Agent 名称")).toHaveValue("远端未保存");
  expect(screen.getByRole("button", { name: "选择头像 🦊" })).toHaveAttribute("aria-pressed", "true");
  expect(returnedAgentA).toBeVisible();
  chooseDevice("other");
  await findAgent(/远端 Agent B/);
  expect(screen.getByRole("tab", { name: "引擎配置" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "返回远端会话" }));
  await screen.findByLabelText("远端会话");
  fireEvent.click(settings);
  await findAgent(/远端 Agent B/);
  confirm.mockRestore();
  expect(screen.queryByRole("button", { name: /远端 Agent A/ })).toBeNull();
  expect(screen.getByLabelText("管理执行设备")).toHaveValue("other");
  fireEvent.click(devices);
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Agent 设置" })).toBeNull());
  fireEvent.click(settings);
  await findAgent(/远端 Agent B/);
  chooseDevice("");
  expect(await findAgent(/主 Agent/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /远端 Agent B/ })).toBeNull();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("keeps the complete long device name and address available through selection and close", async () => {
  const { bridge, client } = fixture();
  const longName = "engineering-linux-arm64-worker-05";
  const longAddress = "http://engineering-linux-arm64-worker-05.workspace.example.invalid:16789";
  bridge.remoteHosts.mockResolvedValue([{ ...host, name: longName, apiOrigin: longAddress }]);
  render(
    <DevicesPage
      client={client}
      desktop={{ status: "ready", ownership: "owned", instanceId: "test-runtime" }}
      active
      onLocal={() => {}}
    />,
  );
  const table = screen.getByRole("table", { name: "设备列表" });
  const row = await within(table).findByRole("button", { name: longName });
  expect(row).toHaveAttribute("title", longName);
  expect(within(table).getByText(longAddress)).toHaveAttribute("title", longAddress);
  fireEvent.click(row);
  expect(
    within(screen.getByRole("complementary", { name: "设备详情" })).getByRole("heading", { name: longName }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "关闭设备详情" }));
  await waitFor(() => expect(row).toHaveFocus());
  expect(within(table).getByRole("button", { name: longName })).toBeVisible();
});

it("opens native import from this Worker's default settings without authorizing, previewing or writing", async () => {
  const { bridge, client } = fixture();
  render(
    <RemoteWorkspace
      client={client}
      workspace={{ target, snapshot: emptySnapshot(), profiles: [], bindings: {} }}
      connected
      connectionGeneration={1}
      writable
      busy={false}
      pollPaused={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  const importButton = await screen.findByRole("button", { name: "从原生配置导入" });
  expect(importButton).toBeEnabled();
  fireEvent.click(importButton);
  expect(await screen.findByRole("heading", { name: "一次性导入" })).toBeVisible();
  expect(bridge.previewRemoteEngineImport).not.toHaveBeenCalled();
  expect(bridge.selectRemoteEngineSource).not.toHaveBeenCalled();
  expect(bridge.confirmRemoteEngineImport).not.toHaveBeenCalled();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "返回远端设置" }));
  expect(await screen.findByRole("heading", { name: "工作台默认设置" })).toBeVisible();
});

it("does not dispatch a deferred route read after its workspace is closed", async () => {
  const { bridge, client } = fixture();
  const inFlight = deferred<void>();
  const existing = client.run(target.hostId, () => inFlight.promise);
  const route = {
    hostId: target.hostId,
    instanceId: target.instanceId,
    conversationId: "worker",
    groupId: "group",
    nonce: 1,
  };
  const view = render(
    <DevicesPage
      client={client}
      desktop={{ status: "ready", instanceId: "test-runtime" }}
      active
      requested={route}
      onLocal={() => {}}
    />,
  );
  await screen.findByRole("heading", { name: host.name });
  view.unmount();
  inFlight.resolve();
  await existing;
  await Promise.resolve();
  expect(bridge.remoteHostState).not.toHaveBeenCalled();
  expect(bridge.remoteSnapshot).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("serializes automatic Worker diagnostics and configuration reads on the same device", async () => {
  const { bridge, client } = fixture();
  const release = deferred<void>();
  const reads: string[] = [];
  const holdFirst = async (kind: string) => {
    reads.push(kind);
    if (reads.length === 1) await release.promise;
  };
  bridge.engineDiagnostics.mockImplementation(async (input) => {
    if (input.target) await holdFirst("diagnostics");
    return { programs: [], modelChecks: [] };
  });
  bridge.remoteEngineConfigurations.mockImplementation(async () => {
    await holdFirst("configurations");
    return [];
  });
  render(
    <DevicesPage client={client} desktop={{ status: "ready", instanceId: "test-runtime" }} active onLocal={() => {}} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: host.name }));
  await waitFor(() => expect(reads).toHaveLength(1));
  await Promise.resolve();
  expect(reads).toHaveLength(1);
  release.resolve();
  await waitFor(() => expect(reads).toHaveLength(2));
  expect(reads.sort()).toEqual(["configurations", "diagnostics"]);
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("keeps an archived device with a long name identifiable and opens its read-only history", async () => {
  const { bridge, client } = fixture();
  const source = { hostId: "removed", name: "long-device".repeat(18), removedAt: "2026-12-23T00:00:00Z" };
  bridge.remoteDeviceHistory.mockResolvedValue({ sources: [source], records: [] });
  render(
    <DevicesPage client={client} desktop={{ status: "ready", instanceId: "test-runtime" }} active onLocal={() => {}} />,
  );
  const row = await screen.findByRole("button", { name: source.name + " · 已解除登记" });
  expect(row).toHaveAttribute("data-slot", "item");
  expect(row).toHaveAttribute("title", source.name);
  expect(within(row).getByText("已解除登记")).toBeVisible();
  fireEvent.click(row);
  expect(await screen.findByRole("region", { name: "设备已知历史" })).toHaveTextContent(source.name);
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});

it("keeps the accepted Worker profile and clears a lost binding acknowledgement through a read only", async () => {
  const { bridge } = fixture();
  let agent = { id: "a", name: "Worker 原名称", engine: "codex", profileRevision: 1 };
  let boundAgents: { id: string }[] = [];
  const profile: EngineConfigurationSummary = {
    id: "remote-profile",
    engine: "codex",
    revision: 1,
    name: "Worker 连接",
    model: "fixture",
    endpointOrigin: "https://provider.example",
    authentication: "none",
  };
  bridge.remoteSnapshot.mockImplementation(async () => ({
    ...target,
    snapshot: { ...emptySnapshot(), agents: [agent] },
  }));
  bridge.remoteEngineConfigurations.mockImplementation(async () => [{ ...profile, boundAgents }]);
  bridge.updateRemoteAgentProfile.mockImplementationOnce(async (input) => {
    agent = { ...agent, name: input.profile.name, profileRevision: 2 };
    return {
      state: connected,
      operation: { ...operation("accepted", input.requestId), action: "updateAgentProfile", target: agent.id },
      result: agent,
    };
  });
  bridge.selectRemoteEngineConfiguration.mockImplementationOnce(async () => {
    boundAgents = [{ id: agent.id }];
    throw Error("连接保存回执丢失");
  });
  render(<Workbench bridge={bridge} />);
  const rail = within(await screen.findByRole("navigation", { name: "工作台功能" }));
  fireEvent.click(rail.getByRole("button", { name: "设备" }));
  fireEvent.click(
    (
      await within(await screen.findByRole("table", { name: "设备列表" })).findAllByRole("button", { name: "工作设备" })
    )[0],
  );
  fireEvent.click(await screen.findByRole("button", { name: "打开远端工作区" }));
  await screen.findByLabelText("远端 Agent");
  fireEvent.click(rail.getByRole("button", { name: "Agent 设置" }));
  const form = await screen.findByRole("form", { name: "Agent 基本设置" });
  const fields = within(form);
  expect(await fields.findByLabelText("Agent 名称")).toHaveValue("Worker 原名称");
  const select = fields.getByLabelText("连接配置");
  const button = fields.getByRole("button", { name: "保存更改" });
  expect(button).toBeDisabled();
  fireEvent.change(fields.getByLabelText("Agent 名称"), { target: { value: "Worker 新名称" } });
  fireEvent.change(select, { target: { value: profile.id } });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(await fields.findByText(/Agent 资料已保存，连接配置未确认保存/)).toBeVisible();
  expect(bridge.updateRemoteAgentProfile).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      ...target,
      agentId: agent.id,
      profile: { name: "Worker 新名称", avatar: null, expectedRevision: 1 },
    }),
  );
  expect(bridge.selectRemoteEngineConfiguration).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      ...target,
      agentId: agent.id,
      configurationId: profile.id,
    }),
  );
  expect(bridge.updateRemoteAgentProfile.mock.invocationCallOrder[0]).toBeLessThan(
    bridge.selectRemoteEngineConfiguration.mock.invocationCallOrder[0],
  );
  expect(fields.getByLabelText("Agent 名称")).toHaveValue("Worker 新名称");
  expect(button).toBeDisabled();
  expect(fields.queryByText("已绑定所选配置。")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "重新核对连接配置" }));
  await waitFor(() => expect(fields.queryByText(/Agent 资料已保存，连接配置未确认保存/)).not.toBeInTheDocument());
  expect(screen.queryByText(/此操作结果未确认/)).not.toBeInTheDocument();
  expect(screen.queryByText("Agent 设置已保存。")).not.toBeInTheDocument();
  expect(select).toHaveValue(profile.id);
  expect(fields.getByRole("button", { name: "保存更改" })).toBeDisabled();
  expect(bridge.selectRemoteEngineConfiguration).toHaveBeenCalledOnce();
  expect(bridge.updateRemoteAgentProfile).toHaveBeenCalledOnce();
});

it.each([
  ["new-worker-profile", false],
  [null, false],
  ["old-worker-profile", true],
  ["new-worker-profile", true],
] as const)(
  "keeps confirmed Worker binding %s and profile edit %s when the follow-up refresh fails",
  async (configurationId, changeProfile) => {
    const { bridge } = fixture();
    const agent = { id: "a", name: "Worker Assistant", engine: "codex" };
    const original: EngineConfigurationSummary = {
      id: "old-worker-profile",
      engine: "codex",
      revision: 1,
      name: "原连接",
      model: "fixture",
      endpointOrigin: "https://provider.example",
      authentication: "none",
      boundAgents: [{ id: agent.id }],
    };
    bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: { ...emptySnapshot(), agents: [agent] } });
    bridge.remoteEngineConfigurations.mockResolvedValue([
      original,
      { ...original, id: "new-worker-profile", name: "新连接", boundAgents: [] },
    ]);
    bridge.selectRemoteEngineConfiguration.mockImplementationOnce(async (request) => {
      bridge.remoteEngineConfigurations.mockRejectedValue(Error("后续读取连接配置失败"));
      return {
        state: connected,
        operation: { ...operation("accepted", request.requestId), action: "bindEngineConfiguration", target: agent.id },
        result: { agentId: agent.id, configurationId: request.configurationId },
      };
    });
    bridge.updateRemoteAgentProfile.mockImplementationOnce(async (request) => {
      bridge.remoteEngineConfigurations.mockRejectedValue(Error("后续读取连接配置失败"));
      return {
        state: connected,
        operation: { ...operation("accepted", request.requestId), action: "updateAgentProfile", target: agent.id },
        result: {
          ...agent,
          name: request.profile.name,
          avatar: request.profile.avatar ?? undefined,
          profileRevision: 1,
        },
      };
    });
    render(<Workbench bridge={bridge} />);
    const rail = within(await screen.findByRole("navigation", { name: "工作台功能" }));
    fireEvent.click(rail.getByRole("button", { name: "设备" }));
    const table = within(await screen.findByRole("table", { name: "设备列表" }));
    fireEvent.click(await table.findByRole("button", { name: "工作设备" }));
    fireEvent.click(await screen.findByRole("button", { name: "打开远端工作区" }));
    await screen.findByLabelText("远端 Agent");
    fireEvent.click(rail.getByRole("button", { name: "Agent 设置" }));
    const fields = within(await screen.findByRole("form", { name: "Agent 基本设置" }));
    const binding = fields.getByLabelText("连接配置");
    expect(binding).toHaveValue(original.id);
    if (changeProfile) {
      fireEvent.change(fields.getByLabelText("Agent 名称"), { target: { value: "Worker New Name" } });
      fireEvent.click(fields.getByRole("button", { name: "选择头像 🐱" }));
    }
    fireEvent.change(binding, { target: { value: configurationId ?? "" } });
    fireEvent.click(fields.getByRole("button", { name: "保存更改" }));
    await screen.findByText("Agent 设置已保存。");
    expect(binding).toHaveValue(configurationId ?? "");
    expect(fields.getByRole("button", { name: "保存更改" })).toBeDisabled();
    if (configurationId !== original.id)
      expect(bridge.selectRemoteEngineConfiguration).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ ...target, agentId: agent.id, configurationId }),
      );
    else expect(bridge.selectRemoteEngineConfiguration).not.toHaveBeenCalled();
    if (changeProfile) {
      expect(screen.getByRole("heading", { name: "Worker New Name 的配置" })).toBeVisible();
      expect(screen.getByRole("heading", { name: "Worker New Name 的连接配置" })).toBeVisible();
      const row = within(screen.getByRole("list", { name: "Agent 配置列表" })).getByRole("button", {
        name: /Worker New Name/,
      });
      expect(row.querySelector("img")).toBeInTheDocument();
      expect(bridge.updateRemoteAgentProfile).toHaveBeenCalledOnce();
    } else expect(bridge.updateRemoteAgentProfile).not.toHaveBeenCalled();
  },
);

it("prefers a newer verified Worker binding read over the earlier accepted receipt", async () => {
  const { client, bridge } = fixture();
  const agent = { id: "a", name: "Worker Assistant", engine: "codex" };
  const source: EngineConfigurationSummary = {
    id: "profile",
    engine: "codex",
    revision: 1,
    name: "连接",
    model: "fixture",
    endpointOrigin: "https://provider.example",
    authentication: "none",
    boundAgents: [{ id: agent.id }],
  };
  bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: { ...emptySnapshot(), agents: [agent] } });
  bridge.remoteEngineConfigurations.mockResolvedValue([source]);
  expect(await client.refresh(target)).toBe(true);
  bridge.selectRemoteEngineConfiguration.mockImplementationOnce(async (request) => {
    bridge.remoteEngineConfigurations.mockResolvedValue([{ ...source, id: "observed-later" }]);
    return {
      state: connected,
      operation: { ...operation("accepted", request.requestId), action: "bindEngineConfiguration", target: agent.id },
      result: { agentId: agent.id, configurationId: null },
    };
  });
  const scope = client.sources.capture(target, true);
  await client.bindAgentEngineConfiguration(
    { ...target, requestId: "bind", agentId: agent.id, configurationId: null },
    scope,
  );
  expect(client.getSnapshot().workspaces[target.hostId]?.bindings[agent.id]).toBe("observed-later");
  expect(bridge.selectRemoteEngineConfiguration).toHaveBeenCalledOnce();
});
