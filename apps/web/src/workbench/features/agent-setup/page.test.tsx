import { replaceComposerText } from "../../test-composer";
import { Toaster, toast } from "../../components/ui/sonner";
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
  expect(screen.queryByRole("button", { name: "更多设置" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("引擎配置")).toHaveValue("p");
  expect(screen.getByRole("checkbox", { name: "首个 Agent 自动设为默认" })).toBeChecked();
  fireEvent.change(within(screen.getByRole("form", { name: "新建 Agent" })).getByLabelText("名称"), {
    target: { value: "默认助手" },
  });
  fireEvent.click(screen.getByRole("button", { name: "创建 Agent" }));
  await screen.findByLabelText("第一条消息");
  expect(bridge.startConversation).not.toHaveBeenCalled();
  replaceComposerText(screen.getByLabelText("第一条消息"), "开始");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送并开始会话" })).toBeEnabled());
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
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "" } });
  expect(screen.getByRole("img", { name: "当前头像" })).toHaveTextContent("A");
  expect(screen.getByRole("button", { name: "选择头像 名称首字" })).toHaveTextContent("A");
  expect(screen.queryByRole("link", { name: "OpenMoji" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "保留名字" } });
  expect(screen.getByRole("img", { name: "当前头像" })).toHaveTextContent("保");
  expect(screen.getByRole("button", { name: "选择头像 名称首字" })).toHaveTextContent("保");
  expect(screen.queryByRole("combobox", { name: "引擎配置" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "选择头像 🐱" }));
  fireEvent.click(screen.getByRole("button", { name: "导入或新建引擎配置" }));
  expect(configure).toHaveBeenCalledOnce();
  page.unmount();
  const next = render(<CreateAgent {...props} />);
  expect(screen.getByRole("button", { name: "选择头像 🐱" })).toHaveAttribute("aria-pressed", "true");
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

it("submits the basic creation draft once without reading optional resource settings", async () => {
  const { bridge } = makeBridge();
  bridge.engineConfigurations.mockResolvedValue([profile as never]);
  bridge.setupAgent.mockImplementation(async (intent) => ({
    state: "accepted",
    intent,
    agent: { id: intent.agentId, engine: intent.engine, name: intent.name },
    configurationId: intent.configurationId,
  }));
  const created = vi.fn();
  render(
    <CreateAgent bridge={bridge} engines={emptySnapshot().engines} firstAgent onCreated={created} onCancel={vi.fn()} />,
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
  expect(screen.getByLabelText("名称")).toHaveValue("Codex 助理");
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "产品助理" } });
  fireEvent.click(screen.getByRole("button", { name: "选择头像 🐼" }));
  expect(screen.queryByRole("button", { name: "更多设置" })).not.toBeInTheDocument();
  expect(screen.queryByRole("tablist", { name: "创建设置" })).not.toBeInTheDocument();
  expect(bridge.skillResources).not.toHaveBeenCalled();
  expect(bridge.mcpResources).not.toHaveBeenCalled();
  expect(screen.getByLabelText("名称")).toHaveValue("产品助理");
  expect(screen.getByLabelText("引擎配置")).toHaveValue("p");
  expect(bridge.setupAgent).not.toHaveBeenCalled();
  const submit = screen.getByRole("button", { name: "创建 Agent" });
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  await waitFor(() => expect(created).toHaveBeenCalledOnce());
  expect(bridge.setupAgent).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: "产品助理",
      avatar: "🐼",
      engine: "codex",
      configurationId: "p",
      setDefault: true,
    }),
  );
  const [intent] = bridge.setupAgent.mock.calls[0]!;
  for (const field of ["initialPrompt", "initialMemory", "resourceIds"]) expect(intent).not.toHaveProperty(field);
});

