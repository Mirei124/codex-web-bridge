import { afterEach, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RemoteKnowledge } from "./remote-page";
import { makeBridge, emptySnapshot, makeDevicesClient } from "../../test-bridge";
afterEach(cleanup);

it.each([true, false])("keeps the Worker delete lock after a lost reply (deleted: %s)", async (deleted) => {
  const { bridge } = makeBridge();
  const target = { hostId: "host", instanceId: "instance" };
  const devices = makeDevicesClient(bridge, target);
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const version = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const doc = {
    id: "测试笔记",
    title: "测试笔记",
    path: "/remote/knowledge/测试笔记.md",
    text: "# 测试笔记\n\n原文",
    hash: "a".repeat(64),
    historyKey: key,
    version,
  };
  const listing = {
    root: "/remote/knowledge",
    query: "",
    documents: [{ ...doc, excerpt: "原文" }],
    diagnostics: [],
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
  };
  const denied = "远端读取被拒绝，请核对实例、路径或服务版本。";
  const unknown = "原操作结果未知，请先读取回收站核对；不会自动重发。";
  bridge.remoteKnowledgeList.mockResolvedValue(listing);
  bridge.remoteKnowledgeDocument.mockResolvedValue(doc);
  bridge.remoteKnowledgeHistory.mockResolvedValue({ history: [] });
  bridge.mutateRemoteKnowledgeHistory.mockRejectedValue(Error("原操作结果未知，请只读核对；不会自动重发。"));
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
  fireEvent.click(await screen.findByText("文档信息"));
  fireEvent.click(await screen.findByRole("button", { name: "版本与管理" }));
  const remove = await screen.findByRole("button", { name: "移入回收站" });
  await waitFor(() => expect(remove).toBeEnabled());
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole("button", { name: "确认移入回收站" }));
  expect(await screen.findByText(unknown)).toBeVisible();
  if (deleted) {
    bridge.remoteKnowledgeList.mockResolvedValue({ ...listing, documents: [], total: 0, matched: 0 });
    bridge.remoteKnowledgeDocument.mockRejectedValue(Object.assign(Error(denied), { statusCode: 404 }));
  }
  const reads = bridge.remoteKnowledgeDocument.mock.calls.length;
  fireEvent.focus(window);
  await waitFor(() => expect(bridge.remoteKnowledgeDocument.mock.calls.length).toBeGreaterThan(reads));
  await waitFor(() => expect(screen.queryByText("正在读取文档…")).not.toBeInTheDocument());
  expect(screen.queryByText(denied)).not.toBeInTheDocument();
  expect(screen.getByText(unknown)).toBeVisible();
  expect(remove).toBeDisabled();
  expect(bridge.mutateRemoteKnowledgeHistory).toHaveBeenCalledOnce();
  expect(screen.getByText("原文", { selector: "p" })).toBeVisible();

  if (deleted) {
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    expect(await screen.findByText(denied)).toBeVisible();
    expect(remove).toBeDisabled();
  }
  bridge.remoteKnowledgeHistory.mockResolvedValue({
    trash: deleted
      ? [
          {
            key,
            last: {
              id: doc.id,
              version,
              hash: doc.hash,
              actor: "user",
              at: 1,
              pins: { revision: 0, global: false, agentIds: [], projectIds: [] },
            },
            deletedAt: 2,
            deletedBy: "user",
          },
        ]
      : [],
  });
  fireEvent.click(screen.getByRole("button", { name: "回收站" }));
  if (deleted) expect(await screen.findByRole("button", { name: "测试笔记.md" })).toBeVisible();
  else expect(await screen.findByText("回收站为空。")).toBeVisible();
  await waitFor(() => expect(screen.queryByText(unknown)).not.toBeInTheDocument());
  expect(bridge.remoteKnowledgeHistory).toHaveBeenLastCalledWith({ ...target, command: { action: "trash" } });
  expect(bridge.mutateRemoteKnowledgeHistory).toHaveBeenCalledOnce();
});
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
  expect(await screen.findByText("原操作结果未知，请先读取回收站核对；不会自动重发。")).toBeVisible();
  expect(screen.queryByText("无法确认回执")).not.toBeInTheDocument();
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
