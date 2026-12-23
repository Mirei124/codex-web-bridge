import { emptyKnowledgePins } from "@cwb/runtime-core";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { KnowledgePage } from "./knowledge-page";
import { KnowledgeClient } from "./knowledge/client";
import { KnowledgeHistoryPanel } from "./knowledge/history-panel";
import { Workbench } from "../Workbench";
import { emptySnapshot, makeBridge } from "../test-bridge";
afterEach(cleanup);
describe("device knowledge workbench", () => {
  it("opens without an Agent, creates a real document through the bridge and safely previews Markdown", async () => {
    const { bridge } = makeBridge();
    bridge.createKnowledgeDocument.mockImplementation(async (input) => ({
      ...input,
      title: "新知识",
      hash: "a".repeat(64),
      path: `/data/knowledge/${input.id}.md`,
    }));
    render(<Workbench bridge={bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: "知识库" }));
    await screen.findByText("还没有可读文档，可以新建一篇。");
    fireEvent.click(screen.getByRole("button", { name: "新建文档" }));
    expect(screen.getByLabelText("Markdown 内容")).toHaveAttribute("data-variant", "mono");
    fireEvent.change(screen.getByLabelText("Markdown 内容"), {
      target: { value: "# 新知识\n\n**正文** [外链](https://example.com)\n\n<script>alert(1)</script>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建文档" }));
    await waitFor(() => expect(bridge.createKnowledgeDocument).toHaveBeenCalledOnce());
    fireEvent.click(await screen.findByText("文档信息"));
    await screen.findByText(/来源：/);
    fireEvent.click(screen.getByRole("button", { name: "浏览" }));
    const preview = screen.getByRole("region", { name: "文档预览" });
    expect(preview).toHaveAttribute("data-slot", "document-markdown");
    expect(screen.getByRole("heading", { level: 2, name: "新知识" })).toBeVisible();
    expect(within(preview).queryByRole("heading", { name: "新知识" })).not.toBeInTheDocument();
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
    await within(screen.getByRole("region", { name: "知识库文档结果" })).findByText("第一处 .* 命中");
    fireEvent.change(screen.getByLabelText("关键词"), { target: { value: ".*" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    fireEvent.click(await screen.findByText(`${id}.md`));
    await waitFor(() => expect(document.activeElement).toHaveTextContent("第一处 .* 命中"));
    fireEvent.change(screen.getByLabelText("关键词"), { target: { value: "配置" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => expect(bridge.knowledgeList).toHaveBeenLastCalledWith({ query: "配置", offset: 0, limit: 20 }));
    fireEvent.click(await screen.findByText(`${id}.md`));
    await waitFor(() => expect(screen.getByRole("heading", { name: "配置" })).toHaveFocus());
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
    const latest = await screen.findByLabelText("文件中的最新内容");
    expect(latest).toHaveValue("# 磁盘改动");
    expect(latest).toHaveAttribute("data-variant", "mono");
    fireEvent.click(screen.getByRole("button", { name: "浏览" }));
    expect(screen.getByLabelText("文件中的最新内容")).toHaveAttribute("data-variant", "mono");
    fireEvent.click(screen.getByRole("button", { name: "编辑与合并" }));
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
  it("chooses an ordinary same-device draft, removes references, and opens the history at the saved path", async () => {
    const id = "手册/配置.说明";
    const path = `${id}.md`;
    const prior = {
      id: "prior",
      conversationId: "right",
      agentId: "a",
      input: "旧引用",
      knowledgeReferences: [path],
      status: "completed" as const,
      attempts: 1,
    };
    const { bridge } = makeBridge({
      ...emptySnapshot(),
      agents: [{ id: "a", engine: "codex", name: "测试 Agent" }],
      conversations: [
        { id: "left", agentId: "a", cwd: "/left", title: "左会话" },
        { id: "right", agentId: "a", cwd: "/right", title: "右会话" },
      ],
      executions: [prior],
    });
    bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
    let text = "# 原始手册";
    const document = () => ({ id, title: "操作手册", hash: "a".repeat(64), path: `/knowledge/${path}`, text });
    bridge.knowledgeList.mockResolvedValue({
      root: "/knowledge",
      query: "",
      documents: [{ ...document(), excerpt: "" }],
      diagnostics: [],
      total: 1,
      matched: 1,
      offset: 0,
      limit: 20,
      hasMore: false,
    });
    bridge.knowledgeDocument.mockImplementation(async () => document());
    render(<Workbench bridge={bridge} clientKind="dashboard" />);
    const select = async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^知识库$/ }));
      fireEvent.click(await screen.findByRole("button", { name: "引用到会话" }));
      const target = screen.getByRole("combobox", { name: "同设备目标会话" });
      expect(screen.getByRole("button", { name: "添加知识库引用" })).toBeDisabled();
      fireEvent.change(target, { target: { value: "right" } });
      fireEvent.click(screen.getByRole("button", { name: "添加知识库引用" }));
    };
    await select();
    const remove = await screen.findByRole("button", { name: `移除知识库引用 ${path}` });
    fireEvent.click(remove);
    expect(remove).not.toBeInTheDocument();
    expect(bridge.sendMessage).not.toHaveBeenCalled();
    await select();
    await screen.findByRole("button", { name: `移除知识库引用 ${path}` });
    const send = screen.getByRole("button", { name: "发送" });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() =>
      expect(bridge.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: "right",
          input: "",
          knowledgeReferences: [path],
        }),
      ),
    );
    text = "# 磁盘当前内容";
    fireEvent.click(screen.getByRole("button", { name: `打开知识库引用 · ${path}` }));
    const history = await screen.findByRole("region", { name: `知识库引用 · ${path}` });
    expect(await within(history).findByRole("heading", { name: "磁盘当前内容" })).toBeVisible();
  });
  it("pins one document to multiple scopes and requires explicit selection before any reference is sent", async () => {
    const project = (id: string, name: string) => ({ id, name, cwd: "/tmp", archived: false, revision: 1 });
    const { bridge } = makeBridge({
      ...emptySnapshot(),
      projects: [project("p", "项目甲"), project("q", "项目乙")],
      agents: [
        { id: "a", name: "Agent 甲", engine: "codex" },
        { id: "b", name: "Agent 乙", engine: "codex" },
      ],
      conversations: [{ id: "c", title: "目标会话", cwd: "/tmp", projectId: "p", agentId: "a" }],
    });
    bridge.agentEngineConfiguration.mockResolvedValue({ agentId: "a", configurationId: "profile" });
    const document = {
      id: "说明",
      path: "/knowledge/说明.md",
      title: "使用说明",
      hash: "a".repeat(64),
      text: "# 使用说明",
      pins: emptyKnowledgePins,
    };
    bridge.knowledgeDocument.mockResolvedValue(document);
    bridge.knowledgeList.mockImplementation(async (input) => ({
      root: "/knowledge",
      query: "",
      diagnostics: [],
      total: 1,
      matched: 1,
      offset: 0,
      limit: 20,
      hasMore: false,
      documents: [
        {
          ...document,
          excerpt: "",
          ...(input?.conversationId ? { sources: ["project", "agent", "global"] as const } : {}),
        },
      ],
    }));
    render(<Workbench bridge={bridge} clientKind="dashboard" />);
    fireEvent.click(await screen.findByRole("button", { name: "知识库" }));
    fireEvent.click(await screen.findByText("文档信息"));
    const pinSummary = await screen.findByText("固定到项目、Agent 或设备全局");
    expect(pinSummary.closest("details")).not.toHaveAttribute("open");
    expect(pinSummary.closest("details")?.parentElement?.closest("details")).toHaveAttribute("open");
    fireEvent.click(pinSummary);
    expect(pinSummary.closest("details")).toHaveAttribute("open");
    const controls = screen.getByRole("form", { name: "固定知识库文档" });
    for (const name of ["项目甲", "项目乙", "Agent 甲", "Agent 乙", "设备全局"])
      fireEvent.click(within(controls).getByRole("checkbox", { name }));
    fireEvent.click(within(controls).getByRole("button", { name: "保存固定范围" }));
    await screen.findByText("固定范围已保存。");
    expect(bridge.pinKnowledgeDocument).toHaveBeenCalledExactlyOnceWith({
      id: "说明",
      expectedRevision: 0,
      projectIds: ["p", "q"],
      agentIds: ["a", "b"],
      global: true,
    });
    expect(bridge.saveKnowledgeDocument).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^会话$/ }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("button", { name: "项目甲" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("button", { name: "目标会话" }));
    const cite = await screen.findByRole("button", { name: "引用已固定知识" });
    expect(cite.closest("form")).toBe(screen.getByRole("textbox", { name: "消息" }).closest("form"));
    fireEvent.click(cite);
    const choices = await screen.findByRole("region", { name: "此会话可引用的固定知识" });
    expect(choices.closest("[data-composer-floating]")).not.toBeNull();
    expect(choices.closest("form")).toBeNull();
    const option = await within(choices).findByRole("button", { name: /使用说明/ });
    expect(within(choices).getAllByText("使用说明")).toHaveLength(1);
    expect(option).toHaveTextContent("当前项目 · 当前 Agent · 设备全局");
    expect(bridge.knowledgeList).toHaveBeenLastCalledWith({ conversationId: "c", query: "", offset: 0, limit: 20 });
    const search = within(choices).getByRole("searchbox");
    fireEvent.change(search, { target: { value: "使用说明" } });
    fireEvent.keyDown(search, { key: "Enter", isComposing: true, keyCode: 229 });
    fireEvent.keyDown(search, { key: "Enter", keyCode: 229 });
    expect(bridge.knowledgeList).toHaveBeenLastCalledWith({ conversationId: "c", query: "", offset: 0, limit: 20 });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() =>
      expect(bridge.knowledgeList).toHaveBeenLastCalledWith({
        conversationId: "c",
        query: "使用说明",
        offset: 0,
        limit: 20,
      }),
    );
    expect(screen.queryByRole("button", { name: /^移除知识库引用/ })).not.toBeInTheDocument();
    expect(bridge.sendMessage).not.toHaveBeenCalled();
    fireEvent.click(await within(choices).findByRole("button", { name: /使用说明/ }));
    expect(await screen.findByRole("button", { name: "移除知识库引用 说明.md" })).toBeVisible();
    const send = screen.getByRole("button", { name: "发送" });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() =>
      expect(bridge.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ input: "", knowledgeReferences: ["说明.md"] }),
      ),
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

