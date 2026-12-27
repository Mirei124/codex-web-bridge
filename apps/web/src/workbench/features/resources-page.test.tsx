import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within, act } from "@testing-library/react";
import { afterEach } from "vitest";
import { ResourceClient } from "./resources/client";
import { ResourcesPage } from "./resources-page";
import { AgentResources, AgentResourcesReload } from "./agent-resources";
import { PageSidebarContext } from "../components/ui/page-sidebar";
import { deferred, makeBridge } from "../test-bridge";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
afterEach(cleanup);
describe("real resource management forms", () => {
  it("switches associated resource panels by mouse and manual keyboard activation with separate searches", async () => {
    const { bridge } = makeBridge();
    const client = new ResourceClient(bridge);
    const page = (collapsed: boolean) => (
      <PageSidebarContext.Provider value={{ resources: collapsed }}>
        <ResourcesPage client={client} ready />
      </PageSidebarContext.Provider>
    );
    const { rerender } = render(page(false));
    const tabs = within(screen.getByRole("tablist", { name: "资源类型" }));
    const skills = tabs.getByRole("tab", { name: "Skills", selected: true });
    const mcp = tabs.getByRole("tab", { name: "MCP", selected: false });
    const skillPanel = screen.getByRole("tabpanel", { name: "Skills" });
    expect(skills).toHaveAttribute("aria-controls", skillPanel.id);
    expect(document.getElementById(mcp.getAttribute("aria-controls")!)).toHaveAttribute("hidden");
    fireEvent.change(within(skillPanel).getByRole("searchbox"), { target: { value: "first" } });
    fireEvent.mouseDown(mcp, { button: 0 });
    act(() => mcp.focus());
    expect(mcp).toHaveFocus();
    const mcpPanel = screen.getByRole("tabpanel", { name: "MCP" });
    expect(mcp).toHaveAttribute("aria-controls", mcpPanel.id);
    expect(mcpPanel).toHaveAttribute("tabindex", "-1");
    expect(within(mcpPanel).getByRole("button", { name: "登记 MCP" })).toBeVisible();
    expect(within(mcpPanel).getByRole("searchbox")).toHaveValue("");
    fireEvent.change(within(mcpPanel).getByRole("searchbox"), { target: { value: "second" } });
    fireEvent.click(screen.getByRole("button", { name: "批量导入 MCP" }));
    fireEvent.click(screen.getByRole("button", { name: "返回资源列表" }));
    expect(within(mcpPanel).getByRole("searchbox")).toHaveFocus();
    expect(within(mcpPanel).getByRole("searchbox")).toHaveValue("second");
    fireEvent.click(screen.getByRole("button", { name: "批量导入 MCP" }));
    act(() => mcp.focus());
    fireEvent.keyDown(mcp, { key: " " });
    expect(screen.queryByRole("button", { name: "返回资源列表" })).not.toBeInTheDocument();
    fireEvent.mouseDown(mcp, { button: 0 });
    act(() => mcp.focus());
    fireEvent.keyDown(mcp, { key: "ArrowLeft" });
    await waitFor(() => expect(skills).toHaveFocus());
    expect(mcp).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(skills, { key: "Enter" });
    expect(skills).toHaveFocus();
    expect(skills).toHaveAttribute("aria-selected", "true");
    const restored = screen.getByRole("tabpanel", { name: "Skills" });
    expect(within(restored).getByRole("button", { name: "登记 Skill" })).toBeVisible();
    expect(within(restored).getByRole("searchbox")).toHaveValue("first");
    rerender(page(true));
    expect(screen.queryByRole("tablist", { name: "资源类型" })).not.toBeInTheDocument();
    rerender(page(false));
    expect(screen.getByRole("tab", { name: "Skills", selected: true })).toBeVisible();
    expect(within(screen.getByRole("tabpanel", { name: "Skills" })).getByRole("searchbox")).toHaveValue("first");
  });

  it("opens execution-device discovery outcomes without changing an unsaved resource draft", async () => {
    const { bridge } = makeBridge();
    bridge.nativeResourceDiscovery.mockResolvedValue({
      initialized: true,
      sources: [
        { source: "codex", state: "available" },
        { source: "claude", state: "missing" },
      ],
      items: [{ source: "codex", ordinal: 1, id, outcome: "unsupported" }],
    });
    const client = new ResourceClient(bridge);
    render(<ResourcesPage client={client} ready />);
    const discovery = await screen.findByRole("button", { name: "原生资源发现与首次登记" });
    expect(screen.queryByText(/来源不存在/)).not.toBeInTheDocument();
    fireEvent.click(discovery);
    expect(await screen.findByText(/来源不存在/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "返回资源列表" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "登记 MCP" }));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "Keep draft" } });
    fireEvent.click(screen.getByRole("button", { name: "重新读取资源库" }));
    await waitFor(() => expect(client.getState().loading).toBe(false));
    expect(screen.getByLabelText("名称")).toHaveValue("Keep draft");
    fireEvent.click(discovery);
    expect(screen.getByText(/包含尚不支持的设置/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "返回资源详情" }));
    expect(screen.getByLabelText("名称")).toHaveValue("Keep draft");
    expect(screen.getByRole("button", { name: "Keep draft" })).toHaveFocus();
  });
  it("discards only the selected unregistered draft without a server deletion and cannot bypass an unknown result", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge);
    render(<ResourcesPage client={client} ready />);
    fireEvent.click(screen.getByRole("button", { name: "登记 Skill" }));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "保留的 Skill" } });
    const kept = client.getState().selected!;
    fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "登记 MCP" }));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "丢弃的 MCP" } });
    fireEvent.click(screen.getByRole("button", { name: "丢弃草稿" }));
    expect(client.getState().drafts.size).toBe(1);
    expect(client.getState().drafts.get(kept)?.name).toBe("保留的 Skill");
    expect(bridge.deleteMcpResource).not.toHaveBeenCalled();
    expect(bridge.deleteSkillResource).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Skills" }), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "保留的 Skill" }));
    bridge.chooseSkillDirectory.mockResolvedValue("/selected/skill");
    fireEvent.click(screen.getByRole("button", { name: "选择 Skill 目录" }));
    await waitFor(() => expect(screen.getByLabelText("来源目录")).toHaveValue("/selected/skill"));
    bridge.createSkillResource.mockRejectedValue(new Error("lost reply"));
    fireEvent.submit(screen.getByRole("form", { name: "登记 Skill" }));
    await screen.findByText("操作结果未确认");
    expect(screen.queryByRole("button", { name: "丢弃草稿" })).not.toBeInTheDocument();
    client.discard(kept);
    expect(client.getState().drafts.get(kept)?.unknown).toBe("save");
    expect(screen.getByRole("button", { name: "结束本次未确认编辑" })).toBeDisabled();
  });

  it("switches empty MCP transport without accumulating blank drafts and preserves edited drafts", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge);
    render(<ResourcesPage client={client} ready />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "登记 MCP" }));
    fireEvent.click(screen.getByRole("radio", { name: "HTTP 服务" }));
    expect(client.getState().drafts.size).toBe(1);
    expect(screen.getByRole("button", { name: "未命名 MCP · HTTP" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "未命名 MCP · stdio" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "HTTP 草稿" } });
    fireEvent.click(screen.getByRole("radio", { name: "执行设备进程（stdio）" }));
    expect(client.getState().drafts.size).toBe(2);
    expect(screen.getByRole("button", { name: "HTTP 草稿" })).toBeVisible();
    expect(screen.getByRole("button", { name: "未命名 MCP · stdio" })).toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "HTTP 服务" }));
    expect(client.getState().drafts.size).toBe(1);
    expect(screen.getByLabelText("名称")).toHaveValue("HTTP 草稿");
  });

  it("registers an original Skill reference without an Agent and keeps a draft across navigation", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge);
    bridge.chooseSkillDirectory.mockResolvedValue("/selected/skill");
    bridge.createSkillResource.mockImplementation(async (input) => ({ ...input, revision: 1, kind: "skill" }));
    bridge.skillSource.mockRejectedValue(Object.assign(new Error("Skill source is missing"), { statusCode: 422 }));
    const view = render(<ResourcesPage client={client} ready />);
    fireEvent.click(screen.getByRole("button", { name: "登记 Skill" }));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "我的 Skill" } });
    fireEvent.click(screen.getByRole("button", { name: "选择 Skill 目录" }));
    await waitFor(() => expect(screen.getByLabelText("来源目录")).toHaveValue("/selected/skill"));
    view.unmount();
    render(<ResourcesPage client={client} ready />);
    expect(screen.getByLabelText("名称")).toHaveValue("我的 Skill");
    fireEvent.submit(screen.getByRole("form", { name: /登记 Skill/ }));
    await waitFor(() =>
      expect(bridge.createSkillResource).toHaveBeenCalledWith({
        id: expect.any(String),
        name: "我的 Skill",
        sourceRoot: "/selected/skill",
      }),
    );
    await waitFor(() => expect(screen.getByText("Skill source is missing")).toBeVisible());
    expect(screen.queryByText("读取来源后显示正文。")).not.toBeInTheDocument();
  });
  it("preserves explicit Agent selection on CAS conflict until the user compares", async () => {
    const { bridge } = makeBridge(),
      client = new ResourceClient(bridge);
    bridge.skillResources.mockResolvedValue([
      { id, name: "选中 Skill", kind: "skill", revision: 1, sourceRoot: "/skill" },
    ]);
    bridge.agentResources.mockResolvedValue({ agentId: "agent", revision: 0, resourceIds: [] });
    bridge.selectAgentResources.mockRejectedValue(Object.assign(new Error("清单已改变"), { statusCode: 409 }));
    render(<AgentResources client={client} agentId="agent" ready />);
    const checkbox = await screen.findByRole("switch", { name: /选中 Skill/ });
    await waitFor(() => expect(checkbox).toBeEnabled());
    fireEvent.click(checkbox);
    bridge.agentResources.mockResolvedValue({ agentId: "agent", revision: 1, resourceIds: [] });
    fireEvent.click(screen.getByRole("button", { name: "保存启用清单" }));
    await screen.findByText("清单已改变");
    expect(checkbox).toBeChecked();
    expect(screen.getByRole("button", { name: "保存启用清单" })).toBeDisabled();
    fireEvent.click(await screen.findByRole("button", { name: "已比较，保留选择" }));
    expect(checkbox).toBeChecked();
    expect(screen.getByRole("button", { name: "保存启用清单" })).toBeEnabled();
    expect(bridge.selectAgentResources).toHaveBeenCalledTimes(1);
  });
});

