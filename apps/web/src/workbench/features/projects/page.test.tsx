import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Conversation, Project, ProjectMutation } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot, deferred, flush } from "../../test-bridge";
import { ProjectClient } from "./client";
import { ProjectEditor, ProjectConversationForm } from "./page";
import { Workbench } from "../../Workbench";
const a = { id: "a", name: "Alpha Agent", engine: "codex" },
  b = { id: "b", name: "Beta Agent", engine: "claude" };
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
  fireEvent.click(await screen.findByRole("button", { name: p.name }));
  expect(await screen.findByRole("heading", { name: p.name, level: 1 })).toBeInTheDocument();
  const beta = screen
    .getAllByRole("button", { name: /Beta session/ })
    .find((x) => x.classList.contains("conversation-nav-item"))!;
  fireEvent.click(beta);
  expect(await screen.findByRole("heading", { name: "Beta session", level: 1 })).toBeInTheDocument();
  expect(document.querySelector(".project-context-bar")).toHaveTextContent(p.name);
  expect(document.querySelector(".agent-nav-item.selected")).toHaveTextContent("Beta Agent");
  fireEvent.click(screen.getByRole("button", { name: "项目概览" }));
  fireEvent.click(screen.getByRole("button", { name: "归档项目" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "恢复项目" })).toBeInTheDocument());
  expect(screen.queryByRole("button", { name: p.name })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "筛选列表" }));
  fireEvent.click(await screen.findByLabelText("项目状态"));
  fireEvent.click(await screen.findByText("全部项目", { selector: ".semi-select-option-text" }));
  fireEvent.click(screen.getByRole("button", { name: "完成" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /One Project.*已归档/ })).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "恢复项目" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "归档项目" })).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "工作台概览" }));
  fireEvent.click(screen.getByRole("button", { name: /Alpha Agent Codex/ }));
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
