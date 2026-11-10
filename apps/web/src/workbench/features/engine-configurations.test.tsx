import React from "react";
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
it("keeps the exact create intent across a lost acknowledgement and clears write-only credentials only after acceptance", async () => {
  const bridge = setup();
  bridge.createEngineConfiguration.mockRejectedValueOnce(new Error("连接中断"));
  bridge.createEngineConfiguration.mockResolvedValueOnce({ ...summary, name: "新连接" });
  render(<EngineConfigurations bridge={bridge} active ready onChanged={() => {}} />);
  fill();
  fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
  await screen.findByRole("button", { name: "核对保存结果" });
  expect(screen.getByLabelText("API Key")).toHaveValue("private-test-key");
  expect(screen.getByLabelText("模型")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "核对保存结果" }));
  await screen.findByText("已保存，下一轮执行使用新配置。");
  expect(bridge.createEngineConfiguration.mock.calls[1][0]).toEqual(bridge.createEngineConfiguration.mock.calls[0][0]);
  expect(screen.queryByLabelText("API Key")).not.toBeInTheDocument();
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
it("uses only picker-provided import paths, shows unsupported preview, and keeps drafts across central navigation", async () => {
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
  expect(screen.getByLabelText("Codex config.toml")).toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("button", { name: "选择配置文件" }));
  await waitFor(() => expect(screen.getByLabelText("Codex config.toml")).toHaveValue("/fixture/config.toml"));
  fireEvent.click(screen.getByRole("button", { name: "预览导入" }));
  await screen.findByText("OAuth 暂不支持");
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  expect(bridge.previewCodexImport).toHaveBeenCalledWith({ configPath: "/fixture/config.toml", authPath: undefined });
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