it("shows original Skill metadata and Agent removal impact before submitting", async () => {
  const { bridge } = makeBridge();
  const client = new ResourceClient(bridge);
  const sourceRoot = "/device/skill";
  bridge.skillResources.mockResolvedValue([{ id: "skill", name: "登记标签", kind: "skill", revision: 1, sourceRoot }]);
  bridge.skillSource.mockResolvedValue({
    sourceRoot,
    canonicalRoot: sourceRoot,
    hash: "hash",
    nativeName: "original-skill",
    description: "原始简介",
    markdown: "正文",
    files: [],
    directories: [],
    bytes: 0,
  });
  bridge.agentResources.mockResolvedValue({ agentId: "a", revision: 1, resourceIds: ["skill"] });
  render(<ResourcesPage client={client} ready agents={[{ id: "a", name: "受影响助理", engine: "codex" }]} />);
  fireEvent.click(await screen.findByRole("button", { name: /登记标签/ }));
  expect(await screen.findByText("原始简介")).toBeVisible();
  expect((await screen.findByText("正文")).closest('[data-slot="document-markdown"]')).toBeVisible();
  expect(screen.queryByLabelText("名称")).not.toBeInTheDocument();
  expect(await screen.findByText("已启用 · 受影响助理")).toBeVisible();
  expect(screen.getByRole("button", { name: "复制设备路径" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "删除登记" }));
  expect(await screen.findByText("受影响助理")).toBeVisible();
  expect(bridge.deleteSkillResource).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认删除登记" }));
  await waitFor(() => expect(bridge.deleteSkillResource).toHaveBeenCalledWith({ id: "skill", agentIds: ["a"] }));
});

