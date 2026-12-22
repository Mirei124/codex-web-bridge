import { afterEach, expect, it } from "vitest";
import type { Project, ProjectMutation } from "@cwb/runtime-core";
import { makeBridge, emptySnapshot, deferred, flush } from "../../test-bridge";
import { ProjectClient } from "./client";
const project: Project = { id: "p", name: "Project", cwd: "/tmp/project", group: "Work", archived: false, revision: 1 };
const receipt = (value: Project, requestId: string, kind: ProjectMutation["kind"] = "update"): ProjectMutation => ({
  requestId,
  projectId: value.id,
  kind,
  requestHash: "hash",
  state: "applied",
  project: value,
});
const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});
function setup(projects: Project[] = [project]) {
  const f = makeBridge({ ...emptySnapshot(), projects });
  const client = new ProjectClient(f.bridge);
  disposers.push(client.start());
  return { ...f, client };
}
it("separates draft namespaces and preserves an unsaved edit across archiving", async () => {
  const f = setup([{ ...project, id: "new" }]);
  await flush();
  const key = f.client.editDraft({ ...project, id: "new" }),
    creation = f.client.createDraft();
  expect(key).not.toBe(creation);
  f.client.edit(key, { name: "Unsaved edit" });
  f.bridge.updateProject.mockImplementation(async (input) =>
    receipt({ ...project, id: "new", archived: true, revision: 2 }, input.requestId),
  );
  f.bridge.project.mockResolvedValue({ ...project, id: "new", archived: true, revision: 2 });
  await f.client.archive({ ...project, id: "new" });
  expect(f.bridge.updateProject.mock.calls[0]![0]).not.toHaveProperty("name");
  expect(f.client.getState().drafts.get(key)).toMatchObject({ name: "Unsaved edit", base: { revision: 1 } });
  expect(f.client.getState().drafts.get(creation)?.base).toBeUndefined();
});
it("keeps unknown creation identity and locked values across navigation and missing receipt reads", async () => {
  const f = setup([]);
  await flush();
  const key = f.client.createDraft();
  f.client.edit(key, { name: "Pending project", cwd: "/tmp/chosen" });
  f.bridge.createProject.mockRejectedValue(Error("ACK lost"));
  await f.client.save(key);
  const before = f.client.getState().drafts.get(key)!,
    original = before.pending!.input;
  expect(f.client.createDraft()).toBe(key);
  f.client.edit(key, { name: "Must not replace" });
  await f.client.save(key);
  expect(f.bridge.createProject).toHaveBeenCalledTimes(1);
  expect(f.client.getState().drafts.get(key)?.name).toBe("Pending project");
  f.bridge.projectOperation.mockRejectedValueOnce(Error("无法完成读取，请检查连接并重试。"));
  await f.client.check(key);
  expect(f.client.getState().drafts.get(key)).toMatchObject({
    busy: false,
    error: "原项目操作仍未核实，已保留原请求，不能重复提交。",
    pending: { input: original },
  });
  expect(f.bridge.createProject).toHaveBeenCalledTimes(1);
  f.bridge.projectOperation.mockRejectedValue(Object.assign(Error("not found"), { statusCode: 404 }));
  await f.client.check(key);
  expect(f.client.getState().drafts.get(key)?.pending?.input).toEqual(original);
  const latest = { ...project, id: before.id, name: "Newer name", revision: 3 };
  f.emit({ sequence: 9, event: { type: "project.updated", project: latest } });
  f.bridge.projectOperation.mockResolvedValue(
    receipt({ ...project, id: before.id, name: "Pending project" }, original.requestId, "create"),
  );
  f.bridge.project.mockResolvedValue(latest);
  await f.client.check(key);
  expect(f.client.getState().drafts.get(key)).toMatchObject({ name: "Newer name", base: { revision: 3 }, busy: false });
  expect(f.client.getState().drafts.get(key)?.pending).toBeUndefined();
});
it("requires explicit CAS comparison while keeping the draft", async () => {
  const f = setup();
  await flush();
  const key = f.client.editDraft(project);
  f.client.edit(key, { name: "My draft" });
  const latest = { ...project, revision: 2, name: "External" };
  f.bridge.updateProject.mockRejectedValue(Object.assign(Error("conflict"), { statusCode: 409 }));
  f.bridge.project.mockResolvedValue(latest);
  await f.client.save(key);
  expect(f.client.getState().drafts.get(key)).toMatchObject({
    name: "My draft",
    base: { revision: 1 },
    latest: { revision: 2 },
  });
  await f.client.save(key);
  expect(f.bridge.updateProject).toHaveBeenCalledTimes(1);
  f.client.useLatest(key, true);
  f.bridge.updateProject.mockImplementation(async (input) =>
    receipt({ ...latest, name: "My draft", revision: 3 }, input.requestId),
  );
  f.bridge.project.mockResolvedValue({ ...latest, name: "My draft", revision: 3 });
  await f.client.save(key);
  expect(f.bridge.updateProject.mock.calls[1]![0]).toMatchObject({ expectedRevision: 2, name: "My draft" });
});
it("does not regress a draft or callback when a newer event overtakes an older GET", async () => {
  const f = setup();
  await flush();
  const key = f.client.editDraft(project),
    read = deferred<Project>();
  f.client.edit(key, { name: "Saved" });
  f.bridge.updateProject.mockImplementation(async (input) =>
    receipt({ ...project, name: "Saved", revision: 2 }, input.requestId),
  );
  f.bridge.project.mockReturnValue(read.promise);
  const saved = f.client.save(key);
  await flush();
  const current = { ...project, name: "Newest event", revision: 4 };
  f.emit({ sequence: 12, event: { type: "project.updated", project: current } });
  read.resolve({ ...project, name: "Saved", revision: 2 });
  expect(await saved).toEqual(current);
  expect(f.client.getState().drafts.get(key)).toMatchObject({ name: "Newest event", base: { revision: 4 } });
});
it("preserves typing during latest read and rejects stale list results", async () => {
  const f = setup();
  await flush();
  const key = f.client.editDraft(project),
    read = deferred<Project>();
  f.client.edit(key, { name: "Saved" });
  f.bridge.updateProject.mockImplementation(async (input) =>
    receipt({ ...project, name: "Saved", revision: 2 }, input.requestId),
  );
  f.bridge.project.mockReturnValue(read.promise);
  const saved = f.client.save(key);
  await flush();
  f.client.edit(key, { name: "Next draft" });
  read.resolve({ ...project, name: "Saved", revision: 3 });
  await saved;
  expect(f.client.getState().drafts.get(key)?.name).toBe("Next draft");
  const listing = deferred<Project[]>();
  f.bridge.projects.mockReturnValueOnce(listing.promise);
  const refresh = f.client.refresh();
  f.emit({ sequence: 20, event: { type: "project.updated", project: { ...project, revision: 5 } } });
  listing.resolve([{ ...project, revision: 1 }]);
  await refresh;
  expect(f.client.getState().projects.find((x) => x.id === "p")?.revision).toBe(5);
});
it("keeps original conversation identity and only confirms matching readonly results", async () => {
  const f = setup();
  await flush();
  f.client.startConversation(project, "a");
  f.client.editConversation("p", { title: "One conversation" });
  f.bridge.createConversation.mockRejectedValue(Error("lost"));
  await f.client.createConversation("p");
  const original = f.client.getState().conversations.get("p")!;
  f.client.startConversation(project, "b");
  f.client.editConversation("p", { agentId: "b" });
  await f.client.createConversation("p");
  expect(f.bridge.createConversation).toHaveBeenCalledTimes(1);
  expect(f.client.getState().conversations.get("p")?.agentId).toBe("a");
  f.bridge.snapshot.mockResolvedValue({
    ...emptySnapshot(),
    conversations: [{ id: original.id, agentId: "b", projectId: "p", cwd: project.cwd }],
  });
  expect(await f.client.checkConversation("p")).toBeUndefined();
  expect(f.client.getState().conversations.get("p")?.pending).toBeDefined();
  f.bridge.snapshot.mockResolvedValue({
    ...emptySnapshot(),
    conversations: [{ id: original.id, agentId: "a", projectId: "p", cwd: project.cwd, title: "One conversation" }],
  });
  expect(await f.client.checkConversation("p")).toMatchObject({ id: original.id, agentId: "a" });
  f.client.startConversation(project, "b");
  expect(f.client.getState().conversations.get("p")?.id).not.toBe(original.id);
});
it("defaults new project names from POSIX directories without replacing manual names or existing project names", () => {
  const f = setup(),
    key = f.client.createDraft();
  f.client.edit(key, { cwd: "/remote/项目一/" });
  expect(f.client.getState().drafts.get(key)?.name).toBe("项目一");
  f.client.edit(key, { cwd: "/remote/project-two" });
  expect(f.client.getState().drafts.get(key)?.name).toBe("project-two");
  f.client.edit(key, { name: "My project" });
  f.client.edit(key, { cwd: "/remote/late-result" });
  expect(f.client.getState().drafts.get(key)?.name).toBe("My project");
  const editing = f.client.editDraft(project);
  f.client.edit(editing, { cwd: "/remote/new-directory" });
  expect(f.client.getState().drafts.get(editing)?.name).toBe(project.name);
});
it("normalizes only generated directory names to the existing nonempty UTF-16 length limit", () => {
  const f = setup(),
    key = f.client.createDraft();
  for (const [cwd, name] of [
    ["/tmp/  ", "项目"],
    ["/tmp/ x\t y ", "x  y"],
    ["/", "/"],
    ["/tmp/" + "x".repeat(140), "x".repeat(100)],
    ["/tmp/" + "😀".repeat(60), "😀".repeat(50)],
  ]) {
    f.client.edit(key, { cwd });
    expect(f.client.getState().drafts.get(key)?.name).toBe(name);
  }
  const manual = "  " + "x".repeat(120);
  f.client.edit(key, { name: manual });
  f.client.edit(key, { cwd: "/tmp/next" });
  expect(f.client.getState().drafts.get(key)?.name).toBe(manual);
});
