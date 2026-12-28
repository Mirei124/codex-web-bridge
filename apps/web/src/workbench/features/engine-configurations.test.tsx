import { Toaster } from "../components/ui/sonner";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { EngineConfigurations } from "./engine-configurations";
import { AgentProfileDrafts } from "./agent-profile-drafts";
import { AgentBasicSettings } from "./agent-basic-settings";
import { usePrimaryAgentBinding, type PrimaryAgentBindingOptions } from "./engine-binding";
import { Workbench } from "../Workbench";
import { makeBridge, emptySnapshot, deferred } from "../test-bridge";
function EngineBinding({
  agentId,
  engine = "codex",
  ready,
  source,
  settingsDrafts,
  ...options
}: PrimaryAgentBindingOptions & {
  agentId: string;
  engine?: string;
  ready: boolean;
  source?: string;
  settingsDrafts?: AgentProfileDrafts;
}) {
  const binding = usePrimaryAgentBinding(options, agentId, engine, source);
  return (
    <AgentBasicSettings
      agent={{ id: agentId, engine }}
      ready={ready}
      binding={binding}
      scope={source}
      drafts={settingsDrafts}
    />
  );
}
afterEach(cleanup);
const summary: EngineConfigurationSummary = {
  id: "00000000-0000-4000-8000-000000000001",
  revision: 1,
  engine: "codex",
  name: "工作连接",
  model: "model-a",
  endpointOrigin: "https://provider.example",
  authentication: "api-key",
  reasoningEffort: "high",
  boundAgents: [],
};
const setup = () => {
  const { bridge } = makeBridge();
  bridge.engineConfigurations.mockResolvedValue([summary]);
  return bridge;
};
function fill() {
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "新连接" } });
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "model-a" } });
  fireEvent.change(screen.getByLabelText("Responses 接口地址"), {
    target: { value: "https://provider.example/custom/v1" },
  });
  fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "private-test-key" } });
}
it("opens an existing profile as a read-only detail and edits only after an explicit action", async () => {
  const bridge = setup();
  render(
    <EngineConfigurations
      bridge={bridge}
      active
      ready
      onChanged={() => {}}
      back={{ label: "返回 Agent 设置", onBack: vi.fn() }}
    />,
  );
  const detail = await screen.findByRole("region", { name: "引擎配置详情" });
  expect(within(detail).getByRole("heading", { name: summary.name })).toBeVisible();
  expect(within(detail).getByText(summary.model)).toBeVisible();
  expect(screen.queryByLabelText("API Key")).not.toBeInTheDocument();
  expect(bridge.updateEngineConfiguration).not.toHaveBeenCalled();

  fireEvent.click(within(detail).getByRole("button", { name: "编辑配置" }));
  expect(screen.getByLabelText("配置名称")).toHaveValue(summary.name);
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "未保存的名称" } });
  const testModel = screen.getByRole("button", { name: "测试模型" });
  await waitFor(() => expect(testModel).toBeEnabled());
  fireEvent.click(testModel);
  const confirmation = screen.getByRole("dialog", { name: "确认测试模型" });
  expect(within(confirmation).getByText(summary.name)).toBeVisible();
  expect(within(confirmation).queryByText("未保存的名称")).not.toBeInTheDocument();
  fireEvent.click(within(confirmation).getByRole("button", { name: "取消测试" }));
  await waitFor(() => expect(testModel).toHaveFocus());
  expect(bridge.engineDiagnostics.mock.calls.every(([input]) => !input.command)).toBe(true);
  const back = screen.getByRole("button", { name: "返回详情" });
  expect(screen.getByRole("group", { name: "引擎配置操作" }).firstElementChild).toBe(back);
  expect(screen.queryByRole("button", { name: "返回 Agent 设置" })).toBeNull();
  fireEvent.click(back);
  expect(screen.getByRole("button", { name: "返回 Agent 设置" })).toBeVisible();
  expect(await screen.findByRole("heading", { name: summary.name })).toBeVisible();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  expect(screen.queryByRole("button", { name: "返回 Agent 设置" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回详情" }));
  expect(screen.getByRole("region", { name: "引擎配置详情" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  expect(screen.getByLabelText("配置名称")).toHaveValue("未保存的名称");
  expect(bridge.updateEngineConfiguration).not.toHaveBeenCalled();
});

it("locks an unknown private save and reads public state without replaying the original write", async () => {
  const bridge = setup();
  bridge.createEngineConfiguration.mockRejectedValueOnce(Error("连接中断"));
  render(
    <>
      <Toaster />
      <EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />
    </>,
  );
  fill();
  fireEvent.click(screen.getByRole("button", { name: "显示 API Key" }));
  expect(screen.getByLabelText("API Key", { selector: "input" })).toHaveAttribute("type", "text");
  fireEvent.submit(screen.getByRole("form", { name: "新建引擎配置" }));
  await screen.findByRole("button", { name: "核对保存结果" });
  expect(screen.getByLabelText("API Key")).toHaveAttribute("type", "password");
  expect(screen.getByLabelText("API Key")).toHaveValue("private-test-key");
  expect(screen.getByLabelText("模型")).toBeDisabled();
  const original = bridge.createEngineConfiguration.mock.calls[0][0];
  bridge.engineConfigurations.mockResolvedValue([{ ...summary, id: original.id, name: "新连接" }]);
  fireEvent.click(screen.getByRole("button", { name: "核对保存结果" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "结束本次未确认编辑" })).toBeEnabled());
  expect(bridge.createEngineConfiguration).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("API Key")).toHaveValue("private-test-key");
  fireEvent.click(screen.getByRole("button", { name: "结束本次未确认编辑" }));
  expect(screen.queryByLabelText("API Key")).not.toBeInTheDocument();
  expect(bridge.createEngineConfiguration).toHaveBeenCalledOnce();
  expect(screen.queryByText("已保存，下一轮执行使用新配置。")).not.toBeInTheDocument();
});

it("retains the editable draft on known rejection, preserves private URL/key on edit, and requires explicit conflict comparison", async () => {
  const bridge = setup();
  bridge.updateEngineConfiguration.mockRejectedValueOnce(Object.assign(new Error("版本冲突"), { statusCode: 409 }));
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /工作连接 model-a/ }));
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "model-b" } });
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  await screen.findByText("版本冲突");
  expect(screen.getByLabelText("模型")).toHaveValue("model-b");
  expect(screen.getByRole("button", { name: "保存配置" })).toBeDisabled();
  expect(bridge.updateEngineConfiguration.mock.calls[0][0]).toMatchObject({
    id: summary.id,
    expectedRevision: 1,
    model: "model-b",
    baseUrl: undefined,
    authentication: undefined,
  });
  fireEvent.click(screen.getByRole("button", { name: "已比较，保留草稿" }));
  expect(screen.getByRole("button", { name: "保存配置" })).toBeEnabled();
});
it("shows shared impact and independently edits a private copy for the selected bound Agent", async () => {
  const binding = [
      { id: "a", name: "助理甲" },
      { id: "b", name: "助理乙" },
    ],
    bridge = setup();
  let profiles = [{ ...summary, boundAgents: binding }];
  bridge.engineConfigurations.mockImplementation(async () => profiles);
  bridge.updateEngineConfiguration.mockImplementation(async (input) => {
    const scope = input.scope;
    if (scope?.kind === "shared") {
      const current = profiles.find((profile) => profile.id === input.id)!;
      const updated = { ...current, revision: current.revision + 1, model: input.model };
      profiles = profiles.map((profile) => (profile.id === updated.id ? updated : profile));
      return updated;
    }
    if (scope?.kind !== "copy") throw Error("expected an explicit scope");
    const target = binding.find((agent) => agent.id === scope.agentId)!;
    const copy = { ...summary, id: scope.id, name: input.name, model: input.model, boundAgents: [target] };
    profiles = profiles
      .map((profile) => ({
        ...profile,
        boundAgents: profile.boundAgents.filter((agent) => agent.id !== target.id),
      }))
      .concat(copy);
    return copy;
  });
  render(
    <>
      <Toaster />
      <EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />
    </>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /工作连接 model-a/ }));
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  expect(screen.getByRole("region", { name: "配置修改范围" })).toHaveTextContent("助理甲（a）");
  expect(screen.getByRole("region", { name: "配置修改范围" })).toHaveTextContent("助理乙（b）");
  expect(screen.getByRole("button", { name: "更新共享配置" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "复制并仅绑定此 Agent" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "model-shared" } });
  const modelField = screen.getByLabelText("模型");
  modelField.focus();
  fireEvent.click(screen.getByRole("button", { name: "更新共享配置" }));
  const saved = await screen.findByText("已保存，下一轮执行使用新配置。");
  expect(saved.closest("[data-sonner-toast]")).toBeInTheDocument();
  expect(modelField).toHaveFocus();
  expect(saved.closest("[data-sonner-toaster]")).toHaveAttribute("data-x-position", "right");
  expect(saved.closest("[data-sonner-toaster]")).toHaveAttribute("data-y-position", "top");
  expect(bridge.updateEngineConfiguration).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedRevision: 1,
      model: "model-shared",
      scope: { kind: "shared", agentIds: ["a", "b"] },
    }),
  );
  fireEvent.change(screen.getByLabelText("副本仅绑定到"), { target: { value: "a" } });
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "独立连接" } });
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "model-copy" } });
  fireEvent.click(screen.getByRole("button", { name: "复制并仅绑定此 Agent" }));
  await screen.findByText("副本已保存并仅绑定所选 Agent，原配置保持不变。");
  expect(bridge.updateEngineConfiguration).toHaveBeenCalledWith(
    expect.objectContaining({
      id: summary.id,
      expectedRevision: 2,
      name: "独立连接",
      scope: { kind: "copy", id: expect.any(String), agentId: "a" },
    }),
  );
  expect(screen.getByRole("region", { name: "配置修改范围" })).toHaveTextContent("助理甲（a）");
  expect(screen.getByRole("region", { name: "配置修改范围" })).not.toHaveTextContent("助理乙（b）");
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "model-copy-edited" } });
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  await waitFor(() => {
    const confirmations = screen.getAllByText("已保存，下一轮执行使用新配置。");
    expect(confirmations.some((notice) => notice !== saved)).toBe(true);
  });
  expect(profiles.find((profile) => profile.id === summary.id)).toMatchObject({
    model: "model-shared",
    boundAgents: [binding[1]],
  });
  expect(profiles.find((profile) => profile.id !== summary.id)).toMatchObject({
    model: "model-copy-edited",
    boundAgents: [binding[0]],
  });
});
it("starts an Agent-scoped edit from the saved binding", async () => {
  const agent = { id: "bound-agent", engine: "codex", name: "已绑定助理" } as const;
  const { bridge } = makeBridge({ ...emptySnapshot(), agents: [agent] });
  bridge.engineConfigurations.mockResolvedValue([{ ...summary, boundAgents: [{ id: agent.id, name: agent.name }] }]);
  bridge.agentEngineConfiguration.mockResolvedValue({ agentId: agent.id, configurationId: summary.id });
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.click(await screen.findByRole("button", { name: "Agent 设置" }));
  fireEvent.click(await screen.findByRole("button", { name: /已绑定助理/ }));
  fireEvent.click(await screen.findByRole("button", { name: "编辑已绑定配置" }));
  expect(await screen.findByLabelText("副本仅绑定到")).toHaveValue(agent.id);
  expect(screen.getByRole("button", { name: "复制并仅绑定此 Agent" })).toBeEnabled();
  expect(bridge.updateEngineConfiguration).not.toHaveBeenCalled();
});
it("allows editable paths with picker selection, shows unsupported preview, and keeps drafts across central navigation", async () => {
  const bridge = setup();
  bridge.chooseNativeEngineFile.mockResolvedValue("/fixture/config.toml");
  bridge.previewCodexImport.mockResolvedValue({
    id: "preview",
    supported: false,
    authentication: "unsupported",
    issues: ["OAuth 暂不支持"],
    exclusions: ["不会导入 hooks"],
  });
  const page = render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fill();
  page.rerender(<EngineConfigurations bridge={bridge} active={false} ready onChanged={() => {}} />);
  page.rerender(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  expect(screen.getByLabelText("配置名称")).toHaveValue("新连接");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  expect(screen.getByLabelText("Codex config.toml")).not.toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("button", { name: "选择配置文件" }));
  await waitFor(() => expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/fixture/config.toml"));
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await screen.findByText("OAuth 暂不支持");
  expect(screen.getByRole("heading", { name: "阻止导入的原因" })).toBeVisible();
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  expect(bridge.previewCodexImport).toHaveBeenCalledWith({ configPath: "/fixture/config.toml" });
});
it("does not auto-bind a profile, preserves an explicit pending choice, and ignores old Agent loads", async () => {
  const bridge = setup();
  const late = deferred<{ agentId: string; configurationId: string | null }>();
  bridge.agentEngineConfiguration.mockReturnValueOnce(late.promise);
  const drafts = new Map<string, string>();
  const page = render(
    <EngineBinding bridge={bridge} agentId="old" ready drafts={drafts} onManage={() => {}} onBound={() => {}} />,
  );
  page.rerender(
    <EngineBinding
      key="new"
      bridge={bridge}
      agentId="new"
      ready
      drafts={drafts}
      onManage={() => {}}
      onBound={() => {}}
    />,
  );
  await waitFor(() => expect(screen.getByLabelText("此 Agent 使用的配置")).toBeEnabled());
  expect(screen.getByLabelText("此 Agent 使用的配置")).toHaveValue("");
  expect(bridge.selectAgentEngineConfiguration).not.toHaveBeenCalled();
  late.resolve({ agentId: "old", configurationId: summary.id });
  await Promise.resolve();
  expect(screen.getByLabelText("此 Agent 使用的配置")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("此 Agent 使用的配置"), { target: { value: summary.id } });
  fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
  await waitFor(() =>
    expect(bridge.selectAgentEngineConfiguration).toHaveBeenCalledWith({ agentId: "new", configurationId: summary.id }),
  );
});
it("opens global configuration without Agents and gates an unconfigured conversation with a direct setup entry", async () => {
  const empty = makeBridge();
  const initial = render(<Workbench bridge={empty.bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  fireEvent.click(await screen.findByRole("button", { name: "引擎配置" }));
  expect(await screen.findByRole("heading", { name: "引擎配置" })).toBeVisible();
  initial.unmount();
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", engine: "codex", name: "助手" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/tmp", title: "会话一" }],
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  fireEvent.click(await screen.findByRole("button", { name: "引擎配置" }));
  await screen.findByRole("heading", { name: "引擎配置" });
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  fireEvent.click(await screen.findByRole("button", { name: "会话一" }));
  await screen.findByText("此 Agent 还未选择连接配置，暂时不能发送消息。");
  expect(screen.getByLabelText("消息")).toHaveAttribute("contenteditable", "false");
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("button", { name: "会话更多操作" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "在其他目录新建会话" }));
  await screen.findByRole("button", { name: "配置此 Agent" });
  expect(bridge.changeDirectory).not.toHaveBeenCalled();
  expect(bridge.sendMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "配置此 Agent" }));
  const settings = await screen.findByRole("form", { name: "Agent 基本设置" });
  expect(within(settings).getByRole("button", { name: "保存更改" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "管理引擎配置" })).not.toBeInTheDocument();
  const reload = screen.getByRole("button", { name: "重新核对连接配置" });
  expect(reload.nextElementSibling).toHaveAccessibleName("Agent 更多操作");
});
it("rechecks the workspace binding when a save acknowledgement arrives after leaving the Agent page", async () => {
  const bridge = setup();
  const pending = deferred<{ agentId: string; configurationId: string | null }>();
  bridge.selectAgentEngineConfiguration.mockReturnValueOnce(pending.promise);
  const onBound = vi.fn();
  const page = render(
    <EngineBinding bridge={bridge} agentId="a" ready drafts={new Map()} onManage={() => {}} onBound={onBound} />,
  );
  await waitFor(() => expect(screen.getByLabelText("此 Agent 使用的配置")).toBeEnabled());
  fireEvent.change(screen.getByLabelText("此 Agent 使用的配置"), { target: { value: summary.id } });
  fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
  page.unmount();
  pending.resolve({ agentId: "a", configurationId: summary.id });
  await waitFor(() => expect(onBound).toHaveBeenCalledOnce());
});
it("reimports ChatGPT auth using the picker, retries only the same confirmation and preserves drafts", async () => {
  const bridge = setup(),
    profile: EngineConfigurationSummary = {
      ...summary,
      authentication: "chatgpt",
      endpointOrigin: "https://chatgpt.com",
      needsReimport: true,
      expiresAt: Date.now() + 3600000,
    };
  bridge.engineConfigurations.mockResolvedValue([profile]);
  bridge.chooseNativeEngineFile.mockResolvedValue("/selected/auth.json");
  bridge.previewChatgptAuthImport.mockResolvedValue({
    id: "auth-preview",
    supported: true,
    authentication: "chatgpt",
    model: profile.model,
    endpointOrigin: profile.endpointOrigin,
    issues: [],
    exclusions: ["只更新登录信息"],
  });
  bridge.confirmChatgptAuthImport.mockRejectedValueOnce(new Error("连接中断"));
  bridge.engineImportReceipt.mockResolvedValue({
    previewId: "auth-preview",
    engine: "codex",
    configurationId: profile.id,
    state: "confirmed",
    reference: { id: profile.id, revision: 2 },
    configuration: { ...profile, revision: 2, needsReimport: false },
  });
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /工作连接/ }));
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  expect(screen.getByLabelText("Responses 接口地址")).toHaveAttribute("readonly");
  expect(screen.getByLabelText("认证方式")).toBeDisabled();
  expect(screen.getByLabelText("认证方式")).toHaveValue("keep");
  expect(screen.queryByLabelText("API Key")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "未保存名称" } });
  fireEvent.click(screen.getByRole("button", { name: "重新导入登录文件" }));
  fireEvent.click(screen.getByRole("button", { name: "选择新的 auth.json 并预览" }));
  await screen.findByRole("heading", { name: "可以更新登录" });
  expect(bridge.previewChatgptAuthImport).toHaveBeenCalledWith({
    id: profile.id,
    expectedRevision: 1,
    authPath: "/selected/auth.json",
  });
  fireEvent.click(screen.getByRole("button", { name: "确认更新登录" }));
  await screen.findByRole("button", { name: "核对登录更新结果" });
  expect(screen.getByRole("button", { name: "选择新的 auth.json 并预览" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "取消登录导入" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "保存配置" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "核对登录更新结果" }));
  await screen.findByText(/已更新此配置的登录信息/);
  expect(bridge.confirmChatgptAuthImport.mock.calls).toEqual([[{ id: profile.id, previewId: "auth-preview" }]]);
  expect(bridge.engineImportReceipt).toHaveBeenCalledWith({
    engine: "codex",
    previewId: "auth-preview",
    configurationId: profile.id,
  });
  expect(screen.getByLabelText("配置名称")).toHaveValue("未保存名称");
  expect(bridge.sendMessage).not.toHaveBeenCalled();
});
it("keeps ChatGPT auth when editing metadata and retains a stale draft while a newer server profile is read", async () => {
  const bridge = setup(),
    profile: EngineConfigurationSummary = {
      ...summary,
      authentication: "chatgpt",
      endpointOrigin: "https://chatgpt.com",
      needsReimport: true,
    };
  bridge.engineConfigurations.mockResolvedValue([profile]);
  bridge.updateEngineConfiguration.mockResolvedValue({ ...profile, revision: 2, name: "edited" });
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /工作连接/ }));
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "edited" } });
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  await waitFor(() => expect(bridge.updateEngineConfiguration).toHaveBeenCalledOnce());
  expect(bridge.updateEngineConfiguration.mock.calls[0][0]).toMatchObject({
    id: profile.id,
    expectedRevision: 1,
    name: "edited",
    authentication: undefined,
    baseUrl: undefined,
  });
  bridge.engineConfigurations.mockResolvedValue([{ ...profile, revision: 3, name: "external" }]);
  fireEvent.click(screen.getByRole("button", { name: "重新读取配置" }));
  await screen.findByRole("button", { name: /external/ });
  expect(screen.getByLabelText("配置名称")).toHaveValue("edited");
  expect(screen.getByRole("button", { name: "重新导入登录文件" })).toBeDisabled();
  expect(bridge.confirmChatgptAuthImport).not.toHaveBeenCalled();
});
it("keeps unknown login confirmation reachable when a later read no longer contains the profile", async () => {
  const bridge = setup(),
    profile: EngineConfigurationSummary = {
      ...summary,
      authentication: "chatgpt",
      endpointOrigin: "https://chatgpt.com",
    };
  bridge.engineConfigurations.mockResolvedValue([profile]);
  bridge.chooseNativeEngineFile.mockResolvedValue("/selected/auth.json");
  bridge.previewChatgptAuthImport.mockResolvedValue({
    id: "auth-preview",
    supported: true,
    authentication: "chatgpt",
    model: profile.model,
    endpointOrigin: profile.endpointOrigin,
    issues: [],
    exclusions: [],
  });
  bridge.confirmChatgptAuthImport.mockRejectedValueOnce(new Error("unknown response"));
  bridge.engineImportReceipt.mockResolvedValue({
    previewId: "auth-preview",
    engine: "codex",
    configurationId: profile.id,
    state: "deleted",
    reference: { id: profile.id, revision: 2 },
  });
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /工作连接/ }));
  fireEvent.click(screen.getByRole("button", { name: "重新导入登录文件" }));
  fireEvent.click(screen.getByRole("button", { name: "选择新的 auth.json 并预览" }));
  await screen.findByRole("heading", { name: "可以更新登录" });
  fireEvent.click(screen.getByRole("button", { name: "确认更新登录" }));
  await screen.findByRole("button", { name: "核对登录更新结果" });
  bridge.engineConfigurations.mockResolvedValue([]);
  fireEvent.click(screen.getByRole("button", { name: "重新读取配置" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /工作连接/ })).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "核对登录更新结果" }));
  await screen.findByText(/原导入已确认，配置已删除/);
  expect(bridge.confirmChatgptAuthImport).toHaveBeenCalledOnce();
  expect(screen.getByRole("tab", { name: "新建配置" })).toBeEnabled();
});

