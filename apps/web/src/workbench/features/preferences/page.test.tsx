import { composerText, replaceComposerText } from "../../test-composer";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DesktopClientSettings } from "@cwb/desktop-contracts";
import { Workbench } from "../../Workbench";
import { emptySnapshot, makeBridge, deferred } from "../../test-bridge";
import { EngineConfigurationsClient } from "../engine-configurations/client";
import { EngineConfigurations } from "../engine-configurations";
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
it.each(["electron", "dashboard"] as const)(
  "%s waits for Server defaults, guides the first Agent in the composer, and permits browsing",
  async (clientKind) => {
    const { bridge } = makeBridge();
    const defaults = deferred<Awaited<ReturnType<typeof bridge.workbenchPreferences>>>();
    bridge.workbenchPreferences.mockReturnValue(defaults.promise);
    render(<Workbench bridge={bridge} clientKind={clientKind} />);
    await screen.findByText("正在读取当前主 Server 的默认设置…");
    expect(screen.queryByRole("button", { name: "创建第一个 Agent" })).not.toBeInTheDocument();
    await act(async () =>
      defaults.resolve({
        preferences: { revision: 2, defaultAgentId: null, defaultCwd: "/server/empty", onboardingHandled: true },
        nativeDefaults: { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" },
      }),
    );
    expect(await screen.findByLabelText("第一条消息")).toHaveAttribute("contenteditable", "true");
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    expect(screen.getByText("默认工作目录 · /server/empty")).toBeVisible();
    expect(screen.getByRole("button", { name: "创建第一个 Agent" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "知识库" }));
    expect(await screen.findByRole("heading", { name: "知识库" })).toBeVisible();
    expect(bridge.previewCodexImport).not.toHaveBeenCalled();
    expect(bridge.saveWorkbenchPreferences).not.toHaveBeenCalled();
    expect(bridge.startConversation).not.toHaveBeenCalled();
  },
);

it("a saved Agent without a default can set defaults, or create an ordinary draft", async () => {
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "existing", engine: "codex", name: "已有助理" }],
  });
  render(<Workbench bridge={bridge} />);
  expect(await screen.findByLabelText("第一条消息")).toHaveAttribute("contenteditable", "true");
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "创建第一个 Agent" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "新建会话" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "设置会话默认值" }));
  expect(await screen.findByLabelText("默认 Agent")).toHaveValue("");
  expect(bridge.startConversation).not.toHaveBeenCalled();
});

it("keeps an unavailable default Agent selected and offers device repair in both new-chat entries", async () => {
  const snapshot = emptySnapshot();
  snapshot.agents = [
    { id: "other", engine: "claude", name: "另一个助理" },
    { id: "default", engine: "codex", name: "当前默认" },
  ];
  snapshot.engines = snapshot.engines.map((engine) => ({ ...engine, available: engine.id !== "codex" }));
  const { bridge } = makeBridge(snapshot);
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 3, defaultAgentId: "default", defaultCwd: "/server/work", onboardingHandled: true },
    nativeDefaults: { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" },
  });
  bridge.agentEngineConfiguration.mockImplementation(async (agentId) => ({ agentId, configurationId: "profile" }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByText("此 Agent 的引擎当前不可用。");
  expect(
    within(screen.getByRole("radiogroup", { name: "Agent" })).getByRole("radio", {
      name: "当前默认 · Codex",
      checked: true,
    }),
  ).toBeVisible();
  replaceComposerText(screen.getByLabelText("第一条消息"), "不可用引擎草稿");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  replaceComposerText(screen.getByLabelText("第一条消息"), "");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  const newChat = within(screen.getByRole("heading", { name: /^对话/ }).parentElement!).getByRole("button", {
    name: "新建会话",
  });
  fireEvent.click(newChat);
  await screen.findByRole("button", { name: "新会话更多操作" });
  expect(
    within(screen.getByRole("radiogroup", { name: "Agent" })).getByRole("radio", {
      name: "当前默认 · Codex",
      checked: true,
    }),
  ).toBeVisible();
  replaceComposerText(screen.getByLabelText("第一条消息"), "不可用引擎草稿");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  expect(screen.queryByText(/直接发送第一条消息/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "检查执行设备" }));
  expect(await screen.findByRole("heading", { name: "设备" })).toBeVisible();
  expect(bridge.startConversation).not.toHaveBeenCalled();
});

