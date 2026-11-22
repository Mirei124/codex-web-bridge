import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Actions, DockLocation } from "flexlayout-react";
import { WorkbenchClientsProvider, useWorkbenchClients } from "./clients-context";
import { useWorkbenchShell } from "./use-workbench-shell";
import { PrimaryDock } from "./primary-dock";
import { primaryDock } from "./layout/primary-dock";
import { dockGroups } from "./layout/dock-model";
import { deferred, emptySnapshot, makeBridge } from "./test-bridge";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { StoredExecution } from "@cwb/runtime-core";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function Harness({ bridge }: { bridge: DesktopBridge }) {
  const shell = useWorkbenchShell(bridge, "dashboard");
  const { quickClient } = useWorkbenchClients();
  return (
    <>
      <button onClick={() => shell.navigate({ kind: "conversation", conversationId: "b" })}>Open Beta</button>
      <button onClick={() => shell.navigate({ kind: "agent-configuration", agentId: "agent-a" })}>
        Configure Alpha
      </button>
      <button onClick={() => shell.navigate({ kind: "conversation", conversationId: "a" })}>Open Alpha</button>
      <output data-testid="draft-a">{quickClient.messageDraft("test-runtime", "a").text}</output>
      <PrimaryDock shell={shell} bridge={bridge} />
    </>
  );
}
function setup() {
  window.history.replaceState(null, "", "#/conversation?conversationId=a");
  const snapshot = emptySnapshot();
  snapshot.agents = [
    { id: "agent-a", name: "Alpha Agent", engine: "codex" },
    { id: "agent-b", name: "Beta Agent", engine: "codex" },
  ];
  snapshot.conversations = [
    { id: "a", agentId: "agent-a", cwd: "/alpha", title: "Alpha" },
    { id: "b", agentId: "agent-b", cwd: "/beta", title: "Beta" },
  ];
  const fixture = makeBridge(snapshot);
  fixture.bridge.agentEngineConfiguration.mockImplementation(async (agentId) => ({
    agentId,
    configurationId: agentId + "-profile",
  }));
  render(
    <WorkbenchClientsProvider bridge={fixture.bridge}>
      <Harness bridge={fixture.bridge} />
    </WorkbenchClientsProvider>,
  );
  return fixture;
}
it("two explicit panes retain independent drafts and bindings; closing a submitting pane does not unlock or replay it", async () => {
  const f = setup();
  const pending = deferred<StoredExecution>();
  f.bridge.sendMessage.mockReturnValue(pending.promise);
  const alpha = await screen.findByLabelText("消息");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  fireEvent.change(alpha, { target: { value: "Alpha original" } });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(f.bridge.sendMessage).toHaveBeenCalledOnce());
  fireEvent.change(alpha, { target: { value: "Alpha newer draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Open Beta" }));
  const beta = await screen.findByRole("textbox", { name: "消息" });
  expect(beta).toHaveValue("");
  fireEvent.change(beta, { target: { value: "Beta draft" } });
  const dock = primaryDock(f.bridge, "test-runtime");
  act(() =>
    dock.model.doAction(
      Actions.moveNode(dock.panelId("a", "conversation"), dockGroups(dock.model)[0]!.getId(), DockLocation.RIGHT, -1),
    ),
  );
  await waitFor(() => expect(screen.getAllByLabelText("消息")).toHaveLength(2));
  expect(screen.getAllByRole("form").map((form) => form.getAttribute("aria-label"))).toEqual(
    expect.arrayContaining(["发送消息 · Alpha · a", "发送消息 · Beta · b"]),
  );
  expect(screen.getByRole("region", { name: "会话消息 · Alpha · a" })).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "会话消息 · Beta · b" })).toBeInTheDocument();
  expect(screen.getAllByRole("group", { name: "打开此会话工作区" })).toHaveLength(2);
  const alphaPane = screen.getByRole("heading", { name: "Alpha" }).closest(".conversation-view")! as HTMLElement;
  expect(within(alphaPane).getByLabelText("消息")).toHaveValue("Alpha newer draft");
  expect(within(alphaPane).getByRole("button", { name: "正在提交…" })).toBeDisabled();
  act(() => dock.model.doAction(Actions.deleteTab(dock.panelId("a", "conversation"))));
  fireEvent.click(screen.getByRole("button", { name: "Open Alpha" }));
  const reopened = await screen.findByRole("heading", { name: "Alpha" });
  const reopenedPane = reopened.closest(".conversation-view")! as HTMLElement;
  expect(within(reopenedPane).getByLabelText("消息")).toHaveValue("Alpha newer draft");
  expect(within(reopenedPane).getByRole("button", { name: "正在提交…" })).toBeDisabled();
  expect(f.bridge.sendMessage).toHaveBeenCalledOnce();
  const input = f.bridge.sendMessage.mock.calls[0]![0];
  await act(async () => pending.resolve({ ...input, agentId: "agent-a", status: "queued", attempts: 0 }));
  await waitFor(() => expect(within(reopenedPane).getByRole("button", { name: "发送" })).toBeEnabled());
  expect(within(reopenedPane).getByLabelText("消息")).toHaveValue("Alpha newer draft");
  expect(f.bridge.agentEngineConfiguration).toHaveBeenCalledWith("agent-a");
  expect(f.bridge.agentEngineConfiguration).toHaveBeenCalledWith("agent-b");
});