it("runs MCP connection tests only on click and differentiates an incomplete tool list from an empty one", async () => {
  const { bridge } = makeBridge();
  const client = new ResourceClient(bridge);
  const id = "fixture-mcp";
  bridge.mcpResources.mockResolvedValue([
    {
      id,
      revision: 2,
      name: "MCP fixture",
      description: "Fixture introduction",
      kind: "mcp",
      transport: "http",
      endpointOrigin: "https://example.test",
      environmentKeys: [],
      headerNames: ["Authorization"],
    },
  ]);
  bridge.mcpDetails.mockResolvedValue({
    id,
    revision: 2,
    transport: "http",
    lastTest: { revision: 1, testedAt: "2026-12-08T00:00:00.000Z", state: "passed", tools: [], incomplete: false },
  });
  bridge.testMcp.mockResolvedValue({
    revision: 2,
    testedAt: "2026-12-08T00:01:00.000Z",
    state: "passed",
    tools: [],
    incomplete: true,
  });
  render(<ResourcesPage client={client} ready />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  expect(await screen.findByText("Fixture introduction")).toBeVisible();
  const filter = screen.getByRole("searchbox", { name: "筛选登记资源" });
  fireEvent.change(filter, { target: { value: "does not match" } });
  expect(screen.queryByRole("button", { name: /MCP fixture/ })).not.toBeInTheDocument();
  fireEvent.change(filter, { target: { value: "introduction" } });
  fireEvent.click(await screen.findByRole("button", { name: /MCP fixture/ }));
  expect(screen.queryByLabelText("名称")).not.toBeInTheDocument();
  expect(screen.getByText("路径已遮蔽")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "编辑登记" }));
  expect(screen.getByLabelText("名称")).toHaveValue("MCP fixture");
  fireEvent.click(screen.getByRole("button", { name: "查看详情" }));
  expect(screen.queryByLabelText("名称")).not.toBeInTheDocument();
  expect(await screen.findByText("连接成功，服务未提供工具。")).toBeVisible();
  expect(screen.getByText(/适用于先前登记版本/)).toBeVisible();
  expect(bridge.testMcp).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "测试连接并列出工具" }));
  expect(await screen.findByText("未取得可显示的工具名称。")).toBeVisible();
  expect(screen.queryByText("连接成功，服务未提供工具。")).not.toBeInTheDocument();
  expect(bridge.testMcp).toHaveBeenCalledExactlyOnceWith({ id, expectedRevision: 2 });
});