it("allows local draft typing while its own save makes the device unavailable for another submission", async () => {
  const bridge = setup(),
    { EngineConfigurationsClient } = await import("./engine-configurations/client"),
    client = new EngineConfigurationsClient(bridge),
    pending = deferred<EngineConfigurationSummary>();
  bridge.createEngineConfiguration.mockReturnValue(pending.promise);
  const view = render(<EngineConfigurations client={client} active ready onChanged={() => {}} />);
  fill();
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  view.rerender(<EngineConfigurations client={client} active ready={false} onChanged={() => {}} />);
  expect(screen.getByLabelText("配置名称")).toBeEnabled();
  expect(screen.getByLabelText("API Key")).toBeEnabled();
  expect(screen.getByRole("button", { name: "正在保存…" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "later name" } });
  fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "later private key" } });
  view.unmount();
  const id = bridge.createEngineConfiguration.mock.calls[0][0].id;
  bridge.engineConfigurations.mockResolvedValue([{ ...summary, id, revision: 1 }]);
  pending.resolve({ ...summary, id, revision: 1 });
  await waitFor(() => expect(client.getState().busy).toBe(false));
  expect(client.getState().draft).toMatchObject({
    id,
    revision: 1,
    name: "later name",
    key: "later private key",
    auth: "api-key",
  });
  expect(bridge.createEngineConfiguration).toHaveBeenCalledOnce();
});

