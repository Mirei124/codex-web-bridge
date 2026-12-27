import { afterEach, it, expect } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { ResourceClient } from "./client";
import { ResourcesPage } from "../resources-page";
import { makeBridge } from "../../test-bridge";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  resourceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const resource = {
  id: resourceId,
  revision: 1,
  kind: "mcp" as const,
  name: "Imported fixture",
  transport: "stdio" as const,
  environmentKeys: ["KEY"],
  headerNames: [],
};
afterEach(cleanup);
it("selects, previews and confirms through the actual shared resource page without auto-enabling resources", async () => {
  const { bridge } = makeBridge(),
    client = new ResourceClient(bridge);
  bridge.chooseNativeMcpFile.mockResolvedValue("/server/.claude.json");
  bridge.previewNativeMcpImport.mockResolvedValue({
    id,
    source: "claude",
    items: [
      { ordinal: 1, supported: true, resource },
      { ordinal: 2, supported: false, reason: "unsupported" },
    ],
  });
  bridge.confirmNativeMcpImport.mockImplementation(async () => {
    bridge.mcpResources.mockResolvedValue([resource]);
    return { state: "confirmed", previewId: id, source: "claude", resources: [resource], unavailableResourceIds: [] };
  });
  render(<ResourcesPage client={client} ready />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(screen.getByText("批量导入 MCP"));
  fireEvent.click(screen.getByRole("radio", { name: "Claude" }));
  fireEvent.click(screen.getByRole("button", { name: "选择 MCP 来源文件" }));
  await waitFor(() => expect(screen.getByLabelText("已授权的 MCP 来源文件")).toHaveValue("/server/.claude.json"));
  fireEvent.click(screen.getByRole("button", { name: "预览 MCP 导入" }));
  await screen.findByText(/Imported fixture · stdio · 将创建新副本/);
  expect(bridge.confirmNativeMcpImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认创建 MCP 副本" }));
  await screen.findByText(/原确认已完成，登记 1 个 MCP 副本/);
  expect(bridge.confirmNativeMcpImport).toHaveBeenCalledExactlyOnceWith(id);
  expect(bridge.previewNativeMcpImport).toHaveBeenCalledWith({ source: "claude", path: "/server/.claude.json" });
  expect(bridge.selectAgentResources).not.toHaveBeenCalled();
});
it("keeps unknown confirmation across page unmount, never unlocks on not_found, and restores a submitted index read-only", async () => {
  const { bridge } = makeBridge(),
    client = new ResourceClient(bridge);
  bridge.chooseNativeMcpFile.mockResolvedValue("/server/config.toml");
  bridge.previewNativeMcpImport.mockResolvedValue({
    id,
    source: "codex",
    items: [{ ordinal: 1, supported: true, resource }],
  });
  bridge.confirmNativeMcpImport.mockRejectedValue(Error("lost"));
  let view = render(<ResourcesPage client={client} ready />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(screen.getByText("批量导入 MCP"));
  fireEvent.click(screen.getByRole("button", { name: "选择 MCP 来源文件" }));
  await waitFor(() => expect(client.imports.getState().path).not.toBe(""));
  fireEvent.click(screen.getByRole("button", { name: "预览 MCP 导入" }));
  await screen.findByRole("button", { name: "确认创建 MCP 副本" });
  fireEvent.click(screen.getByRole("button", { name: "确认创建 MCP 副本" }));
  await screen.findByText("原确认待核对");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Skills" }), { button: 0 });
  expect(screen.getByText("MCP 导入有待核对或未完成事项，请切换 MCP 查看。")).toBeVisible();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(screen.getByText("批量导入 MCP"));
  expect(screen.getByRole("button", { name: "预览 MCP 导入" })).toBeDisabled();
  view.unmount();
  view = render(<ResourcesPage client={client} ready />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(screen.getByText("批量导入 MCP"));
  expect(screen.getByRole("button", { name: "选择 MCP 来源文件" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "只读核对原确认" }));
  await screen.findByText(/未查到成功回执不代表原请求未执行/);
  expect(screen.getByRole("button", { name: "预览 MCP 导入" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "结束此编辑（不撤销原确认）" }));
  expect(bridge.confirmNativeMcpImport).toHaveBeenCalledTimes(1);
  view.unmount();
  bridge.nativeMcpImportRecords.mockResolvedValue([
    { id, source: "codex", state: "pending", createdAt: new Date().toISOString() },
  ]);
  const recovered = new ResourceClient(bridge);
  render(<ResourcesPage client={recovered} ready />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(screen.getByText("批量导入 MCP"));
  await waitFor(() => expect(recovered.imports.getState().records).toHaveLength(1));
  fireEvent.click(screen.getByText("原 MCP 导入确认记录（1）"));
  fireEvent.click(screen.getByRole("button", { name: "只读核对 Codex aaaaaaaa" }));
  await screen.findByText("原确认待核对");
  expect(bridge.confirmNativeMcpImport).toHaveBeenCalledTimes(1);
});

it("previews pasted JSON, displays skipped names and clears pasted secrets after preview", async () => {
  const { bridge } = makeBridge();
  const client = new ResourceClient(bridge);
  const json = '{"mcpServers":{"one":{"command":"runner","env":{"KEY":"fixture-private"}}}}';
  bridge.previewNativeMcpImport.mockResolvedValue({
    id,
    source: "json",
    items: [
      { ordinal: 1, supported: false, reason: "name-conflict" },
      { ordinal: 2, supported: true, resource },
    ],
  });
  bridge.confirmNativeMcpImport.mockResolvedValue({
    state: "confirmed",
    previewId: id,
    source: "json",
    resources: [resource],
    unavailableResourceIds: [],
    skippedNameConflicts: 1,
  });
  render(<ResourcesPage client={client} ready />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(screen.getByText("批量导入 MCP"));
  fireEvent.click(screen.getByRole("radio", { name: "粘贴 JSON" }));
  const input = screen.getByRole("textbox", { name: "MCP JSON" });
  fireEvent.change(input, { target: { value: json } });
  fireEvent.click(screen.getByRole("button", { name: "返回资源列表" }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Skills" }), { button: 0 });
  fireEvent.mouseDown(screen.getByRole("tab", { name: "MCP" }), { button: 0 });
  fireEvent.click(screen.getByText("批量导入 MCP"));
  expect(screen.getByRole("textbox", { name: "MCP JSON" })).toHaveValue(json);
  expect(bridge.previewNativeMcpImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "预览 MCP 导入" }));
  await screen.findByText(/已有同名 MCP/);
  expect(input).toHaveValue("");
  expect(bridge.previewNativeMcpImport).toHaveBeenCalledWith({ source: "json", json });
  expect(bridge.confirmNativeMcpImport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认创建 MCP 副本" }));
  expect(await screen.findByText(/跳过 1 个同名项目/)).toBeVisible();
});
