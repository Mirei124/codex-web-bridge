import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Conversation, Project, ProjectMutation } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot, deferred, flush } from "../../test-bridge";
import { ProjectClient } from "./client";
import { ProjectEditor, ProjectConversationForm, ProjectPage } from "./page";
import { Workbench } from "../../Workbench";
const a = { id: "a", name: "Alpha Agent", engine: "codex" },
  b = { id: "b", name: "Beta Agent", engine: "claude", avatar: "🦊" };
const p: Project = { id: "p", name: "One Project", cwd: "/tmp/one", group: "Work", archived: false, revision: 1 },
  q: Project = { ...p, id: "q", name: "Other Project", cwd: "/tmp/two" };
const result = (project: Project, requestId: string, kind: ProjectMutation["kind"] = "update"): ProjectMutation => ({
  requestId,
  projectId: project.id,
  kind,
  requestHash: "hash",
  state: "applied",
  project,
});
const closes: Array<() => void> = [];
afterEach(() => {
  cleanup();
  for (const close of closes.splice(0)) close();
});
function setup() {
  const f = makeBridge({ ...emptySnapshot(), projects: [p, q], agents: [a, b] });
  const client = new ProjectClient(f.bridge);
  closes.push(client.start());
  return { ...f, client };
}
it("creates a named project using the native directory picker", async () => {
  const f = setup(),
    saved = vi.fn(),
    key = f.client.createDraft();
  f.bridge.createProject.mockImplementation(async (input) =>
    result({ ...p, id: input.id, name: input.name, cwd: input.cwd }, input.requestId, "create"),
  );
  render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={saved} onCancel={() => {}} />,
  );
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "New project" } });
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  await waitFor(() => expect(screen.getByLabelText("默认工作目录")).toHaveValue("/tmp/chosen"));
  fireEvent.click(screen.getByRole("button", { name: "创建项目" }));
  await waitFor(() =>
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ name: "New project", cwd: "/tmp/chosen" })),
  );
  expect(f.bridge.createProject).toHaveBeenCalledTimes(1);
});
it("records an old editor's late save without navigating away from another draft", async () => {
  const f = setup(),
    saved = vi.fn(),
    pending = deferred<ProjectMutation>(),
    key = f.client.editDraft(p),
    other = f.client.editDraft(q);
  f.bridge.updateProject.mockReturnValue(pending.promise);
  f.bridge.project.mockResolvedValue({ ...p, revision: 2, name: "Saved A" });
  const view = render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={saved} onCancel={() => {}} />,
  );
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "Saved A" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  await waitFor(() => expect(f.bridge.updateProject).toHaveBeenCalledTimes(1));
  view.rerender(
    <ProjectEditor client={f.client} draftKey={other} bridge={f.bridge} ready onSaved={saved} onCancel={() => {}} />,
  );
  pending.resolve(result({ ...p, revision: 2, name: "Saved A" }, f.bridge.updateProject.mock.calls[0]![0].requestId));
  await waitFor(() => expect(f.client.getState().drafts.get(key)?.base?.revision).toBe(2));
  expect(saved).not.toHaveBeenCalled();
  expect(screen.getByLabelText("项目名称")).toHaveValue(q.name);
});
it("ignores a directory-picker result from a previous editor selection", async () => {
  const f = setup(),
    chosen = deferred<string | undefined>(),
    key = f.client.editDraft(p),
    other = f.client.editDraft(q);
  f.bridge.chooseDirectory.mockReturnValue(chosen.promise);
  const view = render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={() => {}} onCancel={() => {}} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  view.rerender(
    <ProjectEditor client={f.client} draftKey={other} bridge={f.bridge} ready onSaved={() => {}} onCancel={() => {}} />,
  );
  chosen.resolve("/tmp/must-not-leak");
  await flush();
  expect(screen.getByLabelText("默认工作目录")).toHaveValue(q.cwd);
  expect(f.client.getState().drafts.get(key)?.cwd).toBe(p.cwd);
});
it("keeps a late conversation creation in its original project without hijacking the new form", async () => {
  const f = setup(),
    created = vi.fn(),
    pending = deferred<Conversation>();
  f.client.startConversation(p, "a");
  f.client.startConversation(q, "b");
  f.bridge.createConversation.mockReturnValue(pending.promise);
  const view = render(
    <ProjectConversationForm
      client={f.client}
      project={p}
      agents={[a, b]}
      bridge={f.bridge}
      ready
      onCreated={created}
      onCancel={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "创建项目会话" }));
  await waitFor(() => expect(f.bridge.createConversation).toHaveBeenCalledTimes(1));
  const input = f.bridge.createConversation.mock.calls[0]![0];
  expect(input).toMatchObject({ projectId: "p", agentId: "a" });
  expect(input).not.toHaveProperty("cwd");
  view.rerender(
    <ProjectConversationForm
      client={f.client}
      project={q}
      agents={[a, b]}
      bridge={f.bridge}
      ready
      onCreated={created}
      onCancel={() => {}}
    />,
  );
  pending.resolve({ ...input, cwd: p.cwd });
  await waitFor(() => expect(f.client.getState().conversations.get("p")?.completed).toBe(true));
  expect(created).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Agent")).toHaveValue("b");
  expect(screen.getByLabelText("工作目录")).toHaveValue(q.cwd);
});
it("shows all Agents' project conversations, switches the fixed Agent on open and restores archived projects", async () => {
  const c1 = { id: "c1", agentId: "a", projectId: "p", cwd: p.cwd, title: "Alpha session" },
    c2 = { id: "c2", agentId: "b", projectId: "p", cwd: p.cwd, title: "Beta session" },
    plain = { id: "plain", agentId: "a", cwd: "/tmp", title: "Plain session" };
  const f = makeBridge({ ...emptySnapshot(), projects: [p, q], agents: [a, b], conversations: [c1, c2, plain] });
  f.bridge.updateProject.mockImplementation(async (input) => {
    const project = { ...p, archived: !!input.archived, revision: input.expectedRevision + 1 };
    f.emit({ sequence: project.revision, event: { type: "project.updated", project } });
    return result(project, input.requestId);
  });
  render(<Workbench bridge={f.bridge} />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: p.name }));
  expect(await screen.findByRole("heading", { name: p.name, level: 1 })).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  const beta = screen
    .getAllByRole("button", { name: /Beta session/ })
    .find((x) => x.matches('[data-navigation-row="conversation"]'))!;
  const betaAvatar = beta.querySelector(".agent-avatar img");
  expect(betaAvatar).toBeTruthy();
  fireEvent.click(beta);
  expect(await screen.findByRole("heading", { name: "Beta session", level: 1 })).toBeInTheDocument();
  expect(document.querySelector("[data-slot=empty] .agent-avatar img")).toHaveAttribute(
    "src",
    betaAvatar!.getAttribute("src"),
  );
  expect(screen.getByRole("button", { name: "项目概览" })).toHaveTextContent(p.name);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
  expect(document.querySelector('[data-navigation-row="agent"][aria-pressed="true"]')).toHaveTextContent("Beta Agent");
  expect(document.querySelector('[data-navigation-row="agent"][data-selected="true"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "项目概览" }));
  fireEvent.click(screen.getByRole("button", { name: "归档项目" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "恢复项目" })).toBeInTheDocument());
  expect(screen.queryByRole("button", { name: p.name })).not.toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "项目状态" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "已归档项目" }));
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /One Project.*已归档/ })).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "恢复项目" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "归档项目" })).toBeInTheDocument());
  fireEvent.mouseDown(screen.getByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  expect(screen.queryByRole("button", { name: "工作台概览" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Plain session" }));
  await screen.findByRole("heading", { name: "Plain session" });
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Agent" }), { button: 0, ctrlKey: false });
  fireEvent.click(screen.getByRole("button", { name: /Alpha Agent Codex/ }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  expect(screen.getByRole("button", { name: "Plain session" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Beta session/ })).toBeInTheDocument();
});

it("keeps a newly edited draft visible when an earlier saved project's GET finishes", async () => {
  const f = setup(),
    saved = vi.fn(),
    latest = deferred<Project>(),
    key = f.client.editDraft(p);
  f.bridge.updateProject.mockImplementation(async (input) =>
    result({ ...p, name: "Saved", revision: 2 }, input.requestId),
  );
  f.bridge.project.mockReturnValue(latest.promise);
  render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={saved} onCancel={() => {}} />,
  );
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "Saved" } });
  fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存项目" })).not.toBeDisabled());
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "Next draft" } });
  latest.resolve({ ...p, name: "Saved", revision: 2 });
  await flush();
  expect(saved).not.toHaveBeenCalled();
  expect(screen.getByLabelText("项目名称")).toHaveValue("Next draft");
});
it("creates a project by choosing its directory alone and retains manual typing across a late directory reply", async () => {
  const f = setup(),
    saved = vi.fn(),
    key = f.client.createDraft();
  f.bridge.createProject.mockImplementation(async (input) =>
    result({ ...p, id: input.id, name: input.name, cwd: input.cwd }, input.requestId, "create"),
  );
  render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={saved} onCancel={() => {}} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  await waitFor(() => expect(screen.getByLabelText("项目名称")).toHaveValue("chosen"));
  fireEvent.click(screen.getByRole("button", { name: "创建项目" }));
  await waitFor(() =>
    expect(f.bridge.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ name: "chosen", cwd: "/tmp/chosen" }),
    ),
  );
  expect(f.bridge.createProject).toHaveBeenCalledOnce();
});
it("does not replace a manual name typed while a directory selection is pending", async () => {
  const f = setup(),
    key = f.client.createDraft(),
    directory = deferred<string | undefined>();
  f.bridge.chooseDirectory.mockReturnValue(directory.promise);
  render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={() => {}} onCancel={() => {}} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "Manual choice" } });
  directory.resolve("/tmp/late-project");
  await waitFor(() => expect(screen.getByLabelText("默认工作目录")).toHaveValue("/tmp/late-project"));
  expect(screen.getByLabelText("项目名称")).toHaveValue("Manual choice");
});
it("allows name editing while picking but prevents form submission until the directory result settles", async () => {
  const f = setup(),
    key = f.client.createDraft(),
    pending = deferred<string | undefined>();
  f.client.edit(key, { cwd: "/tmp/old" });
  f.bridge.chooseDirectory.mockReturnValue(pending.promise);
  render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={() => {}} onCancel={() => {}} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  fireEvent.change(screen.getByLabelText("项目名称"), { target: { value: "Manual name" } });
  fireEvent.submit(screen.getByRole("form", { name: "新建项目" }));
  expect(f.bridge.createProject).not.toHaveBeenCalled();
  pending.resolve("/tmp/new");
  await waitFor(() => expect(screen.getByLabelText("默认工作目录")).toHaveValue("/tmp/new"));
  expect(screen.getByLabelText("项目名称")).toHaveValue("Manual name");
});

