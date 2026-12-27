import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-skill-api-")),
    sourceRoot = join(root, "source");
  await mkdir(sourceRoot);
  const markdown = "---\nname: fixture-skill\ndescription: Fixture\n---\nOriginal body\n";
  await writeFile(join(sourceRoot, "SKILL.md"), markdown);
  const store = new RuntimeStorage(join(root, "runtime.sqlite")),
    service = new RuntimeService({
      store,
      agentDataDirectory: join(root, "agents"),
      adapterFactory: () => ({
        id: "codex",
        capabilities: {
          changeDirectoryInSession: false,
          insertAtToolBoundary: false,
          releaseExecutionWhileWaiting: false,
        },
        start() {
          throw new Error("No model is allowed in source API tests");
        },
        respondApproval: async () => {},
        respondUserInput: async () => {},
      }),
    });
  const token = "local-skill-source-api-fixture-token-at-least-thirty-two",
    headers = { authorization: "Bearer " + token },
    app = buildRuntimeApi({ service, token });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers }),
    get = (url: string) => app.inject({ url, headers }),
    remove = (id: string) => app.inject({ method: "DELETE", url: "/resources/skills/" + id, headers });
  const postEmpty = (url: string) => app.inject({ method: "POST", url, headers });
  return { root, sourceRoot, markdown, service, post, postEmpty, get, remove };
}
it("previews native MCP through strict fixed HTTP routes and confirms once with a read-only receipt", async () => {
  const { root, service, post, postEmpty, get } = await setup(),
    path = join(root, "native.json");
  await writeFile(
    path,
    JSON.stringify({ mcpServers: { fixture: { command: "must-not-run", env: { KEY: "private-value" } } } }),
  );
  expect(
    (await post("/resources/mcp-imports/preview", { source: "claude", path, ignored: "private" })).statusCode,
  ).toBe(400);
  const preview = await post("/resources/mcp-imports/preview", { source: "claude", path });
  expect(preview.statusCode).toBe(200);
  expect(preview.body).not.toContain("private-value");
  const id = preview.json().id;
  expect(service.resources.store.list()).toEqual([]);
  expect((await get("/resources/mcp-imports")).json()).toEqual([]);
  expect((await get(`/resources/mcp-imports/${id}`)).json().state).toBe("not_found");
  expect((await post(`/resources/mcp-imports/${id}/confirm`, { ignored: true })).statusCode).toBe(400);
  expect((await postEmpty(`/resources/mcp-imports/${id}/confirm`)).json().state).toBe("confirmed");
  expect((await postEmpty(`/resources/mcp-imports/${id}/confirm`)).statusCode).toBe(409);
  expect((await get(`/resources/mcp-imports/${id}?ignored=1`)).statusCode).toBe(400);
  expect((await get(`/resources/mcp-imports/${id}`)).json().state).toBe("confirmed");
  expect(service.resources.store.list()).toHaveLength(1);
  expect((await get("/resources/mcp-imports")).json()).toEqual([
    expect.objectContaining({ id, state: "confirmed", source: "claude" }),
  ]);
  expect((await get("/resources/mcp-imports?ignored=1")).statusCode).toBe(400);
});
it("exposes only fixed native-discovery metadata and rejects extra read parameters", async () => {
  const { get } = await setup();
  const response = await get("/resources/native-discovery");
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ initialized: false, sources: [], items: [] });
  expect((await get("/resources/native-discovery?path=/untrusted")).statusCode).toBe(400);
});
it("registers a reference, reads external updates without cached fallback and keeps missing sources browsable and repairable", async () => {
  const { root, sourceRoot, markdown, service, post, get, remove } = await setup(),
    id = randomUUID(),
    body = { id, name: "Skill label", sourceRoot };
  expect((await post("/resources/skills", body)).statusCode).toBe(200);
  expect((await post("/resources/skills", body)).statusCode).toBe(200);
  const initial = (await get(`/resources/skills/${id}/source`)).json();
  expect(initial.markdown).toBe(markdown);
  expect(await readFile(join(sourceRoot, "SKILL.md"), "utf8")).toBe(markdown);
  await writeFile(join(sourceRoot, "SKILL.md"), markdown.replace("Original body", "External update"));
  const updated = (await get(`/resources/skills/${id}/source`)).json();
  expect(updated.hash).not.toBe(initial.hash);
  expect(updated.markdown).toContain("External update");
  await rm(sourceRoot, { recursive: true });
  expect((await get(`/resources/skills/${id}/source`)).statusCode).toBe(422);
  expect((await get("/resources/skills")).json()).toMatchObject([{ id, sourceRoot }]);
  const replacement = join(root, "replacement");
  await mkdir(replacement);
  await writeFile(join(replacement, "SKILL.md"), markdown);
  expect(
    (await post(`/resources/skills/${id}/edit`, { expectedRevision: 1, name: "Repaired", sourceRoot: replacement }))
      .statusCode,
  ).toBe(200);
  expect(
    (await post(`/resources/skills/${id}/edit`, { expectedRevision: 1, name: "Stale", sourceRoot })).statusCode,
  ).toBe(409);
  expect(service.resources.skills.resolve(id).sourceRoot).toBe(replacement);
  expect((await remove(id)).statusCode).toBe(200);
  expect((await remove(id)).statusCode).toBe(200);
  expect((await post("/resources/skills", body)).statusCode).toBe(410);
});
it("shares resource identity across kinds, rejects unknown fields and requires explicit Agent selection", async () => {
  const { sourceRoot, service, post, get, remove } = await setup(),
    id = randomUUID();
  service.createAgent({ id: "a", engine: "codex" });
  await post("/resources/skills", { id, name: "Skill", sourceRoot });
  expect((await post("/resources/mcp", { id, name: "MCP", transport: "stdio", command: "node" })).statusCode).toBe(409);
  await remove(id);
  expect((await post("/resources/mcp", { id, name: "MCP", transport: "stdio", command: "node" })).statusCode).toBe(409);
  const other = randomUUID();
  await post("/resources/mcp", { id: other, name: "MCP", transport: "stdio", command: "node" });
  expect((await post("/resources/skills", { id: other, name: "Skill", sourceRoot })).statusCode).toBe(409);
  const selectable = randomUUID();
  await post("/resources/skills", { id: selectable, name: "Selected", sourceRoot });
  expect((await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [selectable] })).statusCode).toBe(200);
  expect((await get("/agents/a/resources")).json()).toMatchObject({ revision: 1, resourceIds: [selectable] });
  expect(
    (await post("/resources/skills", { id: randomUUID(), name: "Unsafe", sourceRoot, hooks: {} })).statusCode,
  ).toBe(400);
});
it("checks confirmed Skill removal impact and unbinds every confirmed Agent without deleting the source", async () => {
  const { sourceRoot, markdown, service, post, get, remove } = await setup();
  const id = randomUUID();
  for (const agent of ["a", "b"]) service.createAgent({ id: agent, engine: "codex" });
  await post("/resources/skills", { id, name: "Shared", sourceRoot });
  for (const agent of ["a", "b"])
    expect((await post(`/agents/${agent}/resources`, { expectedRevision: 0, resourceIds: [id] })).statusCode).toBe(200);
  expect((await remove(id)).statusCode).toBe(409);
  const changed = await post(`/resources/skills/${id}/remove`, { agentIds: ["a"] });
  expect(changed.statusCode, changed.body).toBe(409);
  expect((await get("/agents/a/resources")).json()).toMatchObject({ revision: 1, resourceIds: [id] });
  expect((await post(`/resources/skills/${id}/remove`, { agentIds: ["a", "b"] })).statusCode).toBe(200);
  for (const agent of ["a", "b"])
    expect((await get(`/agents/${agent}/resources`)).json()).toMatchObject({ revision: 2, resourceIds: [] });
  expect((await post(`/resources/skills/${id}/remove`, { agentIds: ["a", "b"] })).statusCode).toBe(200);
  expect((await get("/resources/skills")).json()).toEqual([]);
  expect(await readFile(join(sourceRoot, "SKILL.md"), "utf8")).toBe(markdown);
});
it("keeps native source removed until an explicit restore through HTTP", async () => {
  const { root, postEmpty, service, get, remove } = await setup();
  const sourceRoot = join(root, ".agents", "skills", "fixture");
  await mkdir(sourceRoot, { recursive: true });
  await writeFile(join(sourceRoot, "SKILL.md"), "---\nname: fixture\ndescription: Native fixture\n---\nBody\n");
  service.resources.initializeNative(root, {});
  const [original] = (await get("/resources/skills")).json();
  expect((await remove(original.id)).statusCode).toBe(200);
  expect((await get("/resources/native-discovery")).json().items).toContainEqual(
    expect.objectContaining({ id: original.id, outcome: "ignored" }),
  );
  expect((await postEmpty(`/resources/native-discovery/skills/${original.id}/restore`)).statusCode).toBe(200);
  const [restored] = (await get("/resources/skills")).json();
  expect(restored.sourceRoot).toBe(sourceRoot);
  expect(restored.id).not.toBe(original.id);
});

