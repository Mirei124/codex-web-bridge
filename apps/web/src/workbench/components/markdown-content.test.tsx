import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, it, expect } from "vitest";
import { MarkdownContent } from "./markdown-content";
afterEach(cleanup);
it("retains semantic scrollable Markdown tables and safe formatted links", () => {
  const { container } = render(
    <MarkdownContent text={"| 状态 | 说明 |\n| --- | --- |\n| **完成** | `code` 和 [链接](https://example.com) |"} />,
  );
  expect(screen.getByRole("table")).toBeInTheDocument();
  expect(screen.getByRole("columnheader", { name: "状态" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "链接" })).toHaveAttribute("href", "https://example.com");
  expect(container.querySelector(".markdown-table-wrap")).toHaveAttribute("tabindex", "0");
});
it("renders HTML as text and never creates executable Markdown links", () => {
  const { container } = render(
    <MarkdownContent
      text={"<script>alert(1)</script>\n\n[unsafe](javascript:alert(1))\n\n![image](https://host/image.png)"}
    />,
  );
  expect(container.querySelector("script,iframe,img")).toBeNull();
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(screen.getByText(/<script>/)).toBeVisible();
});