it("keeps the settings categories beside the engine configuration and opens import without previewing", async () => {
  const bridge = setup();
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  const categories = await screen.findByRole("navigation", { name: "设置分类" });
  fireEvent.click(within(categories).getByRole("button", { name: "引擎配置" }));
  await screen.findByRole("region", { name: "引擎配置详情" });
  expect(categories).toBeVisible();
  expect(within(categories).getByRole("button", { name: "引擎配置" })).toHaveAttribute("aria-current", "page");
  const profiles = screen.getByLabelText("已保存的引擎配置");
  expect(profiles).toBeVisible();
  expect(within(profiles).getByRole("button", { name: /工作连接/ })).toHaveAttribute("aria-current", "page");
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "暂存编辑" } });
  fireEvent.click(within(categories).getByRole("button", { name: "外观" }));
  expect(await screen.findByRole("heading", { name: "外观" })).toBeVisible();
  fireEvent.click(within(categories).getByRole("button", { name: "引擎配置" }));
  expect(await screen.findByLabelText("配置名称")).toHaveValue("暂存编辑");
  fireEvent.click(within(categories).getByRole("button", { name: "通用设置" }));
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
  expect(await screen.findByRole("heading", { name: "一次性导入" })).toBeVisible();
  expect(within(categories).getByRole("button", { name: "引擎配置" })).toHaveAttribute("aria-current", "page");
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  expect(bridge.previewClaudeImport).not.toHaveBeenCalled();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
  expect(bridge.confirmClaudeImport).not.toHaveBeenCalled();
  expect(bridge.createEngineConfiguration).not.toHaveBeenCalled();
  expect(bridge.updateEngineConfiguration).not.toHaveBeenCalled();
});

