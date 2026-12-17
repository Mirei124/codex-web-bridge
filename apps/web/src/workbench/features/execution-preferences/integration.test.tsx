import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SaveConversationExecutionPreferences, ExecutionPreferencesReceipt } from "@cwb/runtime-core";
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
  fireEvent.keyDown(await screen.findByLabelText("模型来源"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "手动输入模型 ID" }));
  fireEvent.change(await screen.findByLabelText("模型 ID"), { target: { value: "custom/model" } });
}
it("production Apply saves without sending; unknown disables send and steer but retains editable message, then reads original proof", async () => {
  const { bridge } = setup();
  let original: SaveConversationExecutionPreferences | undefined;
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
  fireEvent.change(message, { target: { value: "retained draft" } });
  await candidate();
  fireEvent.click(screen.getByRole("button", { name: "应用于会话" }));
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledOnce());
  expect(bridge.sendMessage).not.toHaveBeenCalled();
  expect(bridge.steerMessage).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "追加到当前回合" })).toBeDisabled();
  expect(message).toBeEnabled();
  expect(message).toHaveValue("retained draft");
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
  expect(screen.getByLabelText("模型 ID")).toHaveValue("custom/model");
  expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "重新应用我的选择" }));
  await waitFor(() => expect(bridge.saveConversationExecutionPreferences).toHaveBeenCalledTimes(2));
  expect(bridge.saveConversationExecutionPreferences.mock.calls[1]![0]).toMatchObject({
    model: "custom/model",
    expectedRevision: 1,
  });
  expect(bridge.sendMessage).not.toHaveBeenCalled();
});