it("moves a regular conversation through its own menu and shows independent status on the project list", async () => {
  window.history.replaceState(null, "", "#/welcome");
  let conversation: Conversation = {
    id: "moving",
    agentId: a.id,
    cwd: p.cwd,
    title: "Same cwd remains unassigned",
    reading: { activitySequence: 5, readSequence: 0, reply: { sequence: 5, executionId: "task" } },
  };
  const current = () => ({
    ...emptySnapshot(),
    agents: [a],
    projects: [p, { ...q, archived: true }],
    conversations: [conversation],
    executions: [
      {
        id: "task",
        conversationId: conversation.id,
        agentId: a.id,
        input: "hold",
        status: "running" as const,
        attempts: 1,
      },
      {
        id: "blocked",
        conversationId: conversation.id,
        agentId: a.id,
        input: "hold",
        status: "configuration-blocked" as const,
        attempts: 0,
      },
    ],
    sequence: conversation.projectRevision ?? 0,
  });
  const f = makeBridge(current());
  f.bridge.snapshot.mockImplementation(async () => current());
  f.bridge.moveConversationProject.mockImplementation(async (input) => {
    conversation = {
      ...conversation,
      projectId: input.projectId ?? undefined,
      projectRevision: input.expectedRevision + 1,
    };
    act(() =>
      f.emit({ sequence: conversation.projectRevision!, event: { type: "conversation.updated", conversation } }),
    );
    return conversation;
  });
  render(<Workbench bridge={f.bridge} />);
  const title = conversation.title!;
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: p.name }));
  const emptyProject = await screen.findByRole("heading", { name: "项目会话" });
  expect(
    within(emptyProject.parentElement!).queryByRole("button", { name: new RegExp(title) }),
  ).not.toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "对话" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(title) }));
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话更多操作" }), { key: "Enter" });
  expect(screen.queryByRole("menuitem", { name: /Other Project/ })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("menuitem", { name: "移入项目 · One Project" }));
  await waitFor(() =>
    expect(f.bridge.moveConversationProject).toHaveBeenCalledExactlyOnceWith({
      conversationId: "moving",
      expectedRevision: 0,
      projectId: "p",
    }),
  );
  expect(await screen.findByRole("button", { name: "项目概览" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "项目概览" }));
  const rows = await screen.findByRole("region", { name: "项目会话" });
  expect(within(rows).getByRole("heading", { name: "项目会话" })).toBeVisible();
  const row = within(rows).getByRole("button", { name: new RegExp(title) });
  expect(row).toHaveTextContent("执行中");
  expect(row).toHaveTextContent("未读");
  expect(row).toHaveTextContent("待处理");
  fireEvent.click(row);
  fireEvent.keyDown(await screen.findByRole("button", { name: "会话更多操作" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "移出项目" }));
  await waitFor(() =>
    expect(f.bridge.moveConversationProject).toHaveBeenLastCalledWith({
      conversationId: "moving",
      expectedRevision: 1,
      projectId: null,
    }),
  );
  expect(screen.queryByRole("button", { name: "项目概览" })).not.toBeInTheDocument();
  expect(await screen.findByRole("heading", { name: title })).toBeVisible();
  expect(f.bridge.changeDirectory).not.toHaveBeenCalled();
});