it("protects the unknown configuration write when returning through settings", async () => {
  const bridge = setup();
  bridge.createEngineConfiguration.mockRejectedValueOnce(Error("连接中断"));
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "默认设置" }));
  const categories = await screen.findByRole("navigation", { name: "设置分类" });
  fireEvent.click(within(categories).getByRole("button", { name: "引擎配置" }));
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "新建配置" }), { button: 0 });
  fill();
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  await screen.findByRole("button", { name: "核对保存结果" });
  expect(screen.getByRole("tab", { name: "从原生配置导入" })).toBeDisabled();
  fireEvent.click(within(categories).getByRole("button", { name: "通用设置" }));
  expect(screen.getByRole("button", { name: "从原生配置导入" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "打开引擎配置" }));
  expect(await screen.findByRole("button", { name: "核对保存结果" })).toBeVisible();
  expect(screen.getByLabelText("API Key")).toHaveValue("private-test-key");
  expect(bridge.createEngineConfiguration).toHaveBeenCalledOnce();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
  expect(bridge.confirmClaudeImport).not.toHaveBeenCalled();
});

it("keeps a deliberately cleared authentication path when entering engine configuration from settings", async () => {
  const bridge = setup();
  window.history.replaceState(null, "", "#/engine-configurations");
  try {
    render(<Workbench bridge={bridge} />);
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "从原生配置导入" }), { button: 0 });
    const auth = await screen.findByLabelText("auth.json（可选）");
    await waitFor(() => expect(auth).not.toHaveValue(""));
    fireEvent.click(screen.getByRole("button", { name: "不使用认证文件" }));
    expect(auth).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
    fireEvent.click(await screen.findByRole("button", { name: "从原生配置导入" }));
    expect(await screen.findByLabelText("auth.json（可选）")).toHaveValue("");
    expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  } finally {
    window.history.replaceState(null, "", "/");
  }
});
it("uses stable manual action tabs without treating saved details or editing as a new configuration", async () => {
  const bridge = setup();
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  await screen.findByRole("region", { name: "引擎配置详情" });
  const tabs = within(screen.getByRole("tablist", { name: "引擎配置方式" }));
  const create = tabs.getByRole("tab", { name: "新建配置", selected: false });
  const native = tabs.getByRole("tab", { name: "从原生配置导入", selected: false });
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  expect(screen.getByRole("form", { name: "编辑引擎配置" })).toBeVisible();
  expect(create).toHaveAttribute("aria-selected", "false");
  fireEvent.mouseDown(create, { button: 0 });
  act(() => create.focus());
  const panel = screen.getByRole("tabpanel", { name: "新建配置" });
  expect(create).toHaveAttribute("aria-controls", panel.id);
  expect(within(panel).getByRole("form", { name: "新建引擎配置" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("配置名称"), { target: { value: "保留草稿" } });
  fireEvent.mouseDown(create, { button: 0 });
  fireEvent.keyDown(create, { key: "ArrowRight" });
  await waitFor(() => expect(native).toHaveFocus());
  expect(create).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(native, { key: "Enter" });
  expect(native).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "从原生配置导入" })).toBeVisible();
  expect(bridge.previewCodexImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "返回配置表单" }));
  expect(screen.getByLabelText("配置名称")).toHaveValue("保留草稿");
});

