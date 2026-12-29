import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { SqliteDatabase } from "@cwb/storage";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cwb-ns03-")));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "working");
  await mkdir(cwd);
  const start = (device: string, instanceId: string) => {
    const store = new RuntimeStorage(join(root, `${device}.sqlite`));
    const runtime = new RuntimeService({
      store,
      executable: process.execPath,
      instanceId,
      agentDataDirectory: join(root, device, "agents"),
      groupCoordinator: device === "home",
    });
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await runtime.stopOwnedExecutions();
      store.close();
    };
    cleanup.push(close);
    return { store, runtime, close, sessions: runtime.nativeSessions };
  };
  return { root, cwd, start };
}

it("survives restart, deduplicates the live association and preserves the original receipt after unlink and reimport", async () => {
  const f = await setup();
  const first = f.start("home", "instance-one");
  expect(first.sessions.list()).toEqual([]);
  const project = await first.runtime.projects.create({
    requestId: "p",
    id: "project",
    cwd: f.root,
    name: "Directory",
  });
  const native = join(f.root, "native.jsonl");
  await writeFile(native, "synthetic native transcript stays as-is");
  const source = { deviceId: first.sessions.deviceId, engine: "codex" as const, environmentId: "env-a" };
  const descriptor = {
    ...source,
    instanceId: "instance-one",
    nativeId: "thread-1",
    cwd: f.cwd,
    kind: "top-level" as const,
  };
  const proof = await first.sessions.confirmDiscovered(descriptor);
  const receipt = first.sessions.associate({ requestId: "link-1", source, projectId: null, proof });
  expect(first.sessions.associate({ requestId: "link-1", source, projectId: null, proof })).toEqual(receipt);
  expect(() => first.sessions.associate({ requestId: "link-1", source, projectId: "project", proof })).toThrow(
    /请求 ID/,
  );
  expect(
    first.sessions.associate({ requestId: "link-duplicate", source, projectId: project.project.id, proof }),
  ).toMatchObject({ associationId: receipt.associationId, revision: 0 });
  expect(first.sessions.read(source, receipt.associationId)).toMatchObject({ projectId: null, cwd: f.cwd });
  const move = {
    requestId: "move-1",
    source,
    associationId: receipt.associationId,
    expectedRevision: 0,
    projectId: "project",
  };
  const moved = first.sessions.move(move);
  expect(first.sessions.read(source, receipt.associationId)).toMatchObject({
    projectId: "project",
    cwd: f.cwd,
    revision: 1,
  });
  expect(() => first.sessions.move({ ...move, requestId: "stale-move", projectId: null })).toThrow();
  await first.close();

  const second = f.start("home", "instance-two");
  expect(second.sessions.deviceId).toBe(source.deviceId);
  expect(second.sessions.move(move)).toEqual(moved);
  expect(() => second.sessions.associate({ requestId: "bad-proof", source, projectId: null, proof })).toThrow();
  const currentProof = await second.sessions.confirmDiscovered({ ...descriptor, instanceId: "instance-two" });
  const remove = { requestId: "unlink-1", source, associationId: receipt.associationId, expectedRevision: 1 };
  const removed = second.sessions.remove(remove);
  expect(second.sessions.list()).toEqual([]);
  expect(second.sessions.associate({ requestId: "link-1", source, projectId: null, proof: currentProof })).toEqual(
    receipt,
  );
  expect(second.sessions.list()).toEqual([]);
  const relinked = second.sessions.associate({ requestId: "link-2", source, projectId: null, proof: currentProof });
  expect(relinked.associationId).not.toBe(receipt.associationId);
  expect(second.sessions.remove(remove)).toEqual(removed);
  expect(second.sessions.list().map(({ id }) => id)).toEqual([relinked.associationId]);
  expect(second.sessions.receipt("link-1")).toEqual(receipt);
  expect(JSON.stringify(removed)).not.toMatch(/thread-1|working|project|env-a/);
  expect(await readFile(native, "utf8")).toBe("synthetic native transcript stays as-is");
});

