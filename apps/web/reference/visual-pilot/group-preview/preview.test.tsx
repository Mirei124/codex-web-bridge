import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { extractComposedText } from "./composer";
import { GroupPreview } from "./page";

afterEach(cleanup);

it("routes only structured mentions, deduplicates recipients, and keeps paths out of the public text", () => {
  const mention = (id: string, label: string) => ({ type: "mention", attrs: { id, label } });
  expect(
    extractComposedText({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "原样 @发布助手 " },
            mention("docs", "文档助手"),
            { type: "hardBreak" },
            mention("path:private/checklist.md", "checklist.md"),
            mention("docs", "文档助手"),
          ],
        },
      ],
    }),
  ).toEqual({
    text: "原样 @发布助手 @文档助手\n@文档助手",
    recipients: ["docs"],
    paths: ["private/checklist.md"],
  });
});

it("creates a local group from the no-groups view", () => {
  render(<GroupPreview empty />);
  fireEvent.click(screen.getByRole("button", { name: "创建一个群聊" }));
  const dialog = screen.getByRole("dialog", { name: "新建群聊" });
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "新群组" } });
  fireEvent.submit(within(dialog).getByRole("textbox").closest("form")!);
  expect(within(screen.getByRole("region", { name: "群消息" })).getByText("新群组")).toBeVisible();
  expect(screen.queryByRole("complementary", { name: "群成员" })).toBeNull();
});

it("does not move the old reply draft into the newly selected group when archiving", async () => {
  render(<GroupPreview />);
  const messages = screen.getByRole("region", { name: "群消息" });
  const latest = within(messages).getAllByRole("article").at(-1)!;
  fireEvent.contextMenu(latest);
  fireEvent.click(screen.getByRole("menuitem", { name: "回复" }));
  const draft = await screen.findByRole("textbox", { name: "群聊消息" });
  expect(draft.textContent).toContain("@文档助手");

  const group = within(screen.getByRole("navigation", { name: "群聊列表" })).getByRole("button", {
    name: "文档站协作",
  });
  fireEvent.contextMenu(group);
  fireEvent.click(screen.getByRole("menuitem", { name: "归档群聊" }));
  const nextDraft = await screen.findByRole("textbox", { name: "群聊消息" });
  expect(nextDraft.textContent).toBe("");
  expect(screen.queryByRole("button", { name: "定位引用：文档助手" })).toBeNull();
});

it("copies all folded Markdown as readable text with its paragraphs, table cells, and code lines", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

  try {
    render(<GroupPreview />);
    const group = within(screen.getByRole("navigation", { name: "群聊列表" }));
    fireEvent.click(group.getByRole("button", { name: "发布手册校核" }));
    const archive = within(screen.getByRole("region", { name: "群消息" }));
    const long = archive.getByRole("button", { name: "展开全文" }).closest("article")!;
    fireEvent.contextMenu(long);
    fireEvent.click(screen.getByRole("menuitem", { name: "复制文字" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const plain = writeText.mock.calls[0][0] as string;
    expect(plain).toContain("区域\t结果\n导航与登录\t通过");
    expect(plain).toContain("docs/guide/release-checklist.md\ndocs/guide/rollback.md\n\n下一轮建议");
    expect(plain).toContain("留一份简短证据。\n- 收尾时重新核对");
    expect(plain).not.toContain("**12 条链接**");
    expect(within(long).getByRole("button", { name: "展开全文" })).toHaveAttribute("aria-expanded", "false");
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("replaces an open message detail and returns focus to the latest message on Escape", async () => {
  render(<GroupPreview />);
  const archive = within(screen.getByRole("region", { name: "群消息" }));
  const [first, second] = archive.getAllByRole("article");
  function viewMessage(article: HTMLElement) {
    fireEvent.contextMenu(article);
    fireEvent.click(screen.getByRole("menuitem", { name: "消息详情" }));
    return screen.getByRole("complementary", { name: "消息详情" });
  }

  expect(viewMessage(first)).toHaveTextContent("先把迁移清单理一下");
  const pane = viewMessage(second);
  expect(pane).not.toHaveTextContent("先把迁移清单理一下");
  fireEvent.keyDown(pane, { key: "Escape" });
  expect(screen.queryByRole("complementary", { name: "消息详情" })).not.toBeInTheDocument();
  await waitFor(() => expect(second).toHaveFocus());
});

it("keeps the action overlay out of the message layout for every entry", () => {
  render(<GroupPreview />);
  const entries = within(screen.getByRole("region", { name: "群消息" })).getAllByRole("article");
  for (const entry of entries) {
    expect(entry.className).not.toMatch(/pb-\d/);
    const actions = within(entry).getByRole("group", { name: "消息操作" });
    expect(actions).toHaveClass("absolute", "top-full");
  }
});

it("places the message actions after the bubble and the activity surface before the input group", () => {
  render(<GroupPreview />);
  const archive = within(screen.getByRole("region", { name: "群消息" }));
  const message = archive.getAllByRole("article").at(-1)!;
  const actions = within(message).getByRole("group", { name: "消息操作" });
  const bubble = message.querySelector("[data-slot=bubble]")!;
  expect(bubble.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(actions).getByRole("button", { name: "复制文字" })).not.toHaveAttribute("title");

  const activity = screen.getByLabelText("运行动态");
  const composer = screen.getByRole("textbox", { name: "群聊消息" }).closest("[data-slot=input-group]")!;
  expect(composer).not.toContainElement(activity);
  expect(activity.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "客户端发布复查" }));
  const delivery = within(screen.getByRole("region", { name: "群消息" })).getByRole("button", {
    name: "等待审批 · 离线",
  });
  const deliveryActions = within(delivery.closest("article")!).getByRole("group", { name: "消息操作" });
  expect(delivery.compareDocumentPosition(deliveryActions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "发布手册校核" }));
  expect(screen.queryByLabelText("运行动态")).not.toBeInTheDocument();
});

it("opens the group detail with accessible Members, Collaboration and Settings tabs", () => {
  render(<GroupPreview />);
  fireEvent.click(screen.getByRole("button", { name: "群成员" }));
  const details = screen.getByRole("complementary", { name: "群详情" });
  expect(within(details).getByRole("tab", { name: "成员" })).toHaveAttribute("aria-selected", "true");
  fireEvent.mouseDown(within(details).getByRole("tab", { name: "协作" }), { button: 0 });
  expect(within(details).getByRole("tabpanel", { name: "协作" })).toHaveTextContent("执行中");
  fireEvent.mouseDown(within(details).getByRole("tab", { name: "设置" }), { button: 0 });
  expect(within(details).getByRole("tabpanel", { name: "设置" })).toHaveTextContent("回复模式");
});

it("returns focus to the persistent group heading menu after leaving Collaboration", async () => {
  render(<GroupPreview />);
  const trigger = screen.getByRole("button", { name: "当前群聊更多操作" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: "查看协作" }));
  const pane = screen.getByRole("complementary", { name: "群详情" });
  expect(within(pane).getByRole("tab", { name: "协作" })).toHaveAttribute("aria-selected", "true");
  const pause = within(pane).getByRole("button", { name: "暂停后续协作" });
  fireEvent.click(pause);
  fireEvent.keyDown(pause, { key: "Escape" });
  expect(pane).not.toBeInTheDocument();
  await waitFor(() => expect(trigger).toHaveFocus());
});