it("distinguishes a pending and failed catalog read from a successful empty catalog", async () => {
  const { bridge } = makeBridge();
  let reject!: (error: Error) => void;
  bridge.skillResources.mockReturnValueOnce(
    new Promise((_resolve, deny) => {
      reject = deny;
    }),
  );
  const client = new ResourceClient(bridge);
  render(<ResourcesPage client={client} ready />);
  expect(await screen.findByText("正在读取…")).toBeVisible();
  expect(screen.queryByText("尚无登记")).not.toBeInTheDocument();
  reject(Error("catalog offline"));
  expect(await screen.findByText(/catalog offline|无法读取资源库/)).toBeVisible();
  expect(screen.queryByText("尚无登记")).not.toBeInTheDocument();
  expect(screen.getByText("读取失败，请重新读取。")).toBeVisible();
  bridge.skillResources.mockResolvedValue([]);
  fireEvent.click(screen.getByRole("button", { name: "重新读取资源库" }));
  expect(await screen.findByText("尚无登记")).toBeVisible();
});

it("keeps resource actions in the catalog and presents auxiliary content independently of the selected draft", async () => {
  const { bridge } = makeBridge();
  bridge.nativeResourceDiscovery.mockResolvedValue({ initialized: true, sources: [], items: [] });
  const client = new ResourceClient(bridge);
  render(<ResourcesPage client={client} ready />);
  const catalog = screen.getByLabelText("登记资源");
  const discovery = await screen.findByRole("button", { name: "原生资源发现与首次登记" });
  expect(catalog).toContainElement(discovery);
  expect(screen.getByRole("region", { name: "登记资源结果" })).toContainElement(await screen.findByText("尚无登记"));
  fireEvent.click(screen.getByRole("button", { name: "登记 Skill" }));
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "保留登记草稿" } });
  fireEvent.click(discovery);
  expect(screen.queryByRole("form", { name: "登记 Skill" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "原生资源发现结果" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "保留登记草稿" }));
  expect(screen.getByLabelText("名称")).toHaveValue("保留登记草稿");
  expect(bridge.createSkillResource).not.toHaveBeenCalled();
});

