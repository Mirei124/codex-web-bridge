import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workbench } from "../Workbench";
import { deferred, emptySnapshot, makeBridge } from "../test-bridge";
import { invalidRouteMessage } from "./routes";
afterEach(cleanup);
const snapshot = {
  ...emptySnapshot(),
  agents: [{ id: "a", engine: "codex", name: "路由助理" }],
  conversations: [{ id: "c", agentId: "a", cwd: "/tmp/private", title: "深链会话" }],
};
it("waits for the initial snapshot before resolving a valid conversation deep link and restores it on remount", async () => {
  window.history.replaceState(null, "", "#/conversation?conversationId=c");
  const pending = deferred<typeof snapshot>();
  const { bridge } = makeBridge(snapshot);
  bridge.snapshot.mockReturnValue(pending.promise);
  const view = render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await waitFor(() => expect(bridge.snapshot).toHaveBeenCalled());
  expect(window.location.hash).toBe("#/conversation?conversationId=c");
  expect(screen.queryByText(invalidRouteMessage)).not.toBeInTheDocument();
  pending.resolve(snapshot);
  await screen.findByRole("textbox", { name: "消息" });
  expect(window.location.hash).toBe("#/conversation?conversationId=c");
  view.unmount();
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByRole("textbox", { name: "消息" });
  expect(bridge.createConversation).not.toHaveBeenCalled();
  expect(window.location.hash).not.toContain("private");
});
it("retains an explicitly selected initial project tab while the first snapshot is loading", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const pending = deferred<typeof snapshot>();
  const { bridge } = makeBridge(snapshot);
  bridge.snapshot.mockReturnValue(pending.promise);
  render(<Workbench bridge={bridge} />);
  const list = within(await screen.findByRole("tablist", { name: "会话导航分类" }));
  const projects = list.getByRole("tab", { name: "项目" });
  expect(list.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["项目", "对话", "Agent", "原生"]);
  expect(projects).toHaveAttribute("aria-selected", "true");
  fireEvent.mouseDown(projects, { button: 0, ctrlKey: false });
  pending.resolve(snapshot);
  await list.findByRole("tab", { name: "项目", selected: true });
  await screen.findByRole("button", { name: "深链会话" });
  expect(projects).toHaveAttribute("aria-selected", "true");
  expect(list.getByRole("tab", { name: "对话" })).toHaveAttribute("aria-selected", "false");
});
it.each([
  "#/conversation?conversationId=deleted",
  "#/project?projectId=deleted",
  "#/groups?groupId=deleted",
  "#/devices?hostId=deleted",
  "#/not-a-page",
  "#/welcome?password=secret",
])("falls back from %s without creating entities", async (hash) => {
  window.history.replaceState(null, "", hash);
  const { bridge } = makeBridge(snapshot);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await screen.findByText(invalidRouteMessage);
  expect(window.location.hash).toBe("#/welcome");
  expect(bridge.createConversation).not.toHaveBeenCalled();
  expect(bridge.createProject).not.toHaveBeenCalled();
  expect(bridge.createGroup).not.toHaveBeenCalled();
  expect(bridge.connectRemoteHost).not.toHaveBeenCalled();
});
it("synchronizes menu navigation with Back and Forward without pushing replacement history entries", async () => {
  const { bridge } = makeBridge(snapshot);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  await within(screen.getByRole("complementary", { name: "工作区导航" })).findByRole("button", { name: "新建会话" });
  fireEvent.click(screen.getByRole("button", { name: "深链会话" }));
  await screen.findByRole("textbox", { name: "消息" });
  const conversationHash = window.location.hash;
  fireEvent.click(screen.getByRole("button", { name: "默认设置" }));
  await screen.findByRole("heading", { name: "工作台默认设置" });
  const length = window.history.length;
  window.history.back();
  await screen.findByRole("textbox", { name: "消息" });
  expect(window.location.hash).toBe(conversationHash);
  window.history.forward();
  await screen.findByRole("heading", { name: "工作台默认设置" });
  expect(window.history.length).toBe(length);
});

it("groups all ordinary sessions by Agent and separately lists unassigned sessions despite conversation filters", async () => {
  window.history.replaceState(null, "", "#/welcome");
  const project = { id: "p", name: "已选项目", cwd: "/project", revision: 1, archived: false };
  const other = { id: "b", name: "另一助理", engine: "codex" };
  const grouped: import("@cwb/runtime-core").Conversation[] = [
    ...snapshot.conversations,
    { id: "p-session", agentId: "b", projectId: "p", cwd: "/project", title: "项目会话" },
    ...Array.from({ length: 32 }, (_, index) => ({
      id: `free-${index}`,
      agentId: "b",
      cwd: "/tmp",
      title: `普通会话 ${index}`,
    })),
    {
      id: "internal",
      agentId: "b",
      cwd: "/tmp",
      title: "群内部会话",
      purpose: { kind: "group-member", groupId: "g", memberId: "m" },
    },
  ];
  const { bridge } = makeBridge({
    ...snapshot,
    agents: [...snapshot.agents, other],
    projects: [project],
    conversations: grouped,
  });
  bridge.projects.mockResolvedValue([project]);
  render(<Workbench bridge={bridge} clientKind="dashboard" />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话 Agent" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "路由助理" }));
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  expect(screen.queryByRole("button", { name: "普通会话 31" })).not.toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  const nav = screen.getByRole("navigation", { name: "项目" });
  expect(within(nav).getByRole("button", { name: "普通会话 31" })).toBeVisible();
  expect(within(nav).queryByRole("button", { name: "项目会话" })).not.toBeInTheDocument();
  expect(within(nav).queryByRole("button", { name: "群内部会话" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "项目设备" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  expect(await screen.findByRole("button", { name: "项目设备" })).toBeVisible();
  expect(screen.getByRole("button", { name: "项目状态" })).toHaveTextContent("未归档");
  expect(screen.getByRole("button", { name: "项目状态" })).not.toHaveTextContent("1");
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  fireEvent.click(within(nav).getByRole("button", { name: "已选项目" }));
  await screen.findByRole("heading", { name: "已选项目" });
  fireEvent.click(within(nav).getByRole("button", { name: "新建普通会话" }));
  expect(await screen.findByRole("textbox", { name: "第一条消息" })).toBeVisible();
  expect(window.location.hash).not.toContain("projectId");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
  const owner = screen.getByRole("region", { name: "另一助理" });
  expect(within(owner).getByRole("button", { name: "普通会话 31" })).toBeVisible();
  expect(within(owner).getByRole("button", { name: "项目会话" })).toBeVisible();
  expect(within(owner).queryByRole("button", { name: "群内部会话" })).not.toBeInTheDocument();
  fireEvent.click(within(owner).getByRole("button", { name: "普通会话 31" }));
  await waitFor(() => expect(window.location.hash).toContain("conversationId=free-31"));
  expect(bridge.startConversation).not.toHaveBeenCalled();
});
