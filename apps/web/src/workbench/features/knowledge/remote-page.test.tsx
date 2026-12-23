import { afterEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RemoteKnowledge } from "./remote-page";
import { makeBridge, emptySnapshot, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);
it("opens an Agent-free device knowledge library, preserves drafts and blocks a missing unknown create", async () => {
  const { bridge } = makeBridge(),
    devices = makeDevicesClient(bridge, { hostId: "host", instanceId: "instance" }),
    target = { hostId: "host", instanceId: "instance" };
  bridge.remoteKnowledgeList.mockResolvedValue({
    root: "/remote/knowledge",
    query: "",
    documents: [],
    diagnostics: [],
    total: 0,
    matched: 0,
    offset: 0,
    limit: 20,
    hasMore: false,
  });
  const props = {
    devices,
    workspace: { target, snapshot: emptySnapshot(), profiles: [], bindings: {} },
    connected: true,
    generation: 1,
    ready: true,
    deviceLabel: "测试设备",
    onClose: vi.fn(),
  };
  const view = render(<RemoteKnowledge {...props} active />);
  await screen.findByRole("heading", { name: "测试设备的知识库", level: 2 });
  fireEvent.click(screen.getByRole("button", { name: "新建文档" }));
  fireEvent.change(screen.getByLabelText("Markdown 内容"), { target: { value: "# 远端草稿\n\n正文" } });
  view.rerender(<RemoteKnowledge {...props} active={false} />);
  view.rerender(<RemoteKnowledge {...props} active />);
  expect(screen.getByLabelText("Markdown 内容")).toHaveValue("# 远端草稿\n\n正文");
  bridge.createRemoteKnowledge.mockRejectedValue(Error("lost acknowledgement"));
  bridge.remoteKnowledgeDocument.mockRejectedValue(Object.assign(Error("missing"), { statusCode: 404 }));
  fireEvent.click(screen.getByRole("button", { name: "创建文档" }));
  await screen.findByText("原提交结果未确认。当前草稿已保留，核对前不会重复提交。");
  await waitFor(() => expect(screen.getByRole("button", { name: "创建文档" })).toBeDisabled());
  fireEvent.click(screen.getByRole("button", { name: "只读核对原文档" }));
  await waitFor(() => expect(bridge.remoteKnowledgeDocument.mock.calls.length).toBeGreaterThanOrEqual(2));
  expect(bridge.createRemoteKnowledge).toHaveBeenCalledOnce();
  expect(bridge.createKnowledgeDocument).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "放弃此编辑（不撤销原提交）" }));
  expect(screen.queryByLabelText("Markdown 内容")).not.toBeInTheDocument();
  expect(bridge.createRemoteKnowledge).toHaveBeenCalledOnce();
});

it("restores a selected Worker trash entry using an alternate path after an occupied-path response", async () => {
  const { bridge } = makeBridge();
  const target = { hostId: "host", instanceId: "instance" };
  const devices = makeDevicesClient(bridge, target);
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const version = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const last = {
    id: "旧笔记",
    version,
    hash: "a".repeat(64),
    pins: { revision: 0, agentIds: [], projectIds: [], global: false },
    actor: "user" as const,
    at: 1,
  };
  bridge.remoteKnowledgeList.mockResolvedValue({
    root: "/remote/knowledge",
    query: "",
    documents: [],
    diagnostics: [],
    total: 0,
    matched: 0,
    offset: 0,
    limit: 20,
    hasMore: false,
  });
  bridge.remoteKnowledgeHistory.mockResolvedValue({ trash: [{ key, last, deletedAt: 2, deletedBy: "user" }] });
  bridge.mutateRemoteKnowledgeHistory.mockRejectedValueOnce(
    Object.assign(Error("目标路径已占用，请另选路径。"), { statusCode: 409 }),
  );
  bridge.mutateRemoteKnowledgeHistory.mockRejectedValueOnce(Error("无法确认回执"));
  render(
    <RemoteKnowledge
      devices={devices}
      workspace={{ target, snapshot: emptySnapshot(), profiles: [], bindings: {} }}
      connected
      generation={1}
      active
      ready
      deviceLabel="测试设备"
      onClose={() => {}}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "回收站" }));
  fireEvent.click(await screen.findByRole("button", { name: "旧笔记.md" }));
  expect(bridge.remoteKnowledgeHistory).toHaveBeenCalledExactlyOnceWith({ ...target, command: { action: "trash" } });
  fireEvent.click(screen.getByRole("button", { name: "恢复文档" }));
  expect(await screen.findByText("目标路径已占用，请另选路径。")).toBeVisible();
  fireEvent.change(screen.getByLabelText("恢复位置"), { target: { value: "另选/笔记.md" } });
  fireEvent.click(screen.getByRole("button", { name: "恢复文档" }));
  expect(await screen.findByText("无法确认回执")).toBeVisible();
  expect(bridge.mutateRemoteKnowledgeHistory).toHaveBeenLastCalledWith({
    ...target,
    requestId: expect.any(String),
    command: {
      action: "restore",
      key,
      version,
      expectedVersion: version,
      destination: "另选/笔记",
    },
  });
  expect(screen.getByText("原操作结果未知，请先读取回收站核对；不会自动重发。")).toBeVisible();
  const restore = screen.getByRole("button", { name: "恢复文档" });
  expect(restore).toBeDisabled();
  fireEvent.click(restore);
  expect(bridge.mutateRemoteKnowledgeHistory).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "重新读取回收站" }));
  await waitFor(() => expect(restore).toBeEnabled());
  expect(bridge.knowledgeHistory).not.toHaveBeenCalled();
});
