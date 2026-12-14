import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Pilot } from "./pilot";

afterEach(cleanup);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const input = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("remaining pilot pages", () => {
  it("returns from engine setup with the name, first message, and chosen directory", () => {
    render(<Pilot />);
    press("首次使用");
    input("首条消息", "第一条原型消息");
    press("创建 Agent 并绑定");
    fireEvent.change(screen.getByRole("textbox", { name: "名称" }), { target: { value: "验证助手" } });
    press("暂无可用配置 · 前往配置");
    press("导入示例配置");
    input("配置名称", "验证配置");
    input("API Key", "temporary-demo");
    press("确认导入");
    expect(screen.queryByDisplayValue("temporary-demo")).toBeNull();
    expect(screen.getByText("API Key · 已设置（示例）")).toBeVisible();
    press("返回创建 Agent");
    expect(screen.getByRole("textbox", { name: "名称" })).toHaveValue("验证助手");
    fireEvent.click(screen.getByText("更多设置"));
    fireEvent.change(screen.getByRole("combobox", { name: "默认工作目录" }), { target: { value: "~/work/release" } });
    const profile = screen.getByRole("option", { name: "验证配置" }) as HTMLOptionElement;
    fireEvent.change(screen.getByRole("combobox", { name: "引擎配置" }), {
      target: { value: profile.value },
    });
    press("创建 Agent");
    expect(screen.getByText("验证助手 · 本机 · ~/work/release")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "首条消息" })).toHaveValue("第一条原型消息");
  });

  it("links Agent-scoped resource filters and round-trips MCP JSON safely", () => {
    render(<Pilot />);
    press("Agent 设置");
    press("Skills 与 MCP");
    press("MCP");
    press("前往资源库");
    press("批量导入");
    press("预览导入");
    expect(screen.getByText(/文档索引 · 同名跳过/)).toBeVisible();
    press("确认导入");
    press("返回 Agent 工具设置");
    expect(screen.getByRole("switch", { name: "构建索引" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: "构建索引" }));
    press("前往资源库");
    press("构建索引 从示例 JSON 登记 · 1 个 Agent");
    expect(screen.getByText("代码搭档", { selector: "dd" })).toBeVisible();
    press("编辑");
    press("编辑 JSON");
    input("MCP JSON", "{invalid");
    press("手动填写");
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "MCP JSON" })).toHaveValue("{invalid");
  });

  it("shares all selected paths with every explicit group recipient", () => {
    render(<Pilot />);
    press("群聊");
    press("提及成员");
    press("文档助手");
    press("提及成员");
    press("发布助手");
    for (const path of ["src/routes.ts", "docs/publish.md"]) {
      press("添加路径");
      press(path);
    }
    input("群聊草稿", "请一起核对");
    press("发送");
    fireEvent.click(screen.getByText("模拟投递 · 文档助手、发布助手"));
    expect(screen.getByText("文档助手：src/routes.ts、docs/publish.md")).toBeVisible();
    expect(screen.getByText("发布助手：src/routes.ts、docs/publish.md")).toBeVisible();
  });

  it("keeps panels beside their lists and preserves filters when closing", () => {
    render(<Pilot />);
    press("计划任务");
    input("计划状态", "已暂停");
    press("每周归档构建摘要");
    expect(screen.getByRole("table")).toBeVisible();
    const detail = screen.getByRole("complementary", { name: "每周归档构建摘要" });
    fireEvent.click(within(detail).getByRole("button", { name: "编辑计划" }));
    expect(screen.getByRole("table")).toBeVisible();
    press("关闭详情");
    expect(screen.getByLabelText("计划状态")).toHaveValue("已暂停");
    press("设备管理");
    press("构建设备");
    expect(screen.getByRole("table")).toBeVisible();
    expect(screen.getByRole("complementary", { name: "构建设备" })).toBeVisible();
  });

  it("keeps separate browser histories and blocks offline Dashboard Enter", () => {
    render(<Pilot />);
    press("浏览器");
    press("接管网页");
    input("模拟网页地址", "https://docs.example.invalid/releases");
    press("前往");
    press("后退");
    expect(screen.getByLabelText("模拟网页地址")).toHaveValue("https://docs.example.invalid/help");
    press("前进");
    expect(screen.getByLabelText("模拟网页地址")).toHaveValue("https://docs.example.invalid/releases");
    press("全局设置");
    press("Dashboard 预览");
    input("临时口令", "cwb-demo");
    press("登录");
    press("模拟断线");
    input("会话草稿", "离线不能发送");
    const draft = screen.getByRole("textbox", { name: "会话草稿" });
    fireEvent.keyDown(draft, { key: "Enter" });
    expect(draft).toHaveValue("离线不能发送");
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
    press("浏览器");
    expect(screen.getByRole("heading", { name: "只读浏览器状态" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "接管网页" })).toBeNull();
    press("全局设置");
    expect(screen.queryByRole("button", { name: "本机服务" })).toBeNull();
    press("退出登录");
    expect(screen.getByLabelText("临时口令")).toBeVisible();
  });

  it("applies global defaults to new chats only and previews zoom and font size", () => {
    render(<Pilot />);
    press("全局设置");
    fireEvent.change(screen.getByRole("combobox", { name: "默认 Agent" }), { target: { value: "文档助手" } });
    fireEvent.change(screen.getByRole("combobox", { name: "默认工作目录" }), { target: { value: "~/work/release" } });
    press("外观");
    input("聊天字号", "17");
    input("界面缩放", "125");
    expect(document.documentElement.style.getPropertyValue("--pilot-chat-size")).toBe("17px");
    expect(document.documentElement.style.getPropertyValue("--pilot-scale")).toBe("1.25");
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "工作台功能" })).getByRole("button", { name: "会话" }),
    );
    expect(screen.getByText("~/work/docs-site", { selector: "[title]" })).toBeVisible();
    press("新会话");
    expect(screen.getByText("~/work/release", { selector: "[title]" })).toBeVisible();
    expect(screen.getByText("文档助手", { selector: ".pilot-subheading span" })).toBeVisible();
  });

  it("discards offline group edits after leaving and preserves in-place reconnect", () => {
    render(<Pilot />);
    press("全局设置");
    press("Dashboard 预览");
    input("临时口令", "cwb-demo");
    press("登录");
    press("群聊");
    press("模拟断线");
    input("群聊草稿", "旧群临时稿");
    fireEvent.click(screen.getByRole("button", { name: /发版复查/ }));
    fireEvent.click(screen.getByRole("button", { name: /文档站协作/ }));
    expect(screen.getByRole("textbox", { name: "群聊草稿" })).toHaveValue("");
    input("群聊草稿", "原地重连稿");
    press("重新连接");
    expect(screen.getByRole("textbox", { name: "群聊草稿" })).toHaveValue("原地重连稿");
  });
});