it("reconciles Agent bindings at initialization after the Skill tombstone was published before SQLite committed", async () => {
  const { root, sourceRoot, service, get, post } = await setup();
  const id = randomUUID();
  service.createAgent({ id: "a", engine: "codex" });
  await post("/resources/skills", { id, name: "Skill", sourceRoot });
  expect((await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [id] })).statusCode).toBe(200);
  service.resources.skills.remove(id, () => {});
  service.resources.initializeNative(root, {});
  expect((await get("/agents/a/resources")).json()).toMatchObject({ revision: 2, resourceIds: [] });
  service.resources.initializeNative(root, {});
  expect((await get("/agents/a/resources")).json()).toMatchObject({ revision: 2, resourceIds: [] });
});

it("skips a same-name MCP in pasted JSON and preserves original registration on edits and receipt reads", async () => {
  const { post, get, postEmpty } = await setup();
  const original = { id: randomUUID(), name: "Shared", transport: "stdio", command: "original-must-not-run" };
  expect((await post("/resources/mcp", original)).statusCode).toBe(200);
  expect((await post("/resources/mcp", { ...original, id: randomUUID(), name: " shared " })).statusCode).toBe(409);
  const json = JSON.stringify({
    mcpServers: {
      SHARED: { command: "replacement-must-not-run" },
      second: { command: "private-command", env: { KEY: "private-pasted-secret" } },
      third: { url: "https://example.test/private-path", headers: { Authorization: "private-token" } },
    },
  });
  const preview = await post("/resources/mcp-imports/preview", { source: "json", json });
  expect(preview.statusCode, preview.body).toBe(200);
  expect(preview.json().items.map((item: { supported: boolean }) => item.supported)).toEqual([false, true, true]);
  expect(preview.json().items[0].reason).toBe("name-conflict");
  expect(preview.body).not.toMatch(/private-pasted-secret|private-command|private-path|private-token/);
  expect((await get("/resources/mcp")).json()).toHaveLength(1);
  const previewId = preview.json().id;
  const confirmed = await postEmpty(`/resources/mcp-imports/${previewId}/confirm`);
  expect(confirmed.json()).toMatchObject({ state: "confirmed", skippedNameConflicts: 1 });
  expect(confirmed.json().resources.map((item: { name: string }) => item.name)).toEqual(["second", "third"]);
  expect((await get(`/resources/mcp-imports/${previewId}`)).json()).toEqual(confirmed.json());
  const [second] = confirmed.json().resources;
  expect((await post(`/resources/mcp/${second.id}/edit`, { expectedRevision: 1, name: "SHARED" })).statusCode).toBe(
    409,
  );
  expect(
    (await post(`/resources/mcp/${original.id}/edit`, { expectedRevision: 1, name: "Shared", env: { KEY: "updated" } }))
      .statusCode,
  ).toBe(200);
  expect((await postEmpty(`/resources/mcp-imports/${previewId}/confirm`)).statusCode).toBe(409);
});

