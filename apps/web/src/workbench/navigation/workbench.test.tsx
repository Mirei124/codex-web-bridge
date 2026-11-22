import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  await screen.findByRole("button", { name: "新建会话" });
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