it("restores the selected version from the real primary knowledge entry with body-only defaults", async () => {
  const { bridge } = makeBridge();
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const base = {
    id: "note",
    title: "Current note",
    text: "# Current note",
    path: "/tmp/note.md",
    hash: "b".repeat(64),
    historyKey: key,
    version: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  };
  const version = {
    id: "old",
    version: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    hash: "c".repeat(64),
    pins: emptyKnowledgePins,
    actor: "user" as const,
    at: 1,
    text: "# Older note",
  };
  let current = base;
  bridge.knowledgeList.mockImplementation(async () => ({
    root: "/tmp",
    documents: [{ ...current, excerpt: current.text }],
    query: "",
    diagnostics: [],
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
  }));
  bridge.knowledgeDocument.mockImplementation(async () => current);
  bridge.knowledgeHistory.mockImplementation(async (input) => {
    if (input.action === "history") return { history: [version] };
    if (input.action === "version") return { version };
    if (input.action === "restore") {
      current = { ...base, title: "Older note", text: version.text, hash: version.hash };
      return { document: current };
    }
    return {};
  });
  render(<Workbench bridge={bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "知识库" }));
  fireEvent.click(await screen.findByText("文档信息"));
  bridge.knowledgeDocument.mockClear();
  fireEvent.click(await screen.findByRole("button", { name: "版本与管理" }));
  fireEvent.click(await screen.findByRole("button", { name: "查看版本" }));
  const snapshot = await screen.findByDisplayValue("# Older note");
  expect(snapshot).toBeVisible();
  expect(snapshot).toHaveAttribute("data-variant", "mono");
  expect(bridge.knowledgeHistory.mock.calls.filter(([input]) => input.action === "history")).toHaveLength(1);
  expect(bridge.knowledgeDocument).not.toHaveBeenCalled();
  expect(screen.getByRole("checkbox", { name: "同时恢复该版本的路径" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "同时恢复该版本的固定范围" })).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "恢复此版本" }));
  await waitFor(() =>
    expect(bridge.knowledgeHistory).toHaveBeenLastCalledWith({
      action: "restore",
      key,
      expectedVersion: base.version,
      version: version.version,
      pins: false,
    }),
  );
  expect(await screen.findByRole("heading", { name: "Older note" })).toBeVisible();
  expect(within(screen.getByRole("region", { name: "文档预览" })).queryByText("Older note")).not.toBeInTheDocument();
});

