import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workbench } from "../Workbench";
import { emptySnapshot, makeBridge } from "../test-bridge";
afterEach(cleanup);
it("keeps all ordinary conversations independent of navigation and preserves an active execution when filters hide it", async () => {
  const snapshot = {
    ...emptySnapshot(),
    agents: [
      { id: "a", engine: "codex", name: "Alpha" },
      { id: "b", engine: "codex", name: "Beta" },
    ],
    projects: [
      { id: "p", name: "Project A", cwd: "/a", archived: false, revision: 1 },
      { id: "q", name: "Project B", cwd: "/b", group: "未分组", archived: false, revision: 1 },
    ],
    conversations: [
      { id: "one", agentId: "a", projectId: "p", cwd: "/a", title: "Conversation A" },
      { id: "two", agentId: "b", projectId: "q", cwd: "/b", title: "Conversation B" },
      {
        id: "group",
        agentId: "a",
        cwd: "/g",
        title: "Dedicated hidden",
        purpose: { kind: "group-member" as const, groupId: "g", memberId: "m" },
      },
    ],
    executions: [
      {
        id: "run",
        conversationId: "one",
        agentId: "a",
        input: "Still running",
        status: "running" as const,
        attempts: 1,
      },
    ],
  };
  const { bridge } = makeBridge(snapshot);
  window.history.replaceState(null, "", "#/conversation?conversationId=one");
  render(<Workbench bridge={bridge} />);
  await screen.findByRole("heading", { name: "Conversation A", level: 1 });
  const sidebar = within(screen.getByRole("complementary", { name: "工作区导航" }));
  expect(sidebar.getByRole("button", { name: "Conversation A" })).toBeInTheDocument();
  expect(sidebar.getByRole("button", { name: "Conversation B" })).toBeInTheDocument();
  expect(sidebar.queryByRole("button", { name: "Dedicated hidden" })).not.toBeInTheDocument();
  fireEvent.mouseDown(sidebar.getByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.click(sidebar.getByRole("button", { name: "Project B" }));
  await screen.findByRole("heading", { name: "Project B", level: 1 });
  fireEvent.mouseDown(sidebar.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  expect(sidebar.getByRole("button", { name: "Conversation A" })).toBeInTheDocument();
  fireEvent.click(sidebar.getByRole("button", { name: "Conversation A" }));
  await screen.findByRole("heading", { name: "Conversation A", level: 1 });
  const route = window.location.hash;
  const header = sidebar.getByRole("heading", { name: /^对话/ }).parentElement!;
  const funnel = sidebar.getByRole("button", { name: "筛选列表" });
  const add = sidebar.getByRole("button", { name: "新建会话" });
  expect(header).toContainElement(funnel);
  expect(header).toContainElement(add);
  expect(funnel.className).toBe(add.className);
  expect(funnel).toHaveAttribute("title", "筛选列表");
  expect(funnel).toHaveAttribute("aria-expanded", "false");
  expect(funnel.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(header).not.toContainElement(sidebar.getByRole("button", { name: "搜索工作区" }));
  fireEvent.click(funnel);
  const agents = await screen.findByRole("button", { name: "会话 Agent" });
  expect(funnel.className).toBe(add.className);
  expect(funnel).toHaveAttribute("aria-expanded", "true");
  expect(header.compareDocumentPosition(agents) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    agents.compareDocumentPosition(sidebar.getByRole("navigation", { name: "对话" })) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.keyDown(agents, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Beta" }));
  fireEvent.click(sidebar.getByRole("button", { name: "筛选列表" }));
  await waitFor(() => expect(sidebar.queryByRole("button", { name: "Conversation A" })).not.toBeInTheDocument());
  const chips = sidebar.getByRole("group", { name: "当前列表筛选" });
  expect(chips).toHaveClass("min-h-0", "overflow-auto");
  expect(sidebar.getByRole("navigation", { name: "对话" })).toHaveClass("min-h-16", "overflow-y-auto");
  expect(header.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(
    chips.compareDocumentPosition(sidebar.getByRole("navigation", { name: "对话" })) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(sidebar.getAllByRole("button", { name: "重置筛选" })).toHaveLength(1);
  expect(screen.getByRole("heading", { name: "Conversation A", level: 1 })).toBeInTheDocument();
  expect(window.location.hash).toBe(route);
  expect(sidebar.getByText("当前会话已被列表筛选隐藏，仍保持打开。")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText("会话 Agent", { selector: "label" })).not.toBeInTheDocument());
  fireEvent.mouseDown(sidebar.getByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
  expect(sidebar.getByRole("button", { name: "Conversation A" })).toBeInTheDocument();
  expect(sidebar.getByRole("button", { name: "Conversation B" })).toBeInTheDocument();
  fireEvent.click(sidebar.getByRole("button", { name: "筛选列表" }));
  fireEvent.keyDown(await sidebar.findByRole("button", { name: "会话 Agent" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Alpha" }));
  fireEvent.click(sidebar.getByRole("button", { name: "筛选列表" }));
  expect(sidebar.getByRole("button", { name: "Conversation A" })).toBeInTheDocument();
  expect(sidebar.queryByRole("button", { name: "Conversation B" })).not.toBeInTheDocument();
  fireEvent.click(sidebar.getByRole("button", { name: "重置筛选" }));
  expect(sidebar.getByRole("button", { name: "Conversation B" })).toBeInTheDocument();
  fireEvent.mouseDown(sidebar.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  expect(sidebar.queryByRole("button", { name: "Conversation A" })).not.toBeInTheDocument();
  fireEvent.click(sidebar.getByRole("button", { name: "重置筛选" }));
  expect(sidebar.getByRole("button", { name: "Conversation A" })).toBeInTheDocument();
  expect(sidebar.getByRole("button", { name: "Conversation B" })).toBeInTheDocument();
  expect(window.location.hash).toBe(route);
  expect(bridge.cancelExecution).not.toHaveBeenCalled();
  expect(bridge.changeDirectory).not.toHaveBeenCalled();
  expect(bridge.sendMessage).not.toHaveBeenCalled();
});

it("moves focus through removed filter chips and falls back to this tab's filter button", async () => {
  const agents = ["Alpha", "Beta", "Gamma"].map((name) => ({ id: name, name, engine: "codex" }));
  const { bridge } = makeBridge({ ...emptySnapshot(), agents });
  window.history.replaceState(null, "", "#/welcome");
  render(<Workbench bridge={bridge} />);
  const sidebar = within(await screen.findByRole("complementary", { name: "工作区导航" }));
  fireEvent.mouseDown(sidebar.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  const trigger = sidebar.getByRole("button", { name: "筛选列表" });
  fireEvent.click(trigger);
  fireEvent.keyDown(await sidebar.findByRole("button", { name: "会话 Agent" }), { key: "Enter" });
  for (const { name } of agents) fireEvent.click(await screen.findByRole("menuitemcheckbox", { name }));
  fireEvent.click(trigger);
  const summary = within(await sidebar.findByRole("group", { name: "当前列表筛选" }));
  const alpha = summary.getByRole("button", { name: "会话 Agent：Alpha 移除筛选" });
  const beta = summary.getByRole("button", { name: "会话 Agent：Beta 移除筛选" });
  const gamma = summary.getByRole("button", { name: "会话 Agent：Gamma 移除筛选" });
  beta.focus();
  fireEvent.click(beta);
  expect(gamma).toHaveFocus();
  fireEvent.click(gamma);
  expect(alpha).toHaveFocus();
  fireEvent.click(alpha);
  expect(trigger).toHaveFocus();
  expect(sidebar.queryByRole("group", { name: "当前列表筛选" })).toBeNull();
});