it("returning from configuration refreshes both visible bindings before enabling either pane", async () => {
  const f = setup();
  await screen.findByLabelText("消息");
  fireEvent.click(screen.getByRole("button", { name: "Open Beta" }));
  await screen.findByRole("heading", { name: "Beta" });
  const dock = primaryDock(f.bridge, "test-runtime");
  act(() =>
    dock.model.doAction(
      Actions.moveNode(dock.panelId("a", "conversation"), dockGroups(dock.model)[0]!.getId(), DockLocation.RIGHT, -1),
    ),
  );
  await waitFor(() => expect(screen.getAllByRole("button", { name: "发送" })).toHaveLength(2));
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: "发送" }).every((button) => !button.hasAttribute("disabled"))).toBe(
      true,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Configure Alpha" }));
  await waitFor(() => expect(screen.queryByRole("textbox", { name: "消息" })).not.toBeInTheDocument());
  f.bridge.agentEngineConfiguration.mockImplementation(async (agentId) => ({
    agentId,
    configurationId: agentId === "agent-a" ? null : "updated-beta",
  }));
  const calls = f.bridge.agentEngineConfiguration.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Open Alpha" }));
  await waitFor(() => expect(f.bridge.agentEngineConfiguration.mock.calls.length).toBeGreaterThanOrEqual(calls + 2));
  const alphaPane = (await screen.findByRole("heading", { name: "Alpha" })).closest(
    ".conversation-view",
  )! as HTMLElement;
  await waitFor(() => expect(within(alphaPane).getByRole("button", { name: "发送" })).toBeDisabled());
  const betaPane = screen.getByRole("heading", { name: "Beta" }).closest(".conversation-view")! as HTMLElement;
  await waitFor(() => expect(within(betaPane).getByRole("button", { name: "发送" })).toBeEnabled());
});
it("title updates preserve navigation and never reopen a closed tab or an empty workspace", async () => {
  const f = setup();
  await screen.findByRole("heading", { name: "Alpha" });
  fireEvent.click(screen.getByRole("button", { name: "Open Beta" }));
  await screen.findByRole("heading", { name: "Beta" });
  const dock = primaryDock(f.bridge, "test-runtime");
  const betaHash = window.location.hash;
  act(() => dock.model.doAction(Actions.deleteTab(dock.panelId("a", "conversation"))));
  act(() =>
    f.emit({
      sequence: 1,
      event: {
        type: "conversation.updated",
        conversation: { id: "a", agentId: "agent-a", cwd: "/alpha", title: "Alpha renamed" },
      },
    }),
  );
  expect(dock.model.getNodeById(dock.panelId("a", "conversation"))).toBeUndefined();
  act(() =>
    f.emit({
      sequence: 2,
      event: {
        type: "conversation.updated",
        conversation: { id: "b", agentId: "agent-b", cwd: "/beta", title: "Beta renamed" },
      },
    }),
  );
  await screen.findByRole("tab", { name: "Beta renamed" });
  expect(window.location.hash).toBe(betaHash);
  act(() => dock.model.doAction(Actions.deleteTab(dock.panelId("b", "conversation"))));
  await screen.findByText(/没有打开的标签/);
  act(() =>
    f.emit({
      sequence: 3,
      event: {
        type: "conversation.updated",
        conversation: { id: "b", agentId: "agent-b", cwd: "/beta", title: "Beta latest" },
      },
    }),
  );
  expect(dock.model.getNodeById(dock.panelId("b", "conversation"))).toBeUndefined();
  expect(window.location.hash).toBe(betaHash);
  fireEvent.click(screen.getByRole("button", { name: "Open Beta" }));
  await screen.findByRole("heading", { name: "Beta latest" });
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
});
