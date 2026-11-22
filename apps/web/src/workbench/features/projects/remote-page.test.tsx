import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Conversation, Project, ProjectMutation, RemoteMutationResult } from "@cwb/runtime-core";
import { RemoteProjects } from "./remote-page";
import { DevicesClient } from "../devices/client";
import { makeBridge, emptySnapshot } from "../../test-bridge";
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
    devices = new DevicesClient(f.bridge),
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
