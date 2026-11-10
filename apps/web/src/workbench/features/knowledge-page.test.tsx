import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { KnowledgePage } from "./knowledge-page";
import { KnowledgeClient } from "./knowledge/client";
import { Workbench } from "../Workbench";
import { makeBridge } from "../test-bridge";
afterEach(cleanup);
describe("device knowledge workbench", () => {
  it("opens without an Agent, creates a real document through the bridge and safely previews Markdown", async () => {
    const { bridge } = makeBridge();
    render(<Workbench bridge={bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: "知识库" }));
    await screen.findByText("还没有可读文档，可以新建一篇。");
    fireEvent.click(screen.getByRole("button", { name: "新建文档" }));
    fireEvent.change(screen.getByLabelText("Markdown 内容"), {
      target: { value: "# 新知识\n\n**正文** [外链](https://example.com)\n\n<script>alert(1)</script>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建文档" }));
    await waitFor(() => expect(bridge.createKnowledgeDocument).toHaveBeenCalledOnce());
    await screen.findByText(/来源：/);
    fireEvent.click(screen.getByRole("button", { name: "浏览" }));
    const preview = screen.getByRole("region", { name: "文档预览" });
    expect(within(preview).getByRole("heading", { level: 2, name: "新知识" })).toBeVisible();
    expect(preview.querySelector("script")).toBeNull();
    expect(preview.querySelector("a")).toBeNull();
    expect(screen.getByText("当前执行设备的全局知识库")).toBeVisible();
  });
  it("sends literal search and shows isolated file diagnostics", async () => {
    const { bridge } = makeBridge();
    bridge.knowledgeList.mockResolvedValue({
      root: "/data/knowledge",
      query: "",
      documents: [],
      diagnostics: [{ name: "bad.md", error: "无法读取" }],
      total: 0,
      matched: 0,
      offset: 0,
      limit: 20,
      hasMore: false,
    });
    render(<KnowledgePage client={new KnowledgeClient(bridge)} ready onServiceCheck={() => {}} />);
    await screen.findByText("1 项文件诊断");
    fireEvent.click(screen.getByText("1 项文件诊断"));
    expect(screen.getByText("bad.md")).toBeVisible();
    fireEvent.change(screen.getByLabelText("关键词"), { target: { value: "中文 .*" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() =>
      expect(bridge.knowledgeList).toHaveBeenLastCalledWith({ query: "中文 .*", offset: 0, limit: 20 }),
    );
  });
});
