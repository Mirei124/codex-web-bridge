import { afterEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RemoteResources } from "./remote-page";
import { makeBridge, emptySnapshot, makeDevicesClient } from "../../test-bridge";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("selects a remote Skill source through its dedicated chooser and keeps its draft when leaving", async () => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" };
  bridge.remoteSkills.mockResolvedValue([]);
  bridge.remoteMcp.mockResolvedValue([]);
  bridge.remoteDirectoryList.mockResolvedValue({ ...target, path: "/remote/skills", parent: "/remote", entries: [] });
  bridge.selectRemoteSkillDirectory.mockResolvedValue({
    ...target,
    path: "/remote/skills",
    selectionId: "skill-only",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const props = {
    devices,
    workspace: { target, snapshot: emptySnapshot(), profiles: [], bindings: {} },
    connected: true,
    generation: 1,
    ready: true,
    deviceLabel: "测试设备",
    onClose: vi.fn(),
    onManage: vi.fn(),
    onPicking: vi.fn(),
  };
  const view = render(<RemoteResources {...props} mode="library" />);
  await screen.findByRole("heading", { name: "测试设备的资源库", level: 2 });
  fireEvent.click(screen.getByRole("button", { name: "登记 Skill" }));
  fireEvent.change(screen.getByLabelText("名称"), { target: { value: "设备技能" } });
  fireEvent.click(screen.getByRole("button", { name: "选择 Skill 目录" }));
  await screen.findByRole("heading", { name: "选择远端Skill来源目录" });
  await waitFor(() => expect(screen.getByRole("button", { name: "选择此目录" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "选择此目录" }));
  await waitFor(() => expect(screen.getByLabelText("来源目录")).toHaveValue("/remote/skills"));
  expect(bridge.selectRemoteSkillDirectory).toHaveBeenCalledWith({ ...target, path: "/remote/skills" });
  expect(bridge.selectRemoteDirectory).not.toHaveBeenCalled();
  expect(bridge.chooseSkillDirectory).not.toHaveBeenCalled();
  view.rerender(<RemoteResources {...props} />);
  view.rerender(<RemoteResources {...props} mode="library" />);
  expect(screen.getByLabelText("名称")).toHaveValue("设备技能");
});
it.each(["claude", "json"] as const)("imports MCP from %s through the real remote resource entry", async (source) => {
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" },
    id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    resourceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const resource = {
    id: resourceId,
    revision: 1,
    kind: "mcp" as const,
    name: "Remote imported",
    transport: "stdio" as const,
    environmentKeys: [],
    headerNames: [],
  };
  bridge.remoteSkills.mockResolvedValue([]);
  bridge.remoteMcp.mockResolvedValue([]);
  bridge.remoteSnapshot.mockResolvedValue({ ...target, snapshot: emptySnapshot() });
  bridge.remoteEngineSources.mockImplementation(async ({ kind }) => ({
    ...target,
    kind,
    path: "/remote",
    parent: null,
    entries: [{ name: ".claude.json", path: "/remote/.claude.json", kind: "file" }],
  }));
  bridge.selectRemoteEngineSource.mockImplementation(async ({ kind, path }) => ({
    ...target,
    kind,
    path,
    selectionId: "mcp-file-grant",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  }));
  bridge.previewRemoteMcpImport.mockResolvedValue({
    id,
    source,
    items: [{ ordinal: 1, supported: true, resource }],
  });
  bridge.confirmRemoteMcpImport.mockImplementation(async (input) => ({
    operation: {
      ...target,
      requestId: input.requestId,
      action: "confirmMcpImport",
      target: id,
      requestHash: "a".repeat(64),
      state: "accepted",
      createdAt: "now",
      updatedAt: "now",
      mcpImport: { source, previewId: id },
    },
    state: {
      hostId: target.hostId,
      phase: "connected",
      runtime: { role: "worker", instanceId: target.instanceId, phase: "ready", healthy: true, cron: "suspended" },
    },
    result: { state: "confirmed", previewId: id, source, resources: [resource], unavailableResourceIds: [] },
  }));
  render(
    <RemoteResources
      devices={devices}
      workspace={{ target, snapshot: emptySnapshot(), profiles: [], bindings: {} }}
      connected
      generation={1}
      mode="library"
      ready
      deviceLabel="设备"
      onClose={vi.fn()}
      onManage={vi.fn()}
      onPicking={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "MCP" }));
  fireEvent.click(screen.getByText("批量导入 MCP"));
  const json = '{"Remote imported":{"command":"worker-command"}}';
  if (source === "claude") {
    fireEvent.click(screen.getByRole("radio", { name: "Claude" }));
    fireEvent.click(screen.getByRole("button", { name: "选择 MCP 来源文件" }));
    await screen.findByRole("heading", { name: "选择远端 Claude MCP JSON 文件" });
    fireEvent.click(await screen.findByRole("button", { name: ".claude.json · 文件" }));
    fireEvent.click(screen.getByRole("button", { name: "选择此文件" }));
    await waitFor(() => expect(screen.getByLabelText("已授权的 MCP 来源文件")).toHaveValue("/remote/.claude.json"));
  } else {
    fireEvent.click(screen.getByRole("radio", { name: "粘贴 JSON" }));
    fireEvent.change(screen.getByRole("textbox", { name: "MCP JSON" }), { target: { value: json } });
  }
  fireEvent.click(screen.getByRole("button", { name: "预览 MCP 导入" }));
  await screen.findByText(/Remote imported · stdio/);
  fireEvent.click(screen.getByRole("button", { name: "确认创建 MCP 副本" }));
  await screen.findByText(/原确认已完成/);
  expect(bridge.previewRemoteMcpImport).toHaveBeenCalledWith({
    ...target,
    source,
    ...(source === "json" ? { json } : { selectionId: "mcp-file-grant" }),
  });
  expect(bridge.previewNativeMcpImport).not.toHaveBeenCalled();
  expect(bridge.chooseNativeMcpFile).not.toHaveBeenCalled();
  if (source === "claude")
    expect(bridge.selectRemoteEngineSource).toHaveBeenCalledWith({
      ...target,
      kind: "claude-mcp",
      path: "/remote/.claude.json",
    });
  else expect(bridge.selectRemoteEngineSource).not.toHaveBeenCalled();
});
