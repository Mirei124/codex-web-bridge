import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { EngineConfigurations } from "./engine-configurations";
import { EngineBinding } from "./engine-binding";
import { Workbench } from "../Workbench";
import { makeBridge, emptySnapshot, deferred } from "../test-bridge";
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
it("locks an unknown private save and reads public state without replaying the original write", async () => {
  const bridge = setup();
  bridge.createEngineConfiguration.mockRejectedValueOnce(Error("连接中断"));
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fill();
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  await screen.findByRole("button", { name: "核对保存结果" });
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
});

it("retains the editable draft on known rejection, preserves private URL/key on edit, and requires explicit conflict comparison", async () => {
  const bridge = setup();
  bridge.updateEngineConfiguration.mockRejectedValueOnce(Object.assign(new Error("版本冲突"), { statusCode: 409 }));
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /工作连接 model-a/ }));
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
  fireEvent.click(screen.getByRole("button", { name: "从原生配置导入" }));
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
  fireEvent.click(screen.getByRole("button", { name: "保存连接配置" }));
  await waitFor(() =>
    expect(bridge.selectAgentEngineConfiguration).toHaveBeenCalledWith({ agentId: "new", configurationId: summary.id }),
  );
});
it("opens global configuration without Agents and gates an unconfigured conversation with a direct setup entry", async () => {
  const empty = makeBridge();
  const initial = render(<Workbench bridge={empty.bridge} />);
  fireEvent.click(screen.getByRole("button", { name: "引擎配置" }));
  expect(await screen.findByRole("heading", { name: "引擎配置" })).toBeVisible();
  initial.unmount();
  const { bridge } = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", engine: "codex", name: "助手" }],
    conversations: [{ id: "c", agentId: "a", cwd: "/tmp", title: "会话一" }],
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(screen.getByRole("button", { name: "引擎配置" }));
  await screen.findByRole("heading", { name: "引擎配置" });
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  fireEvent.click(await screen.findByRole("button", { name: "会话一" }));
  await screen.findByText("此 Agent 还未选择连接配置，暂时不能发送消息。");
  expect(screen.getByLabelText("消息")).toBeDisabled();
  expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "切换目录" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "切换目录" }));
  await waitFor(() => expect(bridge.changeDirectory).toHaveBeenCalledWith({ conversationId: "c", cwd: "/tmp/chosen" }));
  expect(screen.getByLabelText("消息")).toBeDisabled();
  expect(bridge.sendMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "配置 Agent" }));
  await screen.findByRole("form", { name: "Agent 连接配置" });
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
  fireEvent.click(screen.getByRole("button", { name: "保存连接配置" }));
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
  expect(screen.getByRole("button", { name: "新建配置" })).toBeEnabled();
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