it("shows import data and blocking reasons without listing excluded native settings", async () => {
  const bridge = setup();
  bridge.previewCodexImport.mockResolvedValue({
    id: "preview",
    model: "model-a",
    endpointOrigin: "https://provider.example",
    authentication: "unsupported",
    supported: false,
    issues: ["合成阻塞原因"],
    exclusions: ["合成忽略设置"],
  });
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  const native = screen.getByRole("tab", { name: "从原生配置导入" });
  fireEvent.mouseDown(native, { button: 0 });
  fireEvent.change(screen.getByLabelText("Codex config.toml"), { target: { value: "/tmp/native-config.toml" } });
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  expect(await screen.findByText("合成阻塞原因")).toBeVisible();
  expect(screen.queryByText("不会导入的设置")).not.toBeInTheDocument();
  expect(screen.queryByText("合成忽略设置")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "取消导入" }));
  expect(screen.getByRole("button", { name: "预览导入" })).toHaveFocus();
  expect(screen.queryByText("合成阻塞原因")).not.toBeInTheDocument();
  expect(bridge.confirmCodexImport).not.toHaveBeenCalled();
});

it("keeps explicitly chosen creation open when the saved configurations finish loading", async () => {
  const bridge = setup();
  const catalog = deferred<EngineConfigurationSummary[]>();
  bridge.engineConfigurations.mockReturnValue(catalog.promise);
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  const create = screen.getByRole("tab", { name: "新建配置", selected: true });
  fireEvent.click(create);
  await act(async () => catalog.resolve([summary]));
  expect(screen.getByRole("button", { name: /工作连接 model-a/ })).toBeVisible();
  expect(create).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("form", { name: "新建引擎配置" })).toBeVisible();
});