it("preserves explicit argument and write-only value replacement through shared checkboxes", async () => {
  const { bridge } = makeBridge();
  const summary = {
    id,
    revision: 1,
    name: "stdio fixture",
    kind: "mcp" as const,
    transport: "stdio" as const,
    environmentKeys: ["SECRET"],
    headerNames: [],
  };
  bridge.mcpResources.mockResolvedValue([summary]);
  bridge.updateMcpResource.mockResolvedValue({ ...summary, revision: 2 });
  const client = new ResourceClient(bridge);
  render(<ResourcesPage client={client} ready />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(await screen.findByRole("button", { name: /stdio fixture/ }));
  fireEvent.click(screen.getByRole("button", { name: "编辑登记" }));
  const value = screen.getByLabelText("环境变量值 1");
  expect(value).toBeDisabled();
  expect(value).toHaveValue("");
  fireEvent.click(screen.getByText("替换值"));
  expect(value).toBeEnabled();
  expect(value).toHaveAttribute("type", "password");
  fireEvent.change(value, { target: { value: "fixture-only" } });
  fireEvent.click(screen.getByText("替换全部已保存参数"));
  fireEvent.click(screen.getByRole("button", { name: "添加参数" }));
  fireEvent.change(screen.getByLabelText("参数 1"), { target: { value: "one" } });
  fireEvent.click(screen.getByRole("button", { name: "保存登记" }));
  await waitFor(() =>
    expect(bridge.updateMcpResource).toHaveBeenCalledExactlyOnceWith({
      id,
      expectedRevision: 1,
      name: "stdio fixture",
      args: ["one"],
      env: { SECRET: "fixture-only" },
    }),
  );
});

it("distinguishes unread or failed catalogs from empty catalogs and recovers a selection read without losing the draft", async () => {
  const { bridge } = makeBridge();
  const client = new ResourceClient(bridge);
  const pending = deferred<Awaited<ReturnType<typeof bridge.skillResources>>>();
  const skill = { id, name: "可暂存 Skill", kind: "skill" as const, revision: 1, sourceRoot: "/skill" };
  bridge.skillResources.mockReturnValueOnce(pending.promise);
  bridge.mcpResources.mockRejectedValueOnce(Error("MCP read unavailable"));
  bridge.agentResources.mockResolvedValue({ agentId: "agent", revision: 1, resourceIds: ["unknown-id"] });
  render(
    <>
      <AgentResourcesReload client={client} agentId="agent" ready />
      <AgentResources client={client} agentId="agent" ready />
    </>,
  );
  const skills = within(screen.getByRole("region", { name: "Skills" }));
  const mcp = within(screen.getByRole("region", { name: "MCP" }));
  expect(skills.getByText("正在读取…")).toBeVisible();
  expect(screen.queryByText("资源库尚无登记。")).not.toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: /unknown-id/ })).not.toBeInTheDocument();
  await act(async () => pending.resolve([skill]));
  expect(await mcp.findByText("读取失败，请重新读取。")).toBeVisible();
  expect(screen.queryByRole("switch", { name: /unknown-id/ })).not.toBeInTheDocument();

  const item = skills.getByRole("switch", { name: /可暂存 Skill/ });
  fireEvent.click(item);
  expect(item).toBeChecked();
  bridge.skillResources.mockResolvedValue([skill]);
  bridge.agentResources.mockRejectedValueOnce(Error("Selection read unavailable"));
  const read = screen.getByRole("button", { name: "重新读取清单" });
  fireEvent.click(read);
  expect(await screen.findByText("无法读取 Agent 资源清单，请检查服务后重新读取。")).toBeVisible();
  expect(await mcp.findByText("资源库尚无登记。")).toBeVisible();
  expect(await screen.findByRole("switch", { name: /unknown-id/ })).toBeChecked();
  await waitFor(() => expect(read).toBeEnabled());
  fireEvent.click(read);
  await waitFor(() => expect(screen.queryByText(/无法读取 Agent 资源清单/)).not.toBeInTheDocument());
  expect(item).toBeChecked();
  expect(screen.getByText("有未保存的工具选择。")).toBeVisible();
  expect(bridge.selectAgentResources).not.toHaveBeenCalled();
});
