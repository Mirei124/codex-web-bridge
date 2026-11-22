import { afterEach, expect, it } from "vitest";
import type { Project, ProjectMutation, RemoteMutationResult, RemoteDirectorySelection } from "@cwb/runtime-core";
import { RemoteProjectsAdapter } from "./remote";
import { makeBridge, emptySnapshot, deferred, flush, makeDevicesClient } from "../../test-bridge";
const target = { hostId: "host", instanceId: "instance" };
const p: Project = { id: "p", name: "Remote project", cwd: "/remote", archived: false, revision: 1 };
const receipt = (project: Project, requestId: string, kind: ProjectMutation["kind"] = "create"): ProjectMutation => ({
  project,
  projectId: project.id,
  requestId,
  requestHash: "a".repeat(64),
  kind,
  state: "applied",
});
function response<T>(
  requestId: string,
  result?: T,
  state: "accepted" | "unknown" | "rejected" = "accepted",
  statusCode?: number,
): RemoteMutationResult<T> {
  return {
    result,
    state: {
      hostId: target.hostId,
      phase: "connected",
      runtime: {
        role: "worker" as const,
        instanceId: target.instanceId,
        phase: "ready",
        healthy: true,
        cron: "suspended",
      },
    },
    operation: {
      ...target,
      requestId,
      action: "createProject",
      target: "p",
      requestHash: "b".repeat(64),
      state,
      createdAt: "now",
      updatedAt: "now",
      ...(statusCode ? { statusCode } : {}),
    },
  };
}
const close: Array<() => void> = [];
afterEach(() => {
  for (const stop of close.splice(0)) stop();
});
function fixture() {
  const f = makeBridge(),
    devices = makeDevicesClient(f.bridge, { hostId: "host", instanceId: "instance" }),
    adapter = new RemoteProjectsAdapter(devices, target),
    projects = new Map([[p.id, p]]);
  adapter.connection(true, 1);
  close.push(adapter.projects.start(false));
  f.bridge.remoteProjects.mockImplementation(async () => [...projects.values()]);
  f.bridge.remoteProject.mockImplementation(async ({ projectId }) => projects.get(projectId)!);
  f.bridge.remoteSnapshot.mockImplementation(async () => ({
    ...target,
    snapshot: { ...emptySnapshot(), projects: [...projects.values()] },
  }));
  const selection: RemoteDirectorySelection = {
    ...target,
    selectionId: "selection",
    path: "/remote",
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  };
  return { ...f, devices, adapter, projects, selection };
}
it("uses one captured device and selected directory while ignoring local project events", async () => {
  const f = fixture();
  await f.adapter.projects.refresh();
  f.emit({ sequence: 1, event: { type: "project.updated", project: { ...p, cwd: "/local", revision: 10 } } });
  expect(f.adapter.projects.getState().projects[0].cwd).toBe("/remote");
  expect(f.bridge.projects).not.toHaveBeenCalled();
  expect(() => f.adapter.select({ ...f.selection, hostId: "other" }, 1)).toThrow();
  f.adapter.select(f.selection, 1);
  f.bridge.createRemoteProject.mockImplementation(async (input) => {
    const project = { ...p, id: input.project.id, name: input.project.name };
    f.projects.set(project.id, project);
    return response(input.requestId, receipt(project, input.requestId));
  });
  const key = f.adapter.projects.createDraft();
  f.adapter.projects.edit(key, { name: "New remote", cwd: "/remote" });
  await f.adapter.projects.save(key);
  expect(f.bridge.createRemoteProject).toHaveBeenCalledOnce();
  expect(f.bridge.createRemoteProject.mock.calls[0][0]).toMatchObject({
    ...target,
    project: { name: "New remote", selectionId: "selection" },
  });
  expect(f.bridge.createRemoteProject.mock.calls[0][0].project).not.toHaveProperty("cwd");
});
it("locks an unknown create across reconnect and only reads its original receipt after the grant was invalidated", async () => {
  const f = fixture();
  f.adapter.select(f.selection, 1);
  let original: ProjectMutation;
  f.bridge.createRemoteProject.mockImplementation(async (input) => {
    original = receipt({ ...p, id: input.project.id, name: input.project.name }, input.requestId);
    f.projects.set(original.project.id, { ...original.project, revision: 2, name: "Latest" });
    return response<ProjectMutation>(input.requestId, undefined, "unknown");
  });
  f.bridge.remoteProjectOperation.mockImplementation(async () => original!);
  const key = f.adapter.projects.createDraft();
  f.adapter.projects.edit(key, { name: "Unknown", cwd: "/remote" });
  await f.adapter.projects.save(key);
  const pending = f.adapter.projects.getState().drafts.get(key)!.pending!;
  expect(pending).toBeDefined();
  f.adapter.connection(false, 2);
  f.adapter.connection(true, 2);
  await f.adapter.projects.save(key);
  expect(f.bridge.createRemoteProject).toHaveBeenCalledOnce();
  await f.adapter.projects.check(key);
  expect(f.bridge.remoteProjectOperation).toHaveBeenCalledWith({ ...target, requestId: pending.input.requestId });
  expect(f.adapter.projects.getState().drafts.get(key)?.pending).toBeUndefined();
  expect(f.adapter.projects.getState().projects.find((project) => project.id === original!.project.id)?.revision).toBe(
    2,
  );
});
it("keeps CAS draft fields on explicit rejection and never posts again while comparing", async () => {
  const f = fixture(),
    key = f.adapter.projects.editDraft(p);
  f.adapter.projects.edit(key, { name: "Keep my draft" });
  f.projects.set("p", { ...p, revision: 2, name: "External" });
  f.bridge.updateRemoteProject.mockImplementation(async (input) =>
    response<ProjectMutation>(input.requestId, undefined, "rejected", 409),
  );
  await f.adapter.projects.save(key);
  expect(f.adapter.projects.getState().drafts.get(key)).toMatchObject({
    name: "Keep my draft",
    latest: { revision: 2, name: "External" },
  });
  f.adapter.projects.useLatest(key, true);
  expect(f.adapter.projects.getState().drafts.get(key)?.base?.revision).toBe(2);
  expect(f.bridge.updateRemoteProject).toHaveBeenCalledOnce();
});
it("uses project defaults for a fixed-Agent remote conversation without asking for another directory grant", async () => {
  const f = fixture();
  f.adapter.projects.startConversation(p, "agent");
  f.bridge.createRemoteConversation.mockImplementation(async (input) =>
    response(input.requestId, {
      id: input.conversation.id,
      agentId: input.conversation.agentId,
      projectId: input.conversation.projectId,
      title: input.conversation.title,
      cwd: "/remote",
    }),
  );
  const conversation = await f.adapter.projects.createConversation("p");
  expect(conversation?.projectId).toBe("p");
  expect(f.bridge.createRemoteConversation.mock.calls[0][0].conversation).toMatchObject({
    agentId: "agent",
    projectId: "p",
  });
  expect(f.bridge.createRemoteConversation.mock.calls[0][0].conversation).not.toHaveProperty("selectionId");
});
it("keeps an accepted but late previous-connection acknowledgement pending for read-only confirmation", async () => {
  const f = fixture(),
    held = deferred<RemoteMutationResult<ProjectMutation>>();
  f.adapter.select(f.selection, 1);
  f.bridge.createRemoteProject.mockReturnValue(held.promise);
  const key = f.adapter.projects.createDraft();
  f.adapter.projects.edit(key, { name: "Late", cwd: "/remote" });
  const saving = f.adapter.projects.save(key);
  await flush();
  const input = f.bridge.createRemoteProject.mock.calls[0][0];
  f.adapter.connection(false, 2);
  f.adapter.connection(true, 2);
  const saved = { ...p, id: input.project.id, name: "Late" };
  f.projects.set(saved.id, saved);
  held.resolve(response(input.requestId, receipt(saved, input.requestId)));
  await saving;
  expect(f.adapter.projects.getState().drafts.get(key)?.pending?.input.requestId).toBe(input.requestId);
  expect(f.bridge.createRemoteProject).toHaveBeenCalledOnce();
});