it("opens an archived project via an old create link without creating a new draft", async () => {
  window.history.replaceState(null, "", "#/project-conversation?projectId=p&agentId=a");
  const { bridge } = makeBridge({ ...emptySnapshot(), agents: [a], projects: [{ ...p, archived: true }] });
  render(<Workbench bridge={bridge} />);
  expect(await screen.findByRole("heading", { name: p.name, level: 1 })).toBeVisible();
  expect(screen.queryByRole("button", { name: "项目中新建会话" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "继续已有草稿" })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "第一条消息" })).not.toBeInTheDocument();
  expect(bridge.startConversation).not.toHaveBeenCalled();
});

it("uses the project default for new drafts and keeps the explicit choice when returning", async () => {
  const configured = { ...p, defaultAgentId: "b" };
  const f = makeBridge({ ...emptySnapshot(), projects: [configured], agents: [a, b] });
  render(<Workbench bridge={f.bridge} />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: p.name }));
  fireEvent.click(await screen.findByRole("button", { name: "项目中新建会话" }));
  const field = await screen.findByRole("radiogroup", { name: "Agent" });
  expect(within(field).getByRole("radio", { name: "Beta Agent · Claude", checked: true })).toBeVisible();
  fireEvent.click(
    await within(screen.getByRole("radiogroup", { name: "Agent" })).findByRole("radio", { name: /Alpha Agent/ }),
  );
  expect(within(field).getByRole("radio", { name: "Alpha Agent · Codex", checked: true })).toBeVisible();
  expect(f.bridge.startConversation).not.toHaveBeenCalled();
});