it("reveals only a new API Key without submitting and hides it after leaving the form", async () => {
  const { bridge } = makeBridge();
  const value = "synthetic-credential";
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  const key = screen.getByLabelText("API Key", { selector: "input" });
  expect(key).toHaveAttribute("type", "password");
  expect(key).toHaveAttribute("autocomplete", "new-password");
  fireEvent.change(key, { target: { value } });

  const toggle = screen.getByRole("button", { name: "显示 API Key" });
  expect(toggle).toHaveAttribute("type", "button");
  expect(toggle).toHaveAttribute("aria-controls", key.id);
  expect(toggle.closest('[data-slot="input-group"]')).toContainElement(key);
  fireEvent.click(toggle);
  expect(key).toHaveAttribute("type", "text");
  expect(key).toHaveValue(value);
  fireEvent.click(screen.getByRole("button", { name: "隐藏 API Key" }));
  expect(key).toHaveAttribute("type", "password");

  fireEvent.click(toggle);
  act(() => key.focus());
  act(() => screen.getByLabelText("配置名称").focus());
  expect(key).toHaveAttribute("type", "text");
  act(() => screen.getByRole("tab", { name: "新建配置" }).focus());
  expect(key).toHaveAttribute("type", "password");
  fireEvent.click(toggle);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "从原生配置导入" }), { button: 0 });
  fireEvent.click(screen.getByRole("button", { name: "返回配置表单" }));
  expect(screen.getByLabelText("API Key", { selector: "input" })).toHaveAttribute("type", "password");
  expect(screen.getByLabelText("API Key", { selector: "input" })).toHaveValue(value);
  expect(bridge.createEngineConfiguration).not.toHaveBeenCalled();
  expect(bridge.updateEngineConfiguration).not.toHaveBeenCalled();
});

