import { afterEach, describe, expect, it } from "vitest";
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
  it("opens a nested folder, locates the first literal search hit, restores the directory and compares edits", async () => {
    const { bridge } = makeBridge();
    const folder = "项目 文档/版本.二";
    const id = `${folder}/配置 说明`;
    const selected = {
      id,
      title: "配置",
      hash: "a".repeat(64),
      path: `/data/knowledge/${id}.md`,
      text: "# 配置\n\n第一处 .* 命中\n\n第二处 .* 命中",
    };
    let current = selected;
    bridge.knowledgeList.mockImplementation(async ({ query, folder: requested } = {}) => ({
      root: "/data/knowledge",
      query: query ?? "",
      folders: ["项目 文档", folder, "空目录"],
      documents: query || requested === folder ? [{ ...current, excerpt: "第一处 .* 命中" }] : [],
      diagnostics: [],
      total: 1,
      matched: query || requested === folder ? 1 : 0,
      limit: 20,
      offset: 0,
      hasMore: false,
    }));
    bridge.knowledgeDocument.mockImplementation(async () => current);
    bridge.saveKnowledgeDocument.mockImplementation(async ({ expectedHash, text }) => {
      if (expectedHash !== current.hash) throw Object.assign(Error("文件已变化"), { statusCode: 409 });
      return (current = { ...current, hash: "c".repeat(64), text });
    });
    render(<Workbench bridge={bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: "知识库" }));
    fireEvent.click(await screen.findByRole("button", { name: "版本.二" }));
    await screen.findByText("第一处 .* 命中", { selector: ".knowledge-document-link span" });
    fireEvent.change(screen.getByLabelText("关键词"), { target: { value: ".*" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    fireEvent.click(await screen.findByText(`${id}.md`));
    await waitFor(() => expect(document.activeElement).toHaveTextContent("第一处 .* 命中"));
    fireEvent.click(screen.getByRole("button", { name: "清除搜索" }));
    expect(await screen.findByRole("button", { name: "版本.二" })).toHaveAttribute("aria-current", "location");
    await waitFor(() =>
      expect(bridge.knowledgeList).toHaveBeenLastCalledWith({ folder, query: "", offset: 0, limit: 20 }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^编辑$/ }));
    fireEvent.change(screen.getByLabelText("Markdown 内容"), { target: { value: "# 本地草稿" } });
    fireEvent.click(screen.getByRole("button", { name: "预览草稿" }));
    expect(within(screen.getByRole("region", { name: "文档预览" })).getByText("本地草稿")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^编辑$/ }));
    current = { ...selected, hash: "b".repeat(64), text: "# 磁盘改动" };
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    expect(await screen.findByLabelText("文件中的最新内容")).toHaveValue("# 磁盘改动");
    expect(screen.getByLabelText("Markdown 内容")).toHaveValue("# 本地草稿");
    fireEvent.change(screen.getByLabelText("Markdown 内容"), { target: { value: "# 磁盘改动\n本地草稿" } });
    fireEvent.click(screen.getByRole("button", { name: "已比较，保留草稿" }));
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() =>
      expect(bridge.saveKnowledgeDocument).toHaveBeenLastCalledWith({
        id,
        expectedHash: "b".repeat(64),
        text: "# 磁盘改动\n本地草稿",
      }),
    );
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