it("returns from engine management to its current source without losing the creation draft", async () => {
  const { bridge } = makeBridge(emptySnapshot());
  render(<Workbench bridge={bridge} />);
  const first = await screen.findByRole("button", { name: "创建第一个 Agent" });
  await waitFor(() => expect(first).toBeEnabled());
  fireEvent.click(first);
  fireEvent.change(await screen.findByLabelText("名称"), { target: { value: "原创建草稿" } });
  fireEvent.click(screen.getByRole("button", { name: "导入或新建引擎配置" }));
  const back = await screen.findByRole("button", { name: "返回新建 Agent" });
  const actions = screen.getByRole("group", { name: "引擎配置操作" });
  expect(actions.firstElementChild).toBe(back);
  expect(within(actions).getByRole("tab", { name: "新建配置", selected: false })).toBeVisible();
  expect(within(actions).getByRole("tab", { name: "从原生配置导入", selected: true })).toBeVisible();
  fireEvent.click(back);
  expect(await screen.findByLabelText("名称")).toHaveValue("原创建草稿");
  fireEvent.click(screen.getByRole("button", { name: "导入或新建引擎配置" }));
  await screen.findByRole("button", { name: "返回新建 Agent" });
  fireEvent.click(screen.getByRole("button", { name: "Agent 设置" }));
  const fromSettings = await screen.findByRole("tab", { name: "引擎配置" });
  fireEvent.mouseDown(fromSettings, { button: 0 });
  expect(await screen.findByRole("heading", { name: "引擎配置" })).toBeVisible();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Agent 配置" }), { button: 0 });
  expect(await screen.findByRole("heading", { name: "Agent 设置" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "返回新建 Agent" })).not.toBeInTheDocument();
});

it("creates an ordinary Agent from settings and opens its real details with document and resource tabs", async () => {
  const snapshot = emptySnapshot();
  snapshot.agents.push({ id: "existing", engine: "codex", name: "已登记助手" });
  const { bridge } = makeBridge(snapshot);
  bridge.setupAgent.mockImplementation(async (intent) => {
    const agent = { id: intent.agentId, engine: intent.engine, name: intent.name };
    snapshot.agents.push(agent);
    return { state: "accepted", intent, agent, configurationId: intent.configurationId };
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: "新建 Agent" }));
  const form = await screen.findByRole("form", { name: "新建 Agent" });
  expect(within(form).queryByRole("button", { name: "更多设置" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "返回 Agent 设置" })).toBeVisible();
  expect(within(form).getByRole("button", { name: "导入或新建引擎配置" })).toBeVisible();
  fireEvent.change(within(form).getByLabelText("名称"), { target: { value: "新登记助手" } });
  const submit = within(form).getByRole("button", { name: "创建 Agent" });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  expect(await screen.findByRole("tab", { name: "提示词与记忆" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Skills 与 MCP" })).toBeVisible();
  expect(screen.queryByRole("form", { name: "新建 Agent" })).not.toBeInTheDocument();
  expect(bridge.setupAgent).toHaveBeenCalledOnce();
});

it("warns once after read-only recovery of an accepted creation without replaying the write", async () => {
  const { bridge } = makeBridge();
  const client = new AgentSetupClient(bridge);
  const created = vi.fn();
  const notify = vi.spyOn(toast, "warning");
  try {
    bridge.setupAgent.mockRejectedValueOnce(Error("lost creation reply"));
    const form = (key: number) => (
      <>
        <Toaster />
        <CreateAgent
          key={key}
          bridge={bridge}
          client={client}
          engines={emptySnapshot().engines}
          onCreated={created}
          onCancel={vi.fn()}
        />
      </>
    );
    const view = render(form(0));
    const submit = screen.getByRole("button", { name: "创建 Agent" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    const check = await screen.findByRole("button", { name: "只读核对原 Agent 创建" });
    expect(notify).not.toHaveBeenCalled();
    const [intent] = bridge.setupAgent.mock.calls[0]!;
    bridge.agentSetupReceipt.mockResolvedValue({
      state: "accepted",
      intent,
      configurationId: intent.configurationId,
      agent: { id: intent.agentId, name: intent.name, engine: intent.engine },
      resourceWarning: { skippedSkills: 1, duplicateSkills: 2, skippedMcp: 3, limit: "skill-budget" },
    });
    fireEvent.click(check);
    const warning = await screen.findByText(
      /Agent 已创建.*1 项不可用 Skill.*2 项原生名称重复的 Skill.*3 项命令不可用的 MCP.*初始清单为空/,
    );
    expect(warning.closest("[data-sonner-toast]")).toHaveAttribute("data-type", "warning");
    expect(created).toHaveBeenCalledOnce();
    view.rerender(form(1));
    expect(notify).toHaveBeenCalledOnce();
    expect(bridge.setupAgent).toHaveBeenCalledOnce();
    expect(bridge.agentSetupReceipt).toHaveBeenCalledOnce();
  } finally {
    notify.mockRestore();
  }
});
