import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Demo } from "./Demo";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});
describe("project workspace layout", () => {
  it("keeps file and Git navigation in the inspector while the conversation stays in the center", () => {
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<Demo />);
    fireEvent.click(screen.getByRole("button", { name: "首页布局与组件整理" }));
    fireEvent.click(screen.getByRole("button", { name: "显示或隐藏详情栏" }));
    if (!screen.queryByRole("complementary", { name: "工作区详情" }))
      fireEvent.click(screen.getByRole("button", { name: "显示或隐藏详情栏" }));
    const main = screen.getByRole("main");
    const inspector = screen.getByRole("complementary", { name: "工作区详情" });
    expect(within(main).queryByRole("button", { name: "文件" })).not.toBeInTheDocument();
    expect(within(main).queryByRole("button", { name: "Git 历史" })).not.toBeInTheDocument();
    fireEvent.click(within(inspector).getByRole("button", { name: "文件" }));
    expect(within(inspector).getByRole("button", { name: "README.md" })).toBeInTheDocument();
    expect(within(main).getByRole("textbox", { name: "消息内容" })).toBeInTheDocument();
    fireEvent.click(within(inspector).getByRole("button", { name: "Git 历史" }));
    fireEvent.click(within(inspector).getByRole("button", { name: /调整首页案例展示顺序/ }));
    expect(
      within(inspector).getByText("首页改动.diff", { selector: ".file-preview-title > span" }),
    ).toBeInTheDocument();
  });
});