it("rejects stale or fabricated discovery, enforces source identity, and leaves ordinary runtime records untouched", async () => {
  const f = await setup();
  const primary = f.start("home", "primary");
  const worker = f.start("worker", "worker");
  primary.runtime.createAgent({ id: "managed", engine: "codex" });
  primary.runtime.createConversation({ id: "ordinary", agentId: "managed", cwd: f.cwd });
  const original = [primary.store.agents(), primary.store.conversations(), primary.store.latestSequence()];
  const source = { deviceId: primary.sessions.deviceId, engine: "codex" as const, environmentId: "env-a" };
  const descriptor = { ...source, instanceId: "primary", nativeId: "same-id", cwd: f.cwd, kind: "top-level" as const };
  const proof = await primary.sessions.confirmDiscovered(descriptor);
  const associate = { requestId: "link", source, projectId: null, proof };
  expect(() => primary.sessions.associate({ ...associate, proof: { ...proof } })).toThrow();
  expect(() =>
    primary.sessions.associate({ ...associate, source: { ...source, environmentId: "env-other" } }),
  ).toThrow();
  expect(() => worker.sessions.associate(associate)).toThrow();
  await expect(primary.sessions.confirmDiscovered({ ...descriptor, instanceId: "stale" })).rejects.toThrow();
  await expect(primary.sessions.confirmDiscovered({ ...descriptor, kind: "subagent" as never })).rejects.toThrow();
  const alias = join(f.root, "alias");
  await symlink(f.cwd, alias);
  await expect(primary.sessions.confirmDiscovered({ ...descriptor, cwd: alias })).rejects.toThrow();
  expect(() => primary.sessions.associate({ ...associate, projectId: "foreign-project" })).toThrow();
  const initial = primary.sessions.associate(associate);
  const other = await primary.sessions.confirmDiscovered({ ...descriptor, cwd: f.root });
  expect(() => primary.sessions.associate({ ...associate, requestId: "dir-conflict", proof: other })).toThrow();
  for (const alternate of [
    { ...source, environmentId: "env-b" },
    { ...source, engine: "claude" as const },
  ]) {
    const token = await primary.sessions.confirmDiscovered({ ...descriptor, ...alternate });
    const linked = primary.sessions.associate({
      requestId: alternate.environmentId + alternate.engine,
      source: alternate,
      projectId: null,
      proof: token,
    });
    expect(linked.associationId).not.toBe(initial.associationId);
    expect(() => primary.sessions.read(alternate, initial.associationId)).toThrow();
  }
  const workerSource = { ...source, deviceId: worker.sessions.deviceId };
  const workerProof = await worker.sessions.confirmDiscovered({ ...descriptor, ...workerSource, instanceId: "worker" });
  worker.sessions.associate({ ...associate, source: workerSource, proof: workerProof });
  expect(worker.sessions.list()).toHaveLength(1);
  expect(primary.sessions.list()).toHaveLength(3);
  expect(primary.sessions.list(source)).toHaveLength(1);
  expect([primary.store.agents(), primary.store.conversations(), primary.store.latestSequence()]).toEqual(original);
  expect(primary.store.executions()).toEqual([]);
});

