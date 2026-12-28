import { replaceComposerText } from "../test-composer";
import { Toaster } from "../components/ui/sonner";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EngineConfigurationSummary, StoredPendingRequest } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot } from "../test-bridge";
import { EngineConfigurations } from "./engine-configurations";
import { AgentBasicSettings } from "./agent-basic-settings";
import { usePrimaryAgentBinding, type PrimaryAgentBindingOptions } from "./engine-binding";
import { CreateAgent } from "./create-forms";
import { PendingRequest } from "./requests";
import { Workbench } from "../Workbench";
function EngineBinding({
  agentId,
  engine = "codex",
  ready,
  ...options
}: PrimaryAgentBindingOptions & { agentId: string; engine?: string; ready: boolean }) {
  const binding = usePrimaryAgentBinding(options, agentId, engine);
  return <AgentBasicSettings agent={{ id: agentId, engine }} ready={ready} binding={binding} />;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const profile: EngineConfigurationSummary = {
  id: "abcdef12-1234-4123-8123-abcdef123456",
  revision: 1,
  engine: "claude",
  name: "Claude fixture",
  model: "claude-sonnet-4-6",
  endpointOrigin: "https://provider.example",
  authentication: "api-key",
};
it("creates Claude profiles with no Codex-only fields and preserves separate new-profile drafts", async () => {
  const { bridge } = makeBridge();
  bridge.createEngineConfiguration.mockImplementation(async (input) => ({ ...profile, id: input.id }));
  render(
    <>
      <Toaster />
      <EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />
    </>,
  );
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "Codex draft" } });
  fireEvent.change(screen.getByLabelText("配置引擎"), { target: { value: "claude" } });
  expect(screen.queryByLabelText("推理档位")).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "无认证" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "Claude draft" } });
  fireEvent.change(screen.getByLabelText("配置引擎"), { target: { value: "codex" } });
  expect(screen.getByLabelText("配置名称")).toHaveValue("Codex draft");
  fireEvent.change(screen.getByLabelText("配置引擎"), { target: { value: "claude" } });
  expect(screen.getByLabelText("配置名称")).toHaveValue("Claude draft");
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "claude-sonnet-4-6" } });
  fireEvent.change(screen.getByLabelText("Messages 服务地址"), {
    target: { value: "https://provider.example/custom" },
  });
  fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "fixture-write-only-key" } });
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  await screen.findByText("已保存，下一轮执行使用新配置。");
  expect(bridge.createEngineConfiguration.mock.calls[0]![0]).toMatchObject({
    engine: "claude",
    authentication: { kind: "api-key", key: "fixture-write-only-key" },
  });
  expect(bridge.createEngineConfiguration.mock.calls[0]![0]).not.toHaveProperty("reasoningEffort");
  expect(screen.getByLabelText("配置引擎")).toBeDisabled();
  expect(screen.queryByLabelText("API Key")).not.toBeInTheDocument();
});
it("imports Claude through its own picked settings file and confirmation capability without any auth-file input", async () => {
  const { bridge } = makeBridge();
  bridge.chooseNativeEngineFile.mockResolvedValue("/fixture/settings.json");
  bridge.previewClaudeImport.mockResolvedValue({
    id: "preview",
    supported: true,
    authentication: "api-key",
    model: profile.model,
    endpointOrigin: profile.endpointOrigin,
    issues: [],
    exclusions: [],
  });
  bridge.confirmClaudeImport.mockResolvedValue(profile);
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  fireEvent.change(screen.getByLabelText("导入引擎"), { target: { value: "claude" } });
  expect(screen.queryByLabelText("auth.json（可选）")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "选择配置文件" }));
  await waitFor(() => expect(screen.getByLabelText("Claude settings.json")).toHaveValue("/fixture/settings.json"));
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await screen.findByText("可以导入");
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  await screen.findByText("已导入为应用独立配置。请在 Agent 配置中显式选择。");
  expect(bridge.chooseNativeEngineFile).toHaveBeenCalledWith("claude-config");
  expect(bridge.previewClaudeImport).toHaveBeenCalledWith({ configPath: "/fixture/settings.json" });
  expect(bridge.confirmClaudeImport).toHaveBeenCalledWith("preview");
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});
it("selects a fixed installed Claude engine and lists only matching profiles without automatically binding one", async () => {
  const { bridge } = makeBridge();
  const snapshot = emptySnapshot();
  snapshot.engines = snapshot.engines.map((value) => (value.id === "codex" ? { ...value, available: false } : value));
  const created = vi.fn();
  const page = render(
    <CreateAgent bridge={bridge} engines={snapshot.engines} onCreated={created} onCancel={() => {}} />,
  );
  expect(screen.getByLabelText("执行引擎")).toHaveValue("claude");
  expect(screen.getByRole("option", { name: "Codex（未安装）" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "Claude 助手" } });
  await waitFor(() => expect(screen.getByRole("button", { name: "创建 Agent" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "创建 Agent" }));
  await waitFor(() =>
    expect(bridge.setupAgent).toHaveBeenCalledWith(expect.objectContaining({ engine: "claude", name: "Claude 助手" })),
  );
  page.unmount();
  bridge.engineConfigurations.mockResolvedValue([
    profile,
    { ...profile, id: "abcdef12-1234-4123-8123-abcdef123457", engine: "codex", name: "Codex only" },
  ]);
  render(
    <EngineBinding
      bridge={bridge}
      agentId="a"
      engine="claude"
      ready
      drafts={new Map()}
      onManage={() => {}}
      onBound={() => {}}
    />,
  );
  await screen.findByRole("option", { name: /Claude fixture/ });
  expect(screen.queryByRole("option", { name: /Codex only/ })).not.toBeInTheDocument();
  expect(screen.getByLabelText("此 Agent 使用的配置")).toHaveValue("");
  expect(bridge.selectAgentEngineConfiguration).not.toHaveBeenCalled();
});
it("submits native multi-select and Other answers as exact q-ID string arrays and keeps the card disabled after sending", async () => {
  const { bridge } = makeBridge();
  const request: StoredPendingRequest = {
    executionId: "e",
    conversationId: "c",
    requestId: "tool-1",
    method: "user.questions",
    kind: "input",
    engine: "claude",
    state: "pending",
    attempt: 1,
    nativeTurnId: "user-uuid",
    params: {
      questions: [
        { id: "q0", question: "Pick one", options: [{ label: "Alpha" }, { label: "Beta" }], multiSelect: false },
        { id: "q1", question: "Pick many", options: [{ label: "Gamma" }, { label: "Delta" }], multiSelect: true },
      ],
    },
  };
  render(<PendingRequest bridge={bridge} request={request} />);
  fireEvent.change(screen.getByLabelText("Pick one"), { target: { value: "__custom__" } });
  fireEvent.change(screen.getByLabelText("其他回答：Pick one"), { target: { value: "custom answer" } });
  const group = screen.getByRole("group", { name: "Pick many（可多选）" });
  fireEvent.click(within(group).getByLabelText("Gamma"));
  fireEvent.click(within(group).getByLabelText("Delta"));
  fireEvent.click(within(group).getByLabelText("其他回答"));
  fireEvent.change(screen.getByLabelText("其他回答：Pick many"), { target: { value: "additional text" } });
  fireEvent.click(screen.getByRole("button", { name: "提交回答" }));
  await waitFor(() =>
    expect(bridge.respond).toHaveBeenCalledWith({
      executionId: "e",
      requestId: "tool-1",
      attempt: 1,
      nativeTurnId: "user-uuid",
      answers: { q0: ["custom answer"], q1: ["Gamma", "Delta", "additional text"] },
    }),
  );
  expect(screen.getByRole("button", { name: "提交回答" })).toBeDisabled();
});
it("classifies native Claude approvals in their source conversation and displays original tool operation details", async () => {
  const { bridge } = makeBridge();
  const snapshot = emptySnapshot();
  snapshot.agents = [{ id: "a", engine: "claude", name: "Claude 助手" }];
  snapshot.conversations = [{ id: "c", agentId: "a", cwd: "/tmp" }];
  snapshot.pending = [
    {
      executionId: "e",
      conversationId: "c",
      requestId: "tool",
      attempt: 1,
      nativeTurnId: "native",
      state: "pending",
      kind: "approval",
      engine: "claude",
      method: "tool.approval",
      params: { toolName: "Write", input: { file_path: "/tmp/file.md", content: "redacted content" } },
    },
  ];
  bridge.snapshot.mockResolvedValue(snapshot);
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "待处理 1 项" }));
  fireEvent.click(await screen.findByRole("button", { name: /原生审批.*Claude 助手/ }));
  await screen.findByRole("region", { name: "工具操作内容" });
  expect(screen.getByRole("button", { name: "允许本次" })).toBeVisible();
  expect(screen.getByRole("region", { name: "工具操作内容" })).toHaveTextContent("/tmp/file.md");
  fireEvent.click(screen.getByRole("button", { name: "允许本次" }));
  await waitFor(() =>
    expect(bridge.respond).toHaveBeenCalledWith(
      expect.objectContaining({ decision: "accept", requestId: "tool", nativeTurnId: "native" }),
    ),
  );
});
it("keeps missing-engine configuration editable while disabling native operations and explaining unsupported history review", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 600));
  const snapshot = emptySnapshot();
  snapshot.engines = snapshot.engines.map((value) => (value.id === "claude" ? { ...value, available: false } : value));
  snapshot.agents = [{ id: "a", engine: "claude", name: "Claude 助手" }];
  snapshot.conversations = [{ id: "c", agentId: "a", cwd: "/tmp", title: "Claude 会话" }];
  snapshot.executions = [
    {
      id: "e",
      conversationId: "c",
      agentId: "a",
      input: "old",
      status: "unknown",
      attempts: 1,
      nativeTurnId: "native",
    },
  ];
  const { bridge } = makeBridge(snapshot);
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "Claude 会话" }));
  expect(await screen.findByLabelText("消息")).toHaveAttribute("contenteditable", "false");
  fireEvent.keyDown(screen.getByRole("button", { name: "会话更多操作" }), { key: "Enter" });
  const directory = await screen.findByRole("menuitem", { name: "在其他目录新建会话" });
  expect(directory).not.toHaveAttribute("aria-disabled", "true");
  fireEvent.keyDown(directory, { key: "Escape" });
  expect(screen.queryByRole("button", { name: "追加到当前回合" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "核对状态" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "活动与审批" }));
  expect(await screen.findByText("当前引擎暂不支持原生历史核对。未知执行保持暂停，不会自动重试。")).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: /Claude 助手/ }));
  fireEvent.click(await screen.findByRole("tab", { name: "提示词与记忆" }));
  expect(await screen.findByLabelText("Memory")).toBeEnabled();
  expect(screen.getByText("Claude · 引擎固定")).toBeVisible();
});
it("uses reported native capabilities for a running Claude conversation without disabling normal queued messages", async () => {
  const snapshot = emptySnapshot();
  snapshot.agents = [{ id: "a", engine: "claude", name: "Claude" }];
  snapshot.conversations = [{ id: "c", agentId: "a", cwd: "/tmp", title: "运行中的 Claude" }];
  snapshot.executions = [
    {
      id: "e",
      conversationId: "c",
      agentId: "a",
      input: "running",
      status: "running",
      attempts: 1,
      nativeTurnId: "native",
    },
  ];
  const { bridge } = makeBridge(snapshot);
  bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: profile.id });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "运行中的 Claude" }));
  await waitFor(() => expect(screen.getByLabelText("消息")).toHaveAttribute("contenteditable", "true"));
  expect(screen.queryByRole("button", { name: "追加到当前回合" })).not.toBeInTheDocument();
  expect(screen.getByText("Claude 暂不支持在运行回合中追加消息。普通消息仍按顺序执行。")).toBeVisible();
  replaceComposerText(screen.getByLabelText("消息"), "next queued message");
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() =>
    expect(bridge.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "c", input: "next queued message" }),
    ),
  );
  expect(bridge.steerMessage).not.toHaveBeenCalled();
});
