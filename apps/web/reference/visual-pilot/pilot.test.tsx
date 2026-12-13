import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pilot } from "./pilot";

describe("visual pilot", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps drafts per conversation and supports IME and explicit send", () => {
    render(<Pilot />);
    const draft = screen.getByRole("textbox", { name: "会话草稿" });
    fireEvent.change(draft, { target: { value: "保留的草稿" } });
    fireEvent.keyDown(draft, { key: "Enter", isComposing: true });
    fireEvent.keyDown(draft, { key: "Enter", shiftKey: true });
    expect(draft).toHaveValue("保留的草稿");

    fireEvent.click(screen.getByRole("button", { name: "核对发布清单" }));
    expect(screen.getByRole("textbox", { name: "会话草稿" })).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "那条被重定向的链接" }));
    const returned = screen.getByRole("textbox", { name: "会话草稿" });
    expect(returned).toHaveValue("保留的草稿");
    fireEvent.keyDown(returned, { key: "Enter" });

    expect(returned).toHaveValue("");
    expect(
      within(screen.getByRole("region", { name: "会话内容" })).getByText(
        "已收到这条示例消息。你可以在轨迹里查看本轮输入和回复。",
      ),
    ).toBeVisible();
  });

  it("locates the selected message in trace and restores its conversation draft", () => {
    render(<Pilot />);
    fireEvent.change(screen.getByRole("textbox", { name: "会话草稿" }), { target: { value: "别丢草稿" } });
    const message = within(screen.getByRole("region", { name: "会话内容" })).getByText(
      "看看旧链接没有语言参数时会怎样。",
    );
    fireEvent.contextMenu(message, { clientX: 300, clientY: 200 });
    fireEvent.click(screen.getByRole("menuitem", { name: "定位到轨迹" }));

    const details = screen.getByRole("complementary", { name: "事件详情" });
    expect(within(details).getByText("看看旧链接没有语言参数时会怎样。")).toBeVisible();
    fireEvent.click(within(details).getByRole("button", { name: "关闭详情" }));
    expect(screen.queryByRole("complementary", { name: "事件详情" })).toBeNull();
    fireEvent.click(within(screen.getByRole("navigation", { name: "会话视图" })).getByRole("button", { name: "会话" }));
    expect(screen.getByRole("textbox", { name: "会话草稿" })).toHaveValue("别丢草稿");
  });

  it("saves Agent basic settings inline and keeps the memory draft between sections", () => {
    render(<Pilot />);
    fireEvent.click(screen.getByRole("button", { name: "Agent 设置" }));
    fireEvent.change(screen.getByRole("textbox", { name: "名称" }), { target: { value: "路由助手" } });
    fireEvent.click(screen.getByRole("button", { name: "保存更改" }));
    expect(screen.getByRole("heading", { name: "路由助手" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "提示词与记忆" }));
    fireEvent.change(screen.getByRole("textbox", { name: "长期记忆" }), { target: { value: "工作记录" } });
    fireEvent.click(screen.getByRole("button", { name: "Skills 与 MCP" }));
    fireEvent.click(screen.getByRole("button", { name: "提示词与记忆" }));
    expect(screen.getByRole("textbox", { name: "长期记忆" })).toHaveValue("工作记录");
  });

  it("keeps queued messages separate from approval and trace events", () => {
    render(<Pilot />);
    fireEvent.click(screen.getByRole("button", { name: "演示执行" }));
    expect(screen.getByRole("button", { name: /查看待处理/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "仅本次允许" }));
    fireEvent.click(screen.getByRole("button", { name: "包含默认语言" }));
    fireEvent.change(screen.getByRole("textbox", { name: "会话草稿" }), { target: { value: "稍后发送" } });
    fireEvent.click(screen.getByRole("button", { name: "排队发送" }));
    expect(screen.getByText("排队 1 条")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "模拟失败" }));
    expect(screen.getByRole("alert")).toHaveTextContent("未生成回答");

    fireEvent.click(within(screen.getByRole("navigation", { name: "会话视图" })).getByRole("button", { name: "轨迹" }));
    expect(
      within(screen.getByRole("region", { name: "会话轨迹" })).getAllByText(/示例测试失败/).length,
    ).toBeGreaterThan(0);
    expect(within(screen.getByRole("region", { name: "会话轨迹" })).queryByText("稍后发送")).toBeNull();
  });
});