it("adds independent tables to an older database and rolls an association back when its receipt cannot commit", async () => {
  const f = await setup();
  const legacy = new SqliteDatabase(join(f.root, "home.sqlite"));
  const device = "4eb96b11-ec7e-4267-8acd-f74b93abd6ad";
  const oldAgent = { id: "retained", name: "Managed record", engine: "codex" };
  const oldThread = { id: "prior", agentId: oldAgent.id, cwd: f.cwd, title: "Managed transcript" };
  try {
    legacy.db.exec(`
      CREATE TABLE runtime_agents(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE runtime_conversations(id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES runtime_agents(id), payload TEXT NOT NULL, native_thread_id TEXT);
      CREATE TABLE runtime_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    `);
    legacy.db.prepare("INSERT INTO runtime_agents VALUES(?,?)").run(oldAgent.id, JSON.stringify(oldAgent));
    legacy.db
      .prepare("INSERT INTO runtime_conversations VALUES(?,?,?,?)")
      .run(oldThread.id, oldAgent.id, JSON.stringify(oldThread), "managed-native-id");
    legacy.db.prepare("INSERT INTO runtime_metadata VALUES('group-data-id',?)").run(device);
    legacy.db.exec("INSERT INTO runtime_metadata VALUES('owned-engine-configuration','1')");
  } finally {
    legacy.close();
  }

  const first = f.start("home", "before");
  expect(first.sessions.deviceId).toBe(device);
  expect(first.sessions.list()).toEqual([]);
  expect(first.store.agents()).toEqual([oldAgent]);
  expect(first.store.conversations()).toEqual([oldThread]);
  const source = { engine: "codex" as const, deviceId: device, environmentId: "personal-env" };
  const descriptor = { ...source, nativeId: "native-id", kind: "top-level" as const, cwd: f.cwd };
  const proof = await first.sessions.confirmDiscovered({ ...descriptor, instanceId: "before" });
  const request = { requestId: "write", source, projectId: null };
  vi.spyOn(first.store.nativeSessions, "saveReceipt").mockImplementationOnce(() => {
    throw Error("fixture write failure");
  });
  expect(() => first.sessions.associate({ ...request, proof })).toThrow("fixture write failure");
  expect(first.sessions.list()).toEqual([]);
  expect(first.sessions.receipt(request.requestId)).toBeUndefined();
  await first.close();

  const second = f.start("home", "after");
  const newProof = await second.sessions.confirmDiscovered({ ...descriptor, instanceId: "after" });
  expect(second.sessions.associate({ ...request, proof: newProof })).toMatchObject({ requestId: "write", revision: 0 });
  expect(second.sessions.list()).toHaveLength(1);
  expect(second.store.agents()).toEqual([oldAgent]);
  expect(second.store.conversations()).toEqual([oldThread]);
});

it("preserves links to a project after archival while rejecting new links and moves into it", async () => {
  const f = await setup();
  const { runtime, sessions } = f.start("home", "instance");
  await runtime.projects.create({ requestId: "project-1", id: "project", cwd: f.root, name: "Project" });
  const source = { engine: "claude" as const, deviceId: sessions.deviceId, environmentId: "env" };
  const descriptor = { ...source, instanceId: "instance", nativeId: "one", cwd: f.cwd, kind: "top-level" as const };
  const proof = await sessions.confirmDiscovered(descriptor);
  const original = sessions.associate({ requestId: "existing", source, proof, projectId: "project" });
  await runtime.projects.update("project", { requestId: "archive", expectedRevision: 1, archived: true });
  expect(sessions.read(source, original.associationId)).toMatchObject({ cwd: f.cwd, projectId: "project" });
  expect(sessions.associate({ requestId: "duplicate", source, proof, projectId: "project" })).toMatchObject({
    associationId: original.associationId,
    revision: 0,
  });
  const other = await sessions.confirmDiscovered({ ...descriptor, nativeId: "two" });
  expect(() => sessions.associate({ requestId: "other", source, proof: other, projectId: "project" })).toThrow(/归档/);
  const separate = sessions.associate({ requestId: "other", source, proof: other, projectId: null });
  expect(() =>
    sessions.move({
      requestId: "invalid",
      source,
      associationId: separate.associationId,
      expectedRevision: 0,
      projectId: "project",
    }),
  ).toThrow(/归档/);
  const moved = sessions.move({
    requestId: "unassign",
    source,
    associationId: original.associationId,
    expectedRevision: 0,
    projectId: null,
  });
  expect(moved.revision).toBe(1);
  expect(sessions.read(source, original.associationId)).toMatchObject({ cwd: f.cwd, projectId: null });
});