it("a client adopts another client's first Agent and waits for fresh defaults after changing Server", async () => {
  const { bridge, emit, states } = makeBridge();
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByRole("button", { name: "创建第一个 Agent" });
  replaceComposerText(screen.getByLabelText("第一条消息"), "待完成设置的草稿");
  const agent = { id: "shared", engine: "codex", name: "共享助理" } as const;
  const nativeDefaults = { codexConfig: "/config", codexAuth: "/auth", claudeConfig: "/claude" };
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 1, defaultAgentId: agent.id, defaultCwd: "/shared", onboardingHandled: false },
    nativeDefaults,
  });
  bridge.agentEngineConfiguration.mockImplementation(async (agentId) => ({ agentId, configurationId: "profile" }));
  act(() => emit({ sequence: 12, event: { type: "agent.created", agent } }));
  expect(await screen.findByRole("textbox", { name: /工作目录/ })).toHaveValue("/shared");
  expect(composerText(screen.getByLabelText("第一条消息"))).toBe("待完成设置的草稿");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  replaceComposerText(screen.getByLabelText("第一条消息"), "");
  expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeDisabled();
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 2, defaultAgentId: agent.id, defaultCwd: "/shared/new", onboardingHandled: false },
    nativeDefaults,
  });
  fireEvent.focus(window);
  await waitFor(() => expect(screen.getByRole("textbox", { name: /工作目录/ })).toHaveValue("/shared/new"));
  replaceComposerText(screen.getByLabelText("第一条消息"), "原 Server 草稿");
  const next = deferred<Awaited<ReturnType<typeof bridge.workbenchPreferences>>>();
  bridge.workbenchPreferences.mockReturnValue(next.promise);
  bridge.snapshot.mockResolvedValue({ ...emptySnapshot(), agents: [agent] });
  act(() => {
    for (const state of states) state({ instanceId: "other-runtime", status: "ready", ownership: "attached" });
  });
  await screen.findByText("正在读取当前主 Server 的默认设置…");
  expect(screen.queryByDisplayValue("/shared/new")).not.toBeInTheDocument();
  await act(async () =>
    next.resolve({
      preferences: { revision: 0, defaultAgentId: null, defaultCwd: "/other", onboardingHandled: true },
      nativeDefaults,
    }),
  );
  expect(composerText(await screen.findByLabelText("第一条消息"))).toBe("");
  expect(screen.getByLabelText("第一条消息")).toHaveAttribute("contenteditable", "true");
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  expect(screen.getByText("默认工作目录 · /other")).toBeVisible();
  expect(bridge.startConversation).not.toHaveBeenCalled();
});
it("real workbench opens directly with configured defaults and persists explicit changes", async () => {
  const snapshot = emptySnapshot();
  snapshot.agents = [
    { id: "a", engine: "codex", name: "助理甲" },
    { id: "b", engine: "codex", name: "助理乙" },
  ];
  const { bridge } = makeBridge(snapshot);
  bridge.workbenchPreferences.mockResolvedValue({
    preferences: { revision: 0, defaultAgentId: "b", defaultCwd: "/server/workspace", onboardingHandled: false },
    nativeDefaults: {
      codexConfig: "/server/.codex/config.toml",
      codexAuth: "/server/.codex/auth.json",
      claudeConfig: "/server/.claude/settings.json",
    },
  });
  render(<Workbench bridge={bridge} />);
  expect(await screen.findByLabelText("第一条消息")).toHaveAttribute("contenteditable", "true");
  expect(await screen.findByRole("textbox", { name: /工作目录/ })).toHaveValue("/server/workspace");
  expect(bridge.saveWorkbenchPreferences).not.toHaveBeenCalled();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  expect(await screen.findByLabelText("默认 Agent")).toHaveValue("b");
  expect(screen.getByLabelText("默认工作目录")).toHaveValue("/server/workspace");
  fireEvent.change(screen.getByLabelText("默认 Agent"), { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "保存默认设置" }));
  await waitFor(() =>
    expect(bridge.saveWorkbenchPreferences).toHaveBeenCalledWith({
      expectedRevision: 0,
      defaultAgentId: "a",
      defaultCwd: "/server/workspace",
      onboardingHandled: false,
    }),
  );
});
it("default paths acquire purpose authorization only through an explicit preview and never import on mount", async () => {
  const { bridge } = makeBridge();
  bridge.selectPrimarySource.mockImplementation(async (input) => ({
    purpose: input.purpose,
    path: input.path,
    instanceId: "test-runtime",
  }));
  render(
    <EngineConfigurations
      bridge={bridge}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/execution/.codex/config.toml",
        codexAuth: "/execution/.codex/auth.json",
        claudeConfig: "/execution/.claude/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  expect(bridge.selectPrimarySource).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/execution/.codex/config.toml");
  expect(screen.getByLabelText("auth.json（可选）")).toHaveValue("/execution/.codex/auth.json");
  expect(screen.queryByRole("button", { name: /授权使用建议/ })).not.toBeInTheDocument();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() =>
    expect(bridge.previewCodexImport).toHaveBeenCalledWith({
      configPath: "/execution/.codex/config.toml",
      authPath: "/execution/.codex/auth.json",
    }),
  );
  expect(bridge.selectPrimarySource.mock.calls.map(([input]) => input)).toEqual([
    { purpose: "codex-config", path: "/execution/.codex/config.toml" },
    { purpose: "codex-auth", path: "/execution/.codex/auth.json" },
  ]);
  expect(bridge.selectPrimarySource.mock.invocationCallOrder.at(-1)).toBeLessThan(
    bridge.previewCodexImport.mock.invocationCallOrder[0]!,
  );
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});