it("masks API Key again across authentication and engine changes and never offers reveal for replacements or Bearer", async () => {
  const bridge = setup();
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  await screen.findByRole("region", { name: "引擎配置详情" });
  fireEvent.click(screen.getByRole("button", { name: "编辑配置" }));
  fireEvent.change(screen.getByLabelText("认证方式"), { target: { value: "api-key" } });
  const replacement = screen.getByLabelText("API Key", { selector: "input" });
  expect(replacement).toHaveAttribute("type", "password");
  expect(replacement).toHaveValue("");
  expect(screen.queryByRole("button", { name: "显示 API Key" })).not.toBeInTheDocument();

  fireEvent.mouseDown(screen.getByRole("tab", { name: "新建配置" }), { button: 0 });
  fireEvent.click(screen.getByRole("button", { name: "显示 API Key" }));
  fireEvent.change(screen.getByLabelText("认证方式"), { target: { value: "none" } });
  fireEvent.change(screen.getByLabelText("认证方式"), { target: { value: "api-key" } });
  expect(screen.getByLabelText("API Key", { selector: "input" })).toHaveAttribute("type", "password");

  fireEvent.click(screen.getByRole("button", { name: "显示 API Key" }));
  fireEvent.change(screen.getByLabelText("配置引擎"), { target: { value: "claude" } });
  expect(screen.getByLabelText("API Key", { selector: "input" })).toHaveAttribute("type", "password");
  fireEvent.change(screen.getByLabelText("认证方式"), { target: { value: "bearer" } });
  expect(screen.getByLabelText("Bearer Token")).toHaveAttribute("type", "password");
  expect(screen.queryByRole("button", { name: "显示 API Key" })).not.toBeInTheDocument();
});

it("saves both Agent settings in order, retries only the rejected binding, then shows one success", async () => {
  window.history.replaceState(null, "", "#/agent-configuration?agentId=a");
  const agent = { id: "a", engine: "codex", name: "原名称", profileRevision: 1 };
  const { bridge } = makeBridge({ ...emptySnapshot(), agents: [agent] });
  bridge.engineConfigurations.mockResolvedValue([summary]);
  const result = deferred<typeof agent>();
  bridge.updateAgentProfile.mockReturnValueOnce(result.promise);
  bridge.selectAgentEngineConfiguration.mockRejectedValueOnce(
    Object.assign(new Error("连接选择被拒绝"), { statusCode: 409 }),
  );
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  const form = await screen.findByRole("form", { name: "Agent 基本设置" });
  const fields = within(form);
  const select = await fields.findByLabelText("此 Agent 使用的配置");
  await waitFor(() => expect(select).toBeEnabled());
  expect(fields.getByRole("button", { name: "保存更改" })).toBeDisabled();
  fireEvent.change(fields.getByLabelText("Agent 名称"), { target: { value: "新名称" } });
  fireEvent.change(select, { target: { value: summary.id } });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(bridge.updateAgentProfile).toHaveBeenCalledExactlyOnceWith({
    agentId: agent.id,
    profile: { name: "新名称", avatar: null, expectedRevision: 1 },
  });
  expect(bridge.selectAgentEngineConfiguration).not.toHaveBeenCalled();
  const saved = { ...agent, name: "新名称", profileRevision: 2 };
  bridge.snapshot.mockResolvedValue({ ...emptySnapshot(), agents: [saved] });
  result.resolve(saved);
  expect(await fields.findByText(/Agent 资料已保存，连接配置未确认保存/)).toBeVisible();
  expect(fields.getByText("连接选择被拒绝")).toBeVisible();
  expect(screen.queryByText("Agent 设置已保存。")).not.toBeInTheDocument();
  expect(fields.getByLabelText("Agent 名称")).toHaveValue("新名称");
  expect(select).toHaveValue(summary.id);
  fireEvent.click(fields.getByRole("button", { name: "保存更改" }));
  await screen.findByText("Agent 设置已保存。");
  expect(bridge.selectAgentEngineConfiguration).toHaveBeenCalledTimes(2);
  expect(bridge.updateAgentProfile).toHaveBeenCalledOnce();
  expect(fields.getByRole("button", { name: "保存更改" })).toBeDisabled();
});

