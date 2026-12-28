import { composerText, replaceComposerText } from "../../test-composer";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SaveExecutionPreferences, ExecutionPreferencesReceipt } from "@cwb/runtime-core";
import { Workbench } from "../../Workbench";
import { emptySnapshot, makeBridge } from "../../test-bridge";
afterEach(cleanup);
function setup() {
  window.history.replaceState(null, "", "#/conversation?conversationId=c");
  const snapshot = emptySnapshot();
  snapshot.agents = [{ id: "a", name: "Agent", engine: "codex" }];
  snapshot.conversations = [
    {
      id: "c",
      agentId: "a",
      cwd: "/tmp",
      title: "Conversation",
      executionPreferences: { revision: 0, model: null, reasoningEffort: null },
    },
  ];
  snapshot.executions = [
    {
      id: "e",
      conversationId: "c",
      agentId: "a",
      input: "running",
      attempts: 1,
      status: "running",
      nativeTurnId: "turn",
    },
  ];
  const f = makeBridge(snapshot);
  f.bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "p" });
  f.bridge.conversationExecutionPreferences.mockResolvedValue({ revision: 0, model: null, reasoningEffort: null });
  return f;
}
async function candidate() {
  fireEvent.click(await screen.findByRole("button", { name: "模型与推理设置" }));
  fireEvent.change(await screen.findByLabelText("模型"), { target: { value: "custom/model" } });
}
it("production Apply saves without sending; unknown disables send and steer but retains editable message, then reads original proof", async () => {
  const { bridge } = setup();
  let original: SaveExecutionPreferences | undefined;
  bridge.saveConversationExecutionPreferences.mockImplementation(async (input) => {
    original = input;
    throw Error("ACK lost");
  });
  bridge.executionPreferencesReceipt.mockImplementation(async () => ({
    state: "accepted",
    intent: original!,
    applied: { revision: 1, model: original!.model, reasoningEffort: original!.reasoningEffort },
  }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  const message = await screen.findByLabelText("消息");
  replaceComposerText(message, "retained draft");
  await candidate();
  fireEvent.click(screen.getByRole("button", { name: "应用于会话" }));
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce());
  expect(bridge.sendMessage).not.toHaveBeenCalled();
  expect(bridge.steerMessage).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "追加到当前回合" })).toBeDisabled();
  expect(message).toHaveAttribute("contenteditable", "true");
  expect(composerText(message)).toBe("retained draft");
  fireEvent.click(
    within(screen.getByRole("form", { name: "模型与推理设置" })).getByRole("button", { name: "只读核对原设置回执" }),
  );
  await waitFor(() => expect(bridge.executionPreferencesReceipt).toHaveBeenCalledWith(original!.id));
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce();
});
it("production CAS conflict retains candidate and requires explicit rebase", async () => {
  const { bridge } = setup();
  bridge.saveConversationExecutionPreferences.mockImplementation(
    async (input) =>
      ({
        state: "accepted",
        intent: input,
        applied: { revision: input.expectedRevision + 1, model: input.model, reasoningEffort: input.reasoningEffort },
      }) as ExecutionPreferencesReceipt,
  );
  // The first save observes a concurrent change; opening the menu still reads revision zero.
  bridge.conversationExecutionPreferences
    .mockResolvedValueOnce({ revision: 0, model: null, reasoningEffort: null })
    .mockResolvedValue({ revision: 1, model: "other", reasoningEffort: "low" });
  bridge.saveConversationExecutionPreferences.mockRejectedValueOnce(
    Object.assign(Error("revision conflict"), { statusCode: 409 }),
  );
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByLabelText("消息");
  await candidate();
  fireEvent.click(screen.getByRole("button", { name: "应用于会话" }));
  await screen.findByRole("button", { name: "重新应用我的选择" });
  expect(screen.getByLabelText("模型")).toHaveValue("custom/model");
  expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "重新应用我的选择" }));
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledTimes(2));
  expect(bridge.saveConversationExecutionPreferences.mock.calls[1]![0]).toMatchObject({
    model: "custom/model",
    expectedRevision: 1,
  });
  expect(bridge.sendMessage).not.toHaveBeenCalled();
});

