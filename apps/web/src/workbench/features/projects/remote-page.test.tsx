import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Conversation, Project, ProjectMutation, RemoteMutationResult } from "@cwb/runtime-core";
import { RemoteProjects } from "./remote-page";
import { makeBridge, emptySnapshot, deferred, makeDevicesClient } from "../../test-bridge";
const target = { hostId: "host", instanceId: "instance" },
  actors = [
    { id: "a", engine: "codex", name: "Alpha" },
    { id: "b", engine: "claude", name: "Beta" },
  ];
const originalDialog = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
beforeEach(() =>
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  }),
);
afterEach(() => {
  cleanup();
  if (originalDialog) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalDialog);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});
function envelope<T>(
  requestId: string,
  result?: T,
  state: "accepted" | "unknown" = "accepted",
): RemoteMutationResult<T> {
  return {
    result,
    operation: {
      ...target,
      requestId,
      action: "createProject",
      target: "project",
      requestHash: "hash",
      state,
      createdAt: "now",
      updatedAt: "now",
    },
    state: {
      hostId: "host",
      phase: "connected",
      runtime: { role: "worker" as const, instanceId: "instance", phase: "ready", healthy: true, cron: "suspended" },
    },
  };
}
function fixture() {
  const f = makeBridge(),
    devices = makeDevicesClient(f.bridge, { hostId: "host", instanceId: "instance" }),
    projects = new Map<string, Project>(),
    conversations: Conversation[] = [],
    receipts = new Map<string, ProjectMutation>();
  const snapshot = () => ({ ...emptySnapshot(), projects: [...projects.values()], agents: actors, conversations });
  f.bridge.remoteProjects.mockImplementation(async () => [...projects.values()]);
  f.bridge.remoteProject.mockImplementation(async ({ projectId }) => projects.get(projectId)!);
  f.bridge.remoteProjectOperation.mockImplementation(async ({ requestId }) => receipts.get(requestId)!);
  f.bridge.remoteSnapshot.mockImplementation(async () => ({ ...target, snapshot: snapshot() }));
  f.bridge.remoteDirectoryList.mockResolvedValue({ ...target, path: "/remote/work", parent: "/remote", entries: [] });
  f.bridge.selectRemoteDirectory.mockResolvedValue({
    ...target,
    selectionId: "grant",
    path: "/remote/work",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const created = (input: Parameters<typeof f.bridge.createRemoteProject>[0]) => {
    const project: Project = {
      id: input.project.id,
      name: input.project.name,
      cwd: "/remote/work",
      archived: false,
      revision: 1,
    };
    projects.set(project.id, project);
    const receipt: ProjectMutation = {
      requestId: input.requestId,
      projectId: project.id,
      kind: "create",
      state: "applied",
      requestHash: "hash",
      project,
    };
    receipts.set(input.requestId, receipt);
    return receipt;
  };
  f.bridge.createRemoteProject.mockImplementation(async (input) => envelope(input.requestId, created(input)));
  f.bridge.createRemoteConversation.mockImplementation(async (input) => {
    const conversation = {
      id: input.conversation.id,
      agentId: input.conversation.agentId,
      title: input.conversation.title,
      projectId: input.conversation.projectId,
      cwd: "/remote/work",
    };
    conversations.push(conversation);
    return envelope(input.requestId, conversation);
  });
  const props = {
    devices,
    workspace: { target, snapshot: snapshot(), profiles: [], bindings: {} },
    connected: true,
    generation: 1,
    active: true,
    writable: true,
    busy: false,
    deviceLabel: "SSH测试设备",
    onConversation: vi.fn(),
    onClose: vi.fn(),
    onPicking: vi.fn(),
  };
  return { ...f, props, created };
}
async function fillProject() {
  fireEvent.click(screen.getByRole("button", { name: "新建远端项目" }));
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "远端开发" } });
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  await screen.findByRole("dialog", { name: "选择远端工作目录" });
  await waitFor(() => expect(screen.getByRole("button", { name: "选择此目录" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "选择此目录" }));
  await waitFor(() => expect(screen.getByLabelText("默认工作目录")).toHaveValue("/remote/work"));
}
it("chooses an SSH directory, creates a project centrally and selects the fixed Agent for its conversation", async () => {
  const f = fixture();
  render(<RemoteProjects {...f.props} />);
  await fillProject();
  fireEvent.click(screen.getByRole("button", { name: "创建项目" }));
  await screen.findByRole("heading", { name: "远端开发" });
  expect(f.bridge.chooseDirectory).not.toHaveBeenCalled();
  expect(f.bridge.createProject).not.toHaveBeenCalled();
  expect(f.bridge.createRemoteProject.mock.calls[0][0]).toMatchObject({ ...target, project: { selectionId: "grant" } });
  fireEvent.click(screen.getByRole("button", { name: "项目中新建会话" }));
  fireEvent.change(screen.getByLabelText("Agent"), { target: { value: "b" } });
  fireEvent.change(screen.getByLabelText("会话名称"), { target: { value: "Review" } });
  fireEvent.click(screen.getByRole("button", { name: "创建项目会话" }));
  await waitFor(() =>
    expect(f.props.onConversation).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "b", title: "Review", cwd: "/remote/work" }),
    ),
  );
  expect(f.bridge.createRemoteConversation.mock.calls[0][0].conversation).not.toHaveProperty("selectionId");
  expect(f.bridge.createConversation).not.toHaveBeenCalled();
});
it("keeps an unknown draft across hiding and reconnect, then only queries the original request", async () => {
  const f = fixture();
  f.bridge.createRemoteProject.mockImplementation(async (input) => {
    f.created(input);
    return envelope<ProjectMutation>(input.requestId, undefined, "unknown");
  });
  const view = render(<RemoteProjects {...f.props} />);
  await fillProject();
  fireEvent.click(screen.getByRole("button", { name: "创建项目" }));
  await screen.findByText(/项目操作结果未知/);
  const input = f.bridge.createRemoteProject.mock.calls[0][0];
  view.rerender(<RemoteProjects {...f.props} active={false} connected={false} generation={2} />);
  view.rerender(<RemoteProjects {...f.props} generation={2} />);
  expect(await screen.findByLabelText("项目名称")).toHaveValue("远端开发");
  expect(screen.getByLabelText("项目名称")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "查询原项目操作" }));
  await screen.findByRole("heading", { name: "远端开发" });
  expect(f.bridge.createRemoteProject).toHaveBeenCalledOnce();
  expect(f.bridge.remoteProjectOperation).toHaveBeenCalledWith({ ...target, requestId: input.requestId });
});
it("creates a remote project from only its selected directory and grants, without a local picker or model naming", async () => {
  const f = fixture();
  render(<RemoteProjects {...f.props} />);
  fireEvent.click(screen.getByRole("button", { name: "新建远端项目" }));
  expect(screen.queryByRole("button", { name: "返回远端会话" })).toBeNull();
  expect(screen.getByRole("button", { name: "返回项目列表" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  await screen.findByRole("dialog", { name: "选择远端工作目录" });
  await waitFor(() => expect(screen.getByRole("button", { name: "选择此目录" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "选择此目录" }));
  await waitFor(() => expect(screen.getByLabelText("项目名称")).toHaveValue("work"));
  fireEvent.click(screen.getByRole("button", { name: "创建项目" }));
  await waitFor(() =>
    expect(f.bridge.createRemoteProject).toHaveBeenCalledWith(
      expect.objectContaining({ ...target, project: expect.objectContaining({ name: "work", selectionId: "grant" }) }),
    ),
  );
  expect(f.bridge.chooseDirectory).not.toHaveBeenCalled();
  expect(f.bridge.createProject).not.toHaveBeenCalled();
  expect(f.bridge.startConversation).not.toHaveBeenCalled();
});

it("keeps project groups distinct, filters status explicitly and retains the open project", async () => {
  const f = fixture();
  const projects: Project[] = [
    { id: "plain", name: "Plain project", cwd: "/plain", revision: 1, archived: false },
    { id: "named", name: "Named project", cwd: "/named", group: "未分组", revision: 1, archived: false },
    { id: "old", name: "Archived project", cwd: "/old", revision: 1, archived: true },
  ];
  f.bridge.remoteProjects.mockResolvedValue(projects);
  f.bridge.remoteProject.mockImplementation(async ({ projectId }) => projects.find((p) => p.id === projectId)!);
  const release = vi.fn();
  const view = render(<RemoteProjects {...f.props} preparePresentation={async () => release} />);
  await screen.findByRole("button", { name: "Plain project" });
  expect(screen.getByRole("heading", { name: "无分组标签" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "分组：未分组" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Archived project/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Plain project" }));
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  const filters = await screen.findByRole("group", { name: "筛选列表" });
  expect(within(filters).queryByRole("button", { name: "会话 Agent" })).not.toBeInTheDocument();
  fireEvent.keyDown(within(filters).getByRole("button", { name: "项目状态" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "已归档项目" }));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "未归档项目" }));
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  await screen.findByRole("button", { name: /Archived project/ });
  expect(screen.getByRole("heading", { name: "Plain project" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Plain project" })).not.toBeInTheDocument();
  const reopen = screen.getByRole("button", { name: "筛选列表" });
  await waitFor(() => expect(reopen).toBeEnabled());
  fireEvent.click(reopen);
  const reopened = await screen.findByRole("group", { name: "筛选列表" });
  fireEvent.keyDown(within(reopened).getByRole("button", { name: "项目分组" }), { key: "Enter" });
  view.rerender(<RemoteProjects {...f.props} active={false} preparePresentation={async () => release} />);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await waitFor(() => expect(release).toHaveBeenCalledTimes(2));
  expect(f.bridge.createRemoteProject).not.toHaveBeenCalled();
});
it("does not call an unresolved or failed project catalog empty", async () => {
  const f = fixture(),
    pending = deferred<Project[]>();
  f.bridge.remoteProjects.mockImplementation(async () => {
    await pending.promise;
    throw Error("catalog unavailable");
  });
  render(<RemoteProjects {...f.props} />);
  await screen.findByText("正在读取此设备项目…");
  expect(screen.queryByText("没有符合筛选的项目。")).not.toBeInTheDocument();
  pending.resolve([]);
  await screen.findByText("catalog unavailable");
  expect(screen.queryByText("没有符合筛选的项目。")).not.toBeInTheDocument();
  f.bridge.remoteProjects.mockResolvedValue([]);
  fireEvent.click(screen.getByRole("button", { name: "刷新项目" }));
  await screen.findByText("此设备尚无项目。");
  expect(screen.queryByText("尚未读取此设备项目。")).not.toBeInTheDocument();
});

it("reads fixed documents from the selected Worker and opens that device's document target", async () => {
  const f = fixture();
  const open = vi.fn();
  const doc = {
    id: "worker-note",
    title: "远端项目文档",
    hash: "a".repeat(64),
    path: "/knowledge/worker-note.md",
    excerpt: "正文",
  };
  f.bridge.remoteKnowledgeList.mockResolvedValue({
    root: "/knowledge",
    query: "",
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
    documents: [doc],
    diagnostics: [],
  });
  render(<RemoteProjects {...f.props} onOpenKnowledge={open} />);
  await fillProject();
  fireEvent.click(screen.getByRole("button", { name: "创建项目" }));
  await screen.findByRole("heading", { name: "远端开发" });
  fireEvent.click(screen.getByText("关联知识库"));
  fireEvent.click(await screen.findByRole("button", { name: doc.title }));
  expect(open).toHaveBeenCalledWith(doc.id);
  expect(f.bridge.remoteKnowledgeList).toHaveBeenCalledWith({
    ...target,
    scope: "project",
    scopeId: f.bridge.createRemoteProject.mock.calls[0]![0].project.id,
    offset: 0,
    limit: 20,
  });
  expect(f.bridge.knowledgeList).not.toHaveBeenCalled();
});