it("filters by device scope and keeps a single editable draft in live split and fullscreen", async () => {
  const fixture = makeBridge({
    ...emptySnapshot(),
    agents: [{ id: "a", name: "资料助手", engine: "codex" }],
    projects: [
      { id: "p", name: "文档项目", cwd: "/workspace", revision: 1, archived: false },
      { id: "q", name: "测试项目", cwd: "/other", revision: 1, archived: false },
    ],
  });
  const unfiltered = await fixture.bridge.knowledgeList();
  fixture.bridge.knowledgeList.mockImplementation(async (query) => ({
    ...unfiltered,
    hasMore: !!query?.pinAgents && query.offset === 0,
    offset: query?.offset ?? 0,
    ...(query?.pinProjects ? { pinFilters: { pinProjects: query.pinProjects, pinAgents: query.pinAgents } } : {}),
  }));
  render(<Workbench bridge={fixture.bridge} />);
  fireEvent.click(await screen.findByRole("button", { name: "知识库" }));
  fireEvent.click(await screen.findByRole("button", { name: "筛选知识库" }));
  const projectFilter = within(await screen.findByRole("group", { name: "筛选知识库" })).getByRole("button", {
    name: "项目",
  });
  fireEvent.keyDown(projectFilter, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "文档项目" }));
  const another = screen.getByRole("menuitemcheckbox", { name: "测试项目" });
  fireEvent.click(another);
  expect(screen.getByRole("menuitemcheckbox", { name: "文档项目" })).toHaveAttribute("aria-checked", "true");
  fireEvent.keyDown(another, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menuitemcheckbox", { name: "测试项目" })).not.toBeInTheDocument());
  fireEvent.keyDown(within(screen.getByRole("group", { name: "筛选知识库" })).getByRole("button", { name: "Agent" }), {
    key: "Enter",
  });
  const agent = await screen.findByRole("menuitemcheckbox", { name: "资料助手" });
  agent.focus();
  fireEvent.keyDown(agent, { key: " " });
  expect(agent).toHaveAttribute("aria-checked", "true");
  fireEvent.keyDown(agent, { key: "Escape" });
  await waitFor(() =>
    expect(fixture.bridge.knowledgeList).toHaveBeenCalledWith(
      expect.objectContaining({ pinProjects: "p,q", pinAgents: "a", offset: 0 }),
    ),
  );
  fireEvent.click(await screen.findByRole("button", { name: "下一页" }));
  await waitFor(() =>
    expect(fixture.bridge.knowledgeList).toHaveBeenCalledWith(
      expect.objectContaining({ pinProjects: "p,q", pinAgents: "a", offset: 20 }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "筛选知识库" }));
  fireEvent.click(screen.getByRole("button", { name: "新建文档" }));
  fireEvent.click(screen.getByRole("button", { name: "分屏" }));
  const markdown = screen.getByLabelText("Markdown 内容");
  expect(markdown).toHaveAttribute("data-variant", "mono");
  expect(
    screen.getByRole("region", { name: "文档预览" }).querySelector('[data-slot="document-markdown"]'),
  ).toBeVisible();
  fireEvent.change(markdown, { target: { value: "# 同一草稿" } });
  expect(within(screen.getByRole("region", { name: "文档预览" })).getByText("同一草稿")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "全屏编辑" }));
  expect(screen.queryByRole("complementary", { name: "知识库文档列表" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "新建文档" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "分屏" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(markdown, { key: "Escape" });
  expect(screen.getByRole("button", { name: "全屏编辑" })).toBeVisible();
  expect(screen.getByLabelText("Markdown 内容")).toHaveValue("# 同一草稿");
  expect(fixture.bridge.createKnowledgeDocument).not.toHaveBeenCalled();
});

it("exposes a compact document row with the full search path, preview target and selected state", async () => {
  const { bridge } = makeBridge();
  const id = "folder/long-document",
    text = "# Heading\n\nA match";
  const doc = { id, title: "Heading", text, hash: "a".repeat(64), path: "/knowledge/" + id + ".md" };
  bridge.knowledgeList.mockResolvedValue({
    root: "/knowledge",
    query: "",
    documents: [{ ...doc, excerpt: "A match" }],
    diagnostics: [],
    folders: ["folder"],
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
  });
  bridge.knowledgeDocument.mockResolvedValue(doc);
  const client = new KnowledgeClient(bridge);
  render(<KnowledgePage client={client} ready onServiceCheck={() => {}} />);
  fireEvent.change(screen.getByLabelText("关键词"), { target: { value: "match" } });
  fireEvent.click(screen.getByRole("button", { name: "搜索" }));
  const list = screen.getByRole("region", { name: "知识库文档结果" });
  const row = await within(list).findByRole("button", { name: /Heading/ });
  expect(row).toHaveAttribute("data-size", "compact");
  expect(within(row).getByText(id + ".md")).toHaveAttribute("title", id + ".md");
  fireEvent.click(row);
  expect(row).toHaveAttribute("aria-current", "page");
  await waitFor(() => expect(screen.getByText("A match", { selector: "[data-markdown-target]" })).toHaveFocus());
});

it("selects a specific old version and requires explicit confirmation before clearing it", async () => {
  const { bridge } = makeBridge();
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const selected = {
    id: "old/path",
    version: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    hash: "a".repeat(64),
    pins: emptyKnowledgePins,
    actor: "user" as const,
    at: 1,
  };
  const other = { ...selected, version: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", at: 2 };
  bridge.knowledgeHistory.mockImplementation(async (input) =>
    input.action === "history" ? { history: [selected, other] } : {},
  );
  const client = new KnowledgeClient(bridge);
  render(
    <KnowledgeHistoryPanel
      client={client}
      ready
      close={() => {}}
      current={{ key, id: "old/path", version: other.version }}
    />,
  );
  const open = await screen.findByRole("button", { name: "选择要清理的版本" });
  fireEvent.click(open);
  const options = screen.getAllByRole("checkbox", { name: /选择清理/ });
  expect(options).toHaveLength(2);
  fireEvent.click(options[0]!);
  expect(options[0]).toBeChecked();
  expect(options[1]).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "清理选定快照" }));
  expect(bridge.knowledgeHistory.mock.calls.filter(([input]) => input.action === "clear")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(options[0]).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "清理选定快照" }));
  fireEvent.click(screen.getByRole("button", { name: "确认清理快照" }));
  await waitFor(() =>
    expect(bridge.knowledgeHistory).toHaveBeenLastCalledWith({ action: "clear", key, versions: [selected.version] }),
  );
  expect(bridge.knowledgeHistory.mock.calls.filter(([input]) => input.action === "clear")).toHaveLength(1);
});