it("does not write a binding after the local profile CAS rejects", async () => {
  window.history.replaceState(null, "", "#/agent-configuration?agentId=a");
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", engine: "codex", name: "原名称", profileRevision: 1 }],
  });
  bridge.engineConfigurations.mockResolvedValue([summary]);
  bridge.updateAgentProfile.mockRejectedValueOnce(Object.assign(new Error("资料发生冲突"), { statusCode: 409 }));
  render(<Workbench bridge={bridge} />);
  const form = within(await screen.findByRole("form", { name: "Agent 基本设置" }));
  const binding = form.getByLabelText("此 Agent 使用的配置");
  await waitFor(() => expect(binding).toBeEnabled());
  fireEvent.change(form.getByLabelText("Agent 名称"), { target: { value: "本地草稿" } });
  fireEvent.change(binding, { target: { value: summary.id } });
  fireEvent.click(form.getByRole("button", { name: "保存更改" }));
  expect(await form.findByText("资料发生冲突")).toBeVisible();
  expect(form.getByLabelText("Agent 名称")).toHaveValue("本地草稿");
  expect(binding).toHaveValue(summary.id);
  expect(bridge.selectAgentEngineConfiguration).not.toHaveBeenCalled();
  expect(screen.queryByText("Agent 设置已保存。")).not.toBeInTheDocument();
});

it("isolates binding drafts on primary instance changes even for the same Agent ID", async () => {
  const bridge = setup();
  const drafts = new Map<string, string>();
  const view = (source: string) => (
    <EngineBinding
      bridge={bridge}
      agentId="a"
      source={source}
      ready
      drafts={drafts}
      onManage={() => {}}
      onBound={() => {}}
    />
  );
  const page = render(view("old"));
  const binding = await screen.findByLabelText("此 Agent 使用的配置");
  await waitFor(() => expect(binding).toBeEnabled());
  fireEvent.change(binding, { target: { value: summary.id } });
  expect(screen.getByRole("button", { name: "保存更改" })).toBeEnabled();
  page.rerender(view("new"));
  await waitFor(() => expect(binding).toBeEnabled());
  expect(binding).toHaveValue("");
  expect(screen.getByRole("button", { name: "保存更改" })).toBeDisabled();
  page.rerender(view("old"));
  await waitFor(() => expect(binding).toBeEnabled());
  expect(binding).toHaveValue(summary.id);
  expect(bridge.selectAgentEngineConfiguration).not.toHaveBeenCalled();
});

it("keeps a pending binding save blocked after immediately revisiting the same settings", async () => {
  const bridge = setup();
  const drafts = new Map<string, string>();
  const settingsDrafts = new AgentProfileDrafts();
  const pending = deferred<{ agentId: string; configurationId: string | null }>();
  bridge.selectAgentEngineConfiguration.mockReturnValueOnce(pending.promise);
  const view = () => (
    <EngineBinding
      bridge={bridge}
      agentId="a"
      ready
      drafts={drafts}
      settingsDrafts={settingsDrafts}
      onManage={() => {}}
      onBound={() => {}}
    />
  );
  const first = render(view());
  const binding = await screen.findByLabelText("此 Agent 使用的配置");
  await waitFor(() => expect(binding).toBeEnabled());
  fireEvent.change(binding, { target: { value: summary.id } });
  fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
  expect(bridge.selectAgentEngineConfiguration).toHaveBeenCalledOnce();
  first.unmount();
  render(view());
  expect(await screen.findByRole("button", { name: "正在保存…" })).toBeDisabled();
  fireEvent.submit(screen.getByRole("form", { name: "Agent 基本设置" }));
  expect(bridge.selectAgentEngineConfiguration).toHaveBeenCalledOnce();
  bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: summary.id });
  await act(async () => pending.resolve({ agentId: "a", configurationId: summary.id }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存更改" })).toBeDisabled());
  expect(screen.getByLabelText("此 Agent 使用的配置")).toHaveValue(summary.id);
  expect(bridge.selectAgentEngineConfiguration).toHaveBeenCalledOnce();
});