it("lists stored MCP metadata, unbinds confirmed Agents and restores removed native MCP through import", async () => {
  const { root, get, post, postEmpty, service } = await setup();
  const source = join(root, ".claude.json");
  const content = JSON.stringify({
    mcpServers: {
      fixture: {
        type: "http",
        url: "https://example.test/private-mcp",
        description: "Fixture description",
        headers: { Authorization: "Bearer private-token" },
      },
    },
  });
  await writeFile(source, content);
  service.createAgent({ id: "a", engine: "codex" });
  service.resources.initializeNative(root, {});
  const [original] = (await get("/resources/mcp")).json();
  expect(original).toMatchObject({
    description: "Fixture description",
    transport: "http",
    endpointOrigin: "https://example.test",
  });
  const details = await get(`/resources/mcp/${original.id}/details`);
  expect(details.json()).toMatchObject({ id: original.id, revision: 1, transport: "http" });
  expect(details.body).not.toMatch(/private-mcp|private-token/);
  expect(details.json().lastTest).toBeUndefined();
  expect((await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [original.id] })).statusCode).toBe(200);
  expect((await post(`/resources/mcp/${original.id}/remove`, { agentIds: [] })).statusCode).toBe(409);
  expect((await post(`/resources/mcp/${original.id}/remove`, { agentIds: ["a"] })).statusCode).toBe(200);
  expect((await get("/agents/a/resources")).json()).toMatchObject({ revision: 2, resourceIds: [] });
  expect((await get("/resources/native-discovery")).json().items).toContainEqual(
    expect.objectContaining({ id: original.id, outcome: "ignored" }),
  );
  const preview = (await post("/resources/mcp-imports/preview", { source: "claude", path: source })).json();
  const confirmed = (await postEmpty(`/resources/mcp-imports/${preview.id}/confirm`)).json();
  expect(confirmed.resources).toMatchObject([{ name: original.name, description: "Fixture description" }]);
  expect(confirmed.resources[0].id).not.toBe(original.id);
  expect(await readFile(source, "utf8")).toBe(content);
});
