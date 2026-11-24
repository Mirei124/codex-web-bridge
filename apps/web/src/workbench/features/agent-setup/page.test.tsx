import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workbench } from "../../Workbench";
import { CreateAgent } from "../create-forms";
import { makeBridge, emptySnapshot } from "../../test-bridge";
import { AgentSetupClient } from "./client";
afterEach(cleanup);
const profile = {
  id: "p",
  revision: 1,
  engine: "codex",
  name: "现有连接",
  model: "model",
  authentication: "none",
  endpoint: "fixture",
} as const;
it("actual first-Agent flow selects existing config/default and reaches a message-ready composer with the new prefs revision", async () => {
  const snapshot = emptySnapshot(),
    { bridge } = makeBridge(snapshot);
  bridge.engineConfigurations.mockResolvedValue([profile as never]);
  let prefs = {
    revision: 0,
    defaultAgentId: null as string | null,
    defaultCwd: "/workspace",
    onboardingHandled: false,
  };
  bridge.workbenchPreferences.mockImplementation(async () => ({
    preferences: prefs,
    nativeDefaults: {
      codexConfig: "/server/.codex/config.toml",
      codexAuth: "/server/.codex/auth.json",
      claudeConfig: "/server/.claude/settings.json",
    },
  }));
  bridge.setupAgent.mockImplementation(async (intent) => {
    const agent = { id: intent.agentId, engine: intent.engine, name: intent.name };
    snapshot.agents.push(agent);
    prefs = { ...prefs, revision: 1, defaultAgentId: agent.id };
    return { state: "accepted", intent, agent, configurationId: intent.configurationId, preferences: prefs };
  });
  bridge.agentEngineConfiguration.mockImplementation(async (agentId) => ({ agentId, configurationId: "p" }));
  render(<Workbench bridge={bridge} />);
  const begin = await screen.findByRole("button", { name: "创建第一个 Agent" });
  await waitFor(() => expect(begin).toBeEnabled());
  fireEvent.click(begin);
  await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
  expect(screen.getByLabelText("引擎配置")).toHaveValue("p");
  expect(screen.getByRole("checkbox", { name: /设为默认 Agent/ })).toBeChecked();
  fireEvent.change(within(screen.getByRole("form", { name: "新建 Agent" })).getByLabelText("名称"), {
    target: { value: "默认助手" },
  });
  fireEvent.click(screen.getByRole("button", { name: "创建 Agent" }));
  await screen.findByLabelText("第一条消息");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
  expect(bridge.startConversation).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("第一条消息"), { target: { value: "开始" } });
  fireEvent.click(screen.getByRole("button", { name: "发送并开始会话" }));
  await waitFor(() =>
    expect(bridge.startConversation).toHaveBeenCalledWith(
      expect.objectContaining({ preferencesRevision: 1, input: "开始" }),
    ),
  );
  expect(bridge.createAgent).not.toHaveBeenCalled();
});
it("setup draft survives an import detour and unknown result remains locked after remount", async () => {
  const { bridge } = makeBridge(),
    client = new AgentSetupClient(bridge),
    created = vi.fn(),
    configure = vi.fn();
  client.connect({ status: "ready", instanceId: "test-runtime" });
  const props = {
    bridge,
    client,
    engines: emptySnapshot().engines,
    onCreated: created,
    onCancel: vi.fn(),
    onConfigure: configure,
  };
  const page = render(<CreateAgent {...props} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "保留名字" } });
  fireEvent.click(screen.getByRole("button", { name: "导入或新建引擎配置" }));
  expect(configure).toHaveBeenCalledOnce();
  page.unmount();
  const next = render(<CreateAgent {...props} />);
  expect(screen.getByLabelText("名称")).toHaveValue("保留名字");
  await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
  bridge.setupAgent.mockRejectedValueOnce(Error("lost"));
  fireEvent.click(screen.getByRole("button", { name: "创建 Agent" }));
  await screen.findByRole("button", { name: "只读核对原 Agent 创建" });
  next.unmount();
  render(<CreateAgent {...props} />);
  expect(screen.getByRole("button", { name: "创建 Agent" })).toBeDisabled();
  expect(screen.getByLabelText("名称")).toHaveValue("保留名字");
  expect(bridge.setupAgent).toHaveBeenCalledTimes(1);
});
