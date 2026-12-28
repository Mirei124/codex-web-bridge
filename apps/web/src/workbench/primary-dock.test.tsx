import { composerText, replaceComposerText } from "./test-composer";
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
import { latestOffset, mockReadingGeometry, readingHistory, readRound } from "./features/messages/reading-test-fixture";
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
function setup(executions: StoredExecution[] = []) {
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
  snapshot.executions = executions;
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
  await waitFor(() => expect(alpha).toHaveAttribute("contenteditable", "true"));
  replaceComposerText(alpha, "Alpha original");
  await waitFor(() => expect(screen.getByRole("button", { name: "发送" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(f.bridge.sendMessage).toHaveBeenCalledOnce());
  replaceComposerText(alpha, "Alpha newer draft");
  fireEvent.click(screen.getByRole("button", { name: "Open Beta" }));
  const beta = await screen.findByRole("textbox", { name: "消息" });
  expect(composerText(beta)).toBe("");
  replaceComposerText(beta, "Beta draft");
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
  expect(screen.getByRole("group", { name: "打开此会话工作区" })).toBeVisible();
  const alphaPane = screen.getByRole("heading", { name: "Alpha" }).closest(".conversation-view")! as HTMLElement;
  expect(composerText(within(alphaPane).getByLabelText("消息"))).toBe("Alpha newer draft");
  expect(within(alphaPane).getByRole("button", { name: "正在提交…" })).toBeDisabled();
  act(() => dock.model.doAction(Actions.deleteTab(dock.panelId("a", "conversation"))));
  fireEvent.click(screen.getByRole("button", { name: "Open Alpha" }));
  const reopened = await screen.findByRole("heading", { name: "Alpha" });
  const reopenedPane = reopened.closest(".conversation-view")! as HTMLElement;
  expect(composerText(within(reopenedPane).getByLabelText("消息"))).toBe("Alpha newer draft");
  expect(within(reopenedPane).getByRole("button", { name: "正在提交…" })).toBeDisabled();
  expect(f.bridge.sendMessage).toHaveBeenCalledOnce();
  const input = f.bridge.sendMessage.mock.calls[0]![0];
  await act(async () => pending.resolve({ ...input, agentId: "agent-a", status: "queued", attempts: 0 }));
  await waitFor(() => expect(within(reopenedPane).getByRole("button", { name: "发送" })).toBeEnabled());
  expect(composerText(within(reopenedPane).getByLabelText("消息"))).toBe("Alpha newer draft");
  expect(f.bridge.agentEngineConfiguration).toHaveBeenCalledWith("agent-a");
  expect(f.bridge.agentEngineConfiguration).toHaveBeenCalledWith("agent-b");
});

it("returning from configuration refreshes both visible bindings before enabling either pane", async () => {
  const f = setup();
  const alpha = await screen.findByRole("textbox", { name: "消息" });
  await waitFor(() => expect(alpha).toHaveAttribute("contenteditable", "true"));
  replaceComposerText(alpha, "Alpha draft");
  fireEvent.click(screen.getByRole("button", { name: "Open Beta" }));
  const beta = within(
    (await screen.findByRole("heading", { name: "Beta" })).closest(".conversation-view")! as HTMLElement,
  ).getByRole("textbox", { name: "消息" });
  await waitFor(() => expect(beta).toHaveAttribute("contenteditable", "true"));
  replaceComposerText(beta, "Beta draft");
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
  expect(composerText(within(alphaPane).getByLabelText("消息"))).toBe("Alpha draft");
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

it("keeps each ordinary split pane's anchor, follows at bottom, and quotes into the owning composer", async () => {
  mockReadingGeometry();
  const alpha = readingHistory("a", "agent-a");
  const beta = readingHistory("b", "agent-b");
  const f = setup([...alpha, ...beta]);
  const alphaLabel = "会话消息 · Alpha · a";
  let alphaRegion = await screen.findByRole("region", { name: alphaLabel });
  expect(alphaRegion.scrollTop).toBe(latestOffset(alphaRegion));
  expect(within(alphaRegion).getAllByRole("article")).toHaveLength(40);
  const round = () => {
    expect(alphaRegion).toBeInTheDocument();
    return within(alphaRegion).getByLabelText("第50轮消息", { selector: "article" });
  };
  readRound(alphaRegion, round());
  expect(round()).toBeVisible();
  expect(round().getBoundingClientRect().top).toBe(-6);

  fireEvent.click(screen.getByRole("button", { name: "Open Beta" }));
  await screen.findByRole("heading", { name: "Beta" });
  const dock = primaryDock(f.bridge, "test-runtime");
  act(() =>
    dock.model.doAction(
      Actions.moveNode(dock.panelId("a", "conversation"), dockGroups(dock.model)[0]!.getId(), DockLocation.RIGHT, -1),
    ),
  );
  const [visibleAlpha, betaRegion] = await waitFor(() => {
    const regions = screen.getAllByRole("region", { name: /会话消息/ });
    expect(regions).toHaveLength(2);
    return [
      regions.find((region) => region.getAttribute("aria-label") === alphaLabel)!,
      regions.find((region) => region.getAttribute("aria-label") === "会话消息 · Beta · b")!,
    ] as const;
  });
  alphaRegion = visibleAlpha;
  expect(round().getBoundingClientRect().top).toBe(-6);
  const betaBefore = betaRegion.scrollTop;

  const alphaView = within(alphaRegion.closest<HTMLElement>(".conversation-view")!);
  expect(alphaView.getByRole("heading", { name: "Alpha" })).toBeVisible();
  fireEvent.click(alphaView.getByRole("button", { name: "加载更早消息" }));
  expect(within(alphaRegion).getAllByRole("article")).toHaveLength(80);
  expect(round().getBoundingClientRect().top).toBe(-6);
  expect(betaRegion.scrollTop).toBe(betaBefore);

  fireEvent.mouseDown(alphaView.getByRole("tab", { name: "轨迹" }), { button: 0, ctrlKey: false });
  expect(screen.queryByRole("region", { name: alphaLabel })).not.toBeInTheDocument();
  fireEvent.mouseDown(alphaView.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  alphaRegion = alphaView.getByRole("region", { name: alphaLabel });
  expect(round()).toBeVisible();
  expect(round().getBoundingClientRect().top).toBe(-6);

  act(() =>
    f.emit({
      sequence: 1,
      event: {
        type: "execution.output",
        conversationId: "a",
        executionId: alpha[47]!.id,
        text: "A longer streaming update ".repeat(10),
      },
    }),
  );
  expect(round().getBoundingClientRect().top).toBe(-6);
  act(() =>
    f.emit({
      sequence: 2,
      event: {
        type: "execution.output",
        conversationId: "b",
        executionId: beta.at(-1)!.id,
        text: "Growing latest reply ".repeat(10),
      },
    }),
  );
  expect(betaRegion.scrollTop).toBeGreaterThan(betaBefore);
  expect(betaRegion.scrollTop).toBe(latestOffset(betaRegion));
  expect(round().getBoundingClientRect().top).toBe(-6);
  act(() =>
    f.emit({
      sequence: 3,
      event: {
        type: "execution.updated",
        conversationId: "a",
        execution: { ...alpha.at(-1)!, id: "a-new", status: "completed", output: "New while reading" },
      },
    }),
  );
  expect(within(alphaRegion).getByText("New while reading")).toBeInTheDocument();
  expect(round().getBoundingClientRect().top).toBe(-6);

  fireEvent.contextMenu(within(round()).getByLabelText("第50轮助手消息", { selector: "[data-message-body]" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "引用第50轮助手消息" }));
  expect(composerText(alphaView.getByRole("textbox", { name: "消息" }))).toBe("> Answer 50\n\n");
  const betaView = within(betaRegion.closest<HTMLElement>(".conversation-view")!);
  expect(betaView.getByRole("heading", { name: "Beta" })).toBeVisible();
  expect(composerText(betaView.getByRole("textbox", { name: "消息" }))).toBe("");
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();

  fireEvent.click(alphaView.getByRole("button", { name: "回到最新" }));
  expect(alphaRegion.scrollTop).toBe(latestOffset(alphaRegion));
  expect(alphaRegion).toHaveFocus();
});
