import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Actions, DockLocation, Model, TabNode } from "flexlayout-react";
import { afterEach, expect, it } from "vitest";
import { createPilotDock, openPilotTab, type PilotTab } from "./dock";
import { Pilot } from "./pilot";

afterEach(cleanup);

it("keeps a destination after closing the last tab and can split in either axis", () => {
  const first: PilotTab = { kind: "chat", entity: "first", title: "会话一" };
  const second: PilotTab = { kind: "chat", entity: "second", title: "会话二" };
  const model = createPilotDock(first);
  model.doAction(Actions.deleteTab("chat:first"));
  openPilotTab(model, first);
  openPilotTab(model, second);
  const firstPane = model.getNodeById("chat:first")?.getParent();
  expect(firstPane).toBeDefined();
  model.doAction(Actions.moveNode("chat:second", firstPane!.getId(), DockLocation.RIGHT, -1, true));
  expect(model.getNodeById("chat:second")?.getParent()).not.toBe(firstPane);
  openPilotTab(model, first, Model.MAIN_LAYOUT_ID, true);
  const duplicate = model.getActiveTabset()?.getSelectedNode();
  expect(duplicate).toBeInstanceOf(TabNode);
  model.doAction(Actions.moveNode(duplicate!.getId(), firstPane!.getId(), DockLocation.BOTTOM, -1, true));
  expect(duplicate!.getParent()).not.toBe(firstPane);
});

it("routes each split composer to its own conversation and preserves both through management", () => {
  render(<Pilot />);
  const first = "那条被重定向的链接";
  const second = "核对发布清单";
  const pane = (name: string) => within(screen.getByRole("region", { name }));
  fireEvent.change(pane(first).getByRole("textbox", { name: "会话草稿" }), { target: { value: "甲的草稿" } });
  fireEvent(screen.getByRole("button", { name: second }), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
  fireEvent.contextMenu(within(screen.getByRole("tab", { name: second })).getByText(second));
  fireEvent.click(screen.getByRole("menuitem", { name: "向右分栏" }));
  const draft = pane(second).getByRole("textbox", { name: "会话草稿" });
  fireEvent.change(draft, { target: { value: "乙的消息" } });
  fireEvent.keyDown(draft, { key: "Enter" });
  expect(pane(second).getByText("乙的消息", { selector: "p" })).toBeVisible();
  expect(pane(first).queryByText("乙的消息")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "设备管理" }));
  expect(screen.queryByRole("region", { name: first })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "会话" }));
  expect(pane(first).getByRole("textbox", { name: "会话草稿" })).toHaveValue("甲的草稿");
  expect(pane(second).getByText("乙的消息", { selector: "p" })).toBeVisible();
});

it("opens specific group and document records via middle click and context menu", () => {
  render(<Pilot />);
  fireEvent.click(screen.getByRole("button", { name: "群聊" }));
  fireEvent(screen.getByText("发版复查 · 1 未读"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
  expect(screen.getByRole("tab", { name: /发版复查/ })).toBeVisible();
  expect(screen.getByRole("heading", { name: "发版复查" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "知识库" }));
  fireEvent.contextMenu(screen.getByRole("button", { name: "导航文案约定" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "在新标签打开" }));
  expect(screen.getByRole("tab", { name: "导航文案约定" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "导航文案约定" })).toBeVisible();
});

it("offers a new conversation in the empty dock", () => {
  render(<Pilot />);
  const tab = screen.getByRole("tab", { name: "那条被重定向的链接" });
  fireEvent(tab, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
  expect(screen.getByText("当前窗口没有打开的标签")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "新建会话" }));
  expect(screen.getByRole("tab", { name: "新会话" })).toBeVisible();
});