it("uses the canonical selection path and never authorizes an explicitly cleared optional auth", async () => {
  const { bridge } = makeBridge();
  bridge.previewCodexImport.mockResolvedValue({
    id: "canonical-preview",
    supported: true,
    model: "codex-model",
    endpointOrigin: "https://api.example.test",
    authentication: "api-key",
    issues: [],
    exclusions: [],
  });
  bridge.selectPrimarySource.mockImplementation(async (input) => ({
    ...input,
    path: "/canonical/config.toml",
    instanceId: "one",
  }));
  render(
    <EngineConfigurations
      bridge={bridge}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/suggested/config.toml",
        codexAuth: "/suggested/auth.json",
        claudeConfig: "/suggested/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  fireEvent.change(screen.getByLabelText("auth.json（可选）"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() => expect(bridge.previewCodexImport).toHaveBeenCalledWith({ configPath: "/canonical/config.toml" }));
  expect(bridge.selectPrimarySource).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/canonical/config.toml");
  const preview = await screen.findByRole("region", { name: "导入预览" });
  expect(preview).toHaveTextContent("当前主 Server");
  expect(preview).toHaveTextContent("/canonical/config.toml");
  expect(preview).toHaveTextContent("未选择");
  expect(preview).toHaveTextContent("codex-model");
  expect(preview).toHaveTextContent("https://api.example.test");
  expect(preview).toHaveTextContent("API Key");
  fireEvent.click(within(preview).getByRole("button", { name: "取消导入" }));
  expect(preview).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "预览导入" })).toHaveFocus();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
  expect(bridge.createEngineConfiguration).not.toHaveBeenCalled();
});
it("rejects a pending primary authorization after the execution instance changes", async () => {
  const { bridge } = makeBridge(),
    client = new EngineConfigurationsClient(bridge);
  client.connectSource({ status: "ready", instanceId: "old" });
  const late = deferred<Awaited<ReturnType<typeof bridge.selectPrimarySource>>>();
  bridge.selectPrimarySource.mockReturnValue(late.promise);
  render(
    <EngineConfigurations
      client={client}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/old/config.toml",
        codexAuth: "/old/auth.json",
        claudeConfig: "/old/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() => expect(bridge.selectPrimarySource).toHaveBeenCalledOnce());
  await act(async () => {
    client.connectSource({ status: "ready", instanceId: "new" });
    late.resolve({ purpose: "codex-config", path: "/old/config.toml", instanceId: "old" });
  });
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  expect(client.getState().importPaths).toEqual({});
  expect(client.getState().preview).toBeUndefined();
});
it("discards an in-flight primary preview when its instance changes after authorization", async () => {
  const { bridge } = makeBridge(),
    client = new EngineConfigurationsClient(bridge);
  client.connectSource({ status: "ready", instanceId: "old" });
  bridge.selectPrimarySource.mockImplementation(async (input) => ({ ...input, instanceId: "old" }));
  const late = deferred<Awaited<ReturnType<typeof bridge.previewCodexImport>>>();
  bridge.previewCodexImport.mockReturnValue(late.promise);
  render(
    <EngineConfigurations
      client={client}
      active
      ready
      onChanged={() => {}}
      nativeDefaults={{
        codexConfig: "/old/config.toml",
        codexAuth: "/old/auth.json",
        claudeConfig: "/old/settings.json",
      }}
      authorizeSource={bridge.selectPrimarySource}
    />,
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await waitFor(() => expect(bridge.previewCodexImport).toHaveBeenCalledOnce());
  await act(async () => {
    client.connectSource({ status: "ready", instanceId: "new" });
    late.resolve({ id: "old-preview", supported: true, authentication: "api-key", issues: [], exclusions: [] });
  });
  expect(client.getState().preview).toBeUndefined();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});

it("stores Dashboard appearance locally and applies font and scale on the real Workbench", async () => {
  localStorage.removeItem("cwb-workbench-appearance");
  const { bridge } = makeBridge();
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  fireEvent.click(screen.getByRole("button", { name: "外观" }));
  fireEvent.change(screen.getByLabelText("界面缩放"), { target: { value: "125" } });
  fireEvent.change(screen.getByLabelText("聊天字号"), { target: { value: "19" } });
  expect(document.documentElement.style.getPropertyValue("--workbench-scale")).toBe("1.25");
  expect(document.documentElement.style.getPropertyValue("--conversation-font-size")).toBe("19px");
  expect(JSON.parse(localStorage.getItem("cwb-workbench-appearance")!)).toEqual({ scale: 125, font: 19 });
  fireEvent.click(screen.getByRole("button", { name: "通用设置" }));
  expect(screen.queryByText("关闭主窗口时")).not.toBeInTheDocument();
  expect(screen.queryByText("登录时启动工作台")).not.toBeInTheDocument();
  localStorage.removeItem("cwb-workbench-appearance");
  document.documentElement.style.removeProperty("--workbench-scale");
  document.documentElement.style.removeProperty("--conversation-font-size");
});

it("uses desktop client capabilities and keeps the local system notification toggle usable", async () => {
  const notificationKey = "cwb-client-notifications-electron";
  localStorage.removeItem(notificationKey);
  const f = makeBridge();
  const settings = {
    version: "9.8.7",
    electronVersion: "45.2.3",
    platform: "linux",
    dataDirectory: "/isolated/data",
    closeBehavior: "minimize" as const,
  };
  const changes: unknown[] = [];
  render(
    <Workbench
      bridge={{
        ...f.bridge,
        desktopClientSettings: async () => settings,
        changeDesktopClientSettings: async (input) => {
          changes.push(input);
          return { ...settings, closeBehavior: "quit" };
        },
      }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  const close = await screen.findByLabelText("关闭主窗口时");
  fireEvent.change(close, { target: { value: "quit" } });
  await waitFor(() => expect(close).toHaveValue("quit"));
  expect(changes).toEqual([{ kind: "close-behavior", value: "quit" }]);
  expect(screen.queryByText("登录时启动工作台")).not.toBeInTheDocument();
  const notifications = screen.getByRole("switch", { name: "系统通知" });
  expect(notifications).toBeChecked();
  fireEvent.click(notifications);
  expect(notifications).not.toBeChecked();
  expect(screen.getByRole("switch", { name: "执行完成时也提醒" })).toBeDisabled();
  expect(JSON.parse(localStorage.getItem(notificationKey)!)).toEqual({ enabled: false, completed: false });
  fireEvent.click(screen.getByRole("button", { name: "关于" }));
  expect(screen.getByText("版本 9.8.7 · Electron 45.2.3 · linux")).toBeVisible();
  expect(screen.getByText("/isolated/data")).toBeVisible();
  localStorage.removeItem(notificationKey);
});

it("applies a supported login switch once and waits for the native result", async () => {
  const { bridge } = makeBridge();
  const settings: DesktopClientSettings = {
    version: "9.8.7",
    electronVersion: "45.2.3",
    platform: "darwin",
    dataDirectory: "/isolated/data",
    openAtLogin: false,
    closeBehavior: "minimize",
  };
  const result = deferred<DesktopClientSettings>();
  const changes: unknown[] = [];
  render(
    <Workbench
      bridge={{
        ...bridge,
        desktopClientSettings: async () => settings,
        changeDesktopClientSettings: (change) => {
          changes.push(change);
          return result.promise;
        },
      }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  const login = await screen.findByRole("switch", { name: "登录时启动工作台" });
  expect(login).not.toBeChecked();
  fireEvent.click(screen.getByText("登录时启动工作台"));
  expect(login).toBeDisabled();
  expect(login).not.toBeChecked();
  fireEvent.click(login);
  expect(changes).toEqual([{ kind: "open-at-login", value: true }]);
  await act(async () => result.resolve({ ...settings, openAtLogin: true }));
  expect(login).toBeEnabled();
  expect(login).toBeChecked();
});

it.each(["electron", "dashboard"] as const)("shows avatar attribution in the %s About page", async (clientKind) => {
  const { bridge } = makeBridge();
  const openPreviewAddress = vi.fn<(input: { address: string }) => Promise<void>>().mockResolvedValue(undefined);
  render(<Workbench bridge={{ ...bridge, openPreviewAddress }} clientKind={clientKind} />);
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  expect(screen.queryByRole("link", { name: "OpenMoji" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "关于" }));
  const source = await screen.findByRole("link", { name: "OpenMoji" });
  const license = screen.getByRole("link", { name: "CC BY-SA 4.0" });
  expect(source).toHaveAttribute("href", "https://openmoji.org/");
  expect(license).toHaveAttribute("href", "https://creativecommons.org/licenses/by-sa/4.0/");
  expect(openPreviewAddress).not.toHaveBeenCalled();
  if (clientKind === "dashboard") {
    expect(source).toHaveAttribute("target", "_blank");
    expect(license).toHaveAttribute("target", "_blank");
    expect(source).toHaveAttribute("rel", "noopener noreferrer");
    expect(license).toHaveAttribute("rel", "noopener noreferrer");
    return;
  }
  fireEvent.click(license);
  await waitFor(() =>
    expect(openPreviewAddress).toHaveBeenCalledExactlyOnceWith({ address: license.getAttribute("href") }),
  );
  openPreviewAddress.mockRejectedValueOnce(new Error("injected open failure"));
  fireEvent.click(source);
  expect(await screen.findByText("无法打开链接，请复制地址。")).toBeVisible();
  expect(openPreviewAddress).toHaveBeenLastCalledWith({ address: source.getAttribute("href") });
  fireEvent.click(source);
  await waitFor(() => expect(screen.queryByText("无法打开链接，请复制地址。")).not.toBeInTheDocument());
});
