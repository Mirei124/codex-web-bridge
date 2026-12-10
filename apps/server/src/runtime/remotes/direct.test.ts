import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { buildRuntimeApi } from "../api.js";
import { RuntimeService } from "../service.js";
import { RemoteHostService } from "./service.js";
import { RemoteHostStore } from "./store.js";

it("registers only a verified Worker and revokes failed revalidation before another business operation", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-direct-worker-"));
  const fixtures: Array<() => Promise<void>> = [];
  const create = async (name: string, worker: boolean) => {
    const directory = join(root, name);
    const token = randomBytes(32).toString("base64url");
    const store = new RuntimeStorage(":memory:");
    const service = new RuntimeService({
      store,
      groupCoordinator: !worker,
      executable: process.execPath,
      agentDataDirectory: join(directory, "agents"),
    });
    service.createAgent({ id: name, name, engine: "codex" });
    const app = buildRuntimeApi({ service, token });
    fixtures.push(async () => {
      await service.stopOwnedExecutions();
      await app.close();
      store.close();
    });
    return { directory, token, service, origin: await app.listen({ host: "127.0.0.1", port: 0 }) };
  };
  try {
    const primary = await create("primary", false);
    const first = await create("first", true);
    const second = await create("second", true);
    const hostId = randomUUID();
    const headers = { authorization: `Bearer ${primary.token}`, "content-type": "application/json" };
    const register = (input: object) =>
      fetch(primary.origin + "/remote-hosts/direct", {
        method: "POST",
        headers,
        body: JSON.stringify({ hostId, ...input }),
      });
    const inventory = async () => (await fetch(primary.origin + "/remote-hosts", { headers })).json();
    await first.service.projects.create({
      requestId: "known-project-request",
      id: "known-project",
      name: "Known Worker project",
      cwd: first.directory,
    });
    first.service.createConversation({
      id: "known-conversation",
      agentId: "first",
      title: "Known Worker conversation",
      cwd: first.directory,
      projectId: "known-project",
    });
    const oldId = first.service.instanceId;
    const read = (instanceId: string) =>
      fetch(primary.origin + `/remote-hosts/${hostId}/runtime/snapshot?instanceId=${instanceId}`, { headers });

    expect((await register({ apiOrigin: primary.origin, token: primary.token })).status).toBe(422);
    expect((await register({ apiOrigin: first.origin, token: primary.token })).status).toBe(422);
    expect(await inventory()).toEqual([]);
    const accepted = await register({ apiOrigin: first.origin, token: first.token });
    expect(await accepted.json()).toMatchObject({ phase: "connected", runtime: { role: "worker", instanceId: oldId } });
    expect(await (await read(oldId)).json()).toMatchObject({ snapshot: { agents: [{ id: "first" }] } });
    const saved = new RemoteHostStore(join(primary.directory, "remotes"));
    expect(saved.host(hostId)).toMatchObject({ kind: "direct", instanceId: oldId, apiOrigin: first.origin });

    const pause = (paused: boolean) =>
      fetch(primary.origin + `/remote-hosts/${hostId}/runtime/agents/first/pause`, {
        method: "POST",
        headers,
        body: JSON.stringify({ instanceId: oldId, requestId: randomUUID(), paused }),
      });
    expect(await (await pause(true)).json()).toMatchObject({ operation: { state: "accepted" } });
    expect((await register({ apiOrigin: second.origin, token: first.token })).status).toBe(422);
    expect((await pause(false)).status).toBe(409);
    expect(first.service.store.agents()).toMatchObject([{ id: "first", manuallyPaused: true }]);
    expect((await read(oldId)).status).toBe(409);
    expect(saved.host(hostId)).toMatchObject({ instanceId: oldId, apiOrigin: first.origin });
    expect((await register({ apiOrigin: first.origin, token: first.token })).ok).toBe(true);
    expect((await register({ apiOrigin: second.origin, token: second.token })).status).toBe(409);
    expect(primary.service.remotes.state(hostId)).toMatchObject({
      phase: "unknown",
      candidateInstanceId: second.service.instanceId,
    });
    expect((await read(oldId)).status).toBe(409);
    expect((await register({ apiOrigin: second.origin, token: second.token, confirmInstanceId: oldId })).status).toBe(
      409,
    );
    expect(
      (await register({ apiOrigin: second.origin, token: second.token, confirmInstanceId: second.service.instanceId }))
        .ok,
    ).toBe(true);
    expect(await (await read(second.service.instanceId)).json()).toMatchObject({
      snapshot: { agents: [{ id: "second" }] },
    });
    expect(
      (
        await fetch(primary.origin + `/remote-hosts/${hostId}/disconnect`, {
          method: "POST",
          headers: { authorization: headers.authorization },
        })
      ).ok,
    ).toBe(true);
    expect((await read(second.service.instanceId)).status).toBe(409);
    expect(
      (await fetch(second.origin + "/connection/identity", { headers: { authorization: `Bearer ${second.token}` } }))
        .ok,
    ).toBe(true);
    const removed = await fetch(primary.origin + `/remote-hosts/${hostId}/registration`, {
      method: "DELETE",
      headers: { authorization: headers.authorization },
    });
    expect(await removed.json()).toEqual({ removed: true });
    expect(await inventory()).toEqual([]);
    const reopened = new RemoteHostService(join(primary.directory, "remotes"));
    expect(reopened.list()).toEqual([]);
    expect(reopened.history(hostId, oldId)).toMatchObject({
      sources: [{ hostId, removedAt: expect.any(String) }],
      records: [
        {
          instanceId: oldId,
          observedAt: expect.any(String),
          projects: [{ id: "known-project", name: "Known Worker project" }],
          conversations: [{ id: "known-conversation", title: "Known Worker conversation", projectId: "known-project" }],
        },
      ],
    });
    expect(reopened.history(hostId, second.service.instanceId).records).toMatchObject([
      { instanceId: second.service.instanceId },
    ]);
    expect((await pause(false)).status).toBe(404);
    expect((await register({ apiOrigin: second.origin, token: second.token })).status).toBe(409);
    expect(
      (await fetch(second.origin + "/connection/identity", { headers: { authorization: `Bearer ${second.token}` } }))
        .ok,
    ).toBe(true);
    const publicAndStored =
      JSON.stringify(await inventory()) + (await readFile(join(primary.directory, "remotes", "hosts.json"), "utf8"));
    for (const { token } of [primary, first, second]) expect(publicAndStored.includes(token)).toBe(false);
  } finally {
    for (const close of fixtures.reverse()) await close();
    await rm(root, { recursive: true, force: true });
  }
});