it("keeps an unavailable project default visible and waits for explicit Agent choice", async () => {
  const configured = { ...p, defaultAgentId: "foreign" };
  const f = makeBridge({ ...emptySnapshot(), projects: [configured], agents: [a] });
  render(<Workbench bridge={f.bridge} />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: p.name }));
  fireEvent.click(await screen.findByRole("button", { name: "项目中新建会话" }));
  expect(await screen.findByText("原 Agent 在此设备不可用，请重新选择。")).toBeVisible();
  expect(f.bridge.agentEngineConfiguration).not.toHaveBeenCalledWith("foreign");
  expect(f.bridge.startConversation).not.toHaveBeenCalled();
});

it("opens a project’s fixed document through the actual Dashboard project tab", async () => {
  const f = makeBridge({ ...emptySnapshot(), projects: [p], agents: [a] });
  const doc = { id: "project-doc", title: "项目配置说明", path: "/knowledge/project-doc.md", hash: "a".repeat(64) };
  f.bridge.knowledgeList.mockImplementation(async (input) => ({
    root: "/knowledge",
    query: "",
    total: 1,
    matched: 1,
    offset: 0,
    limit: 20,
    hasMore: false,
    diagnostics: [],
    documents: input?.scope === "project" && input.scopeId === p.id ? [{ ...doc, excerpt: "项目正文" }] : [],
  }));
  f.bridge.knowledgeDocument.mockResolvedValue({ ...doc, text: "# 项目配置说明\n\n项目正文" });
  render(<Workbench bridge={f.bridge} clientKind="dashboard" />);
  fireEvent.mouseDown(await screen.findByRole("tab", { name: "项目" }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole("button", { name: p.name }));
  fireEvent.click(await screen.findByText("关联知识库"));
  fireEvent.click(await screen.findByRole("button", { name: doc.title }));
  await waitFor(() => expect(f.bridge.knowledgeDocument).toHaveBeenCalledWith(doc.id));
  expect(await screen.findByRole("tab", { name: doc.title })).toBeInTheDocument();
  expect(window.location.hash).toContain("documentId=project-doc");
});

it("keeps long project, Agent and conversation identities accessible in the shared overview", () => {
  const f = setup();
  const name = "project-name".repeat(20);
  const directory = "/work/" + "directory".repeat(24);
  const owner = { ...a, name: "agent-name".repeat(24) };
  const title = "conversation-name".repeat(24);
  const project = { ...p, name, cwd: directory, defaultAgentId: owner.id };
  const conversation = { id: "long", agentId: owner.id, cwd: directory, projectId: project.id, title };
  const open = vi.fn();
  render(
    <ProjectPage
      client={f.client}
      project={project}
      agents={[owner]}
      conversations={[conversation]}
      ready
      onEdit={() => {}}
      onNewConversation={() => {}}
      onConversation={open}
    />,
  );
  expect(screen.getByRole("heading", { name })).toBeVisible();
  expect(screen.getByText("Work · 主 Server")).toBeVisible();
  expect(screen.getByText(directory)).toHaveAttribute("title", directory);
  expect(screen.getByText(`默认 Agent：${owner.name}`)).toBeVisible();
  const row = within(screen.getByRole("region", { name: "项目会话" })).getByRole("button", { name: new RegExp(title) });
  expect(within(row).getByText(title)).toHaveAttribute("title", title);
  expect(within(row).getByText(`${owner.name} · ${directory}`)).toHaveAttribute(
    "title",
    `${owner.name} · ${directory}`,
  );
  fireEvent.click(row);
  expect(open).toHaveBeenCalledWith(conversation);
});

it("associates a failed directory choice with its own field and clears it on retry", async () => {
  const f = setup();
  const key = f.client.createDraft();
  f.bridge.chooseDirectory.mockRejectedValueOnce(Error("picker unavailable"));
  render(
    <ProjectEditor client={f.client} draftKey={key} bridge={f.bridge} ready onSaved={() => {}} onCancel={() => {}} />,
  );
  const directory = screen.getByLabelText("默认工作目录");
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  const error = await screen.findByRole("alert");
  expect(error).toHaveTextContent("无法选择目录，请重试。");
  expect(directory).toHaveAttribute("aria-invalid", "true");
  expect(directory.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
  fireEvent.click(screen.getByRole("button", { name: "选择项目目录" }));
  await waitFor(() => expect(directory).toHaveValue("/tmp/chosen"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(directory).not.toHaveAttribute("aria-invalid");
  expect(directory.getAttribute("aria-describedby")?.split(" ")).not.toContain(error.id);
});