it("applies only the Agent target, preserves inherited defaults, and recovers an Agent revision conflict by resetting", async () => {
  const { bridge } = setup();
  const latest = { revision: 1, model: "agent-model", reasoningEffort: "medium" };
  const snapshot = await bridge.snapshot();
  snapshot.agents = snapshot.agents.map((agent) => ({ ...agent, executionPreferences: latest }));
  bridge.snapshot.mockResolvedValue(snapshot);
  bridge.saveConversationExecutionPreferences.mockRejectedValueOnce(
    Object.assign(Error("Agent revision conflict"), { statusCode: 409 }),
  );
  bridge.saveConversationExecutionPreferences.mockImplementation(async (input) => ({
    state: "accepted",
    intent: input,
    applied: { revision: input.expectedRevision + 1, model: input.model, reasoningEffort: input.reasoningEffort },
  }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByLabelText("消息");
  await candidate();
  const more = () => screen.getByRole("button", { name: "更多应用方式" });
  fireEvent.keyDown(more(), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("menuitem", { name: "应用于 Agent" }), { key: "Enter" });
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce());
  expect(bridge.saveConversationExecutionPreferences.mock.calls[0][0]).toMatchObject({
    agentId: "a",
    model: "custom/model",
    reasoningEffort: "medium",
    expectedRevision: 1,
  });
  expect(bridge.saveConversationExecutionPreferences.mock.calls[0][0]).not.toHaveProperty("conversationId");
  await waitFor(() => expect(more()).toBeDisabled());
  expect(await screen.findByText("Agent 设置已变化，请重置修改后重新应用。")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "重置修改" }));
  await waitFor(() => expect(more()).toBeEnabled());
  expect(screen.getByLabelText("模型")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("模型"), { target: { value: "new-agent-model" } });
  fireEvent.keyDown(more(), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("menuitem", { name: "应用于 Agent" }), { key: "Enter" });
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledTimes(2));
  expect(bridge.saveConversationExecutionPreferences.mock.calls[1][0]).toMatchObject({
    agentId: "a",
    model: "new-agent-model",
    reasoningEffort: "medium",
  });
  expect(bridge.sendMessage).not.toHaveBeenCalled();
});

it("continues to show the Agent unknown receipt even when its conversation update arrives first", async () => {
  const { bridge, emit } = setup();
  let original: SaveExecutionPreferences | undefined;
  bridge.saveConversationExecutionPreferences.mockImplementation(async (input) => {
    original = input;
    const applied = { revision: 1, model: input.model, reasoningEffort: input.reasoningEffort };
    emit({
      sequence: 1,
      event: {
        type: "agent.updated",
        agent: { id: "a", name: "Agent", engine: "codex", executionPreferences: applied },
      },
    });
    emit({
      sequence: 2,
      event: {
        type: "conversation.updated",
        conversation: {
          id: "c",
          agentId: "a",
          cwd: "/tmp",
          title: "Conversation",
          executionPreferences: { revision: 1, model: null, reasoningEffort: null },
        },
      },
    });
    throw Error("Agent ACK lost");
  });
  bridge.executionPreferencesReceipt.mockImplementation(async () => ({
    state: "accepted",
    intent: original!,
    applied: { revision: 1, model: original!.model, reasoningEffort: original!.reasoningEffort },
  }));
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByLabelText("消息");
  await candidate();
  fireEvent.keyDown(screen.getByRole("button", { name: "更多应用方式" }), { key: "Enter" });
  fireEvent.keyDown(await screen.findByRole("menuitem", { name: "应用于 Agent" }), { key: "Enter" });
  expect(await screen.findByText("Agent 设置结果待核对；暂不能发送消息。")).toBeVisible();
  expect(screen.queryByText("会话设置已变化，请比较后明确重新应用。")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "只读核对 Agent 设置回执" }));
  await waitFor(() => expect(bridge.executionPreferencesReceipt).toHaveBeenCalledWith(original!.id));
  await waitFor(() => expect(screen.queryByText("Agent 设置结果待核对；暂不能发送消息。")).not.toBeInTheDocument());
  expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce();
});
