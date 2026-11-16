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
  return { root, sourceRoot, markdown, service, post, get, remove };
}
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
  await post("/resources/skills", { id, name: "Skill", sourceRoot });
  expect((await post("/resources/mcp", { id, name: "MCP", transport: "stdio", command: "node" })).statusCode).toBe(409);
  await remove(id);
  expect((await post("/resources/mcp", { id, name: "MCP", transport: "stdio", command: "node" })).statusCode).toBe(409);
  const other = randomUUID();
  await post("/resources/mcp", { id: other, name: "MCP", transport: "stdio", command: "node" });
  expect((await post("/resources/skills", { id: other, name: "Skill", sourceRoot })).statusCode).toBe(409);
  const selectable = randomUUID();
  await post("/resources/skills", { id: selectable, name: "Selected", sourceRoot });
  service.createAgent({ id: "a", engine: "codex" });
  expect((await post("/agents/a/resources", { expectedRevision: 0, resourceIds: [selectable] })).statusCode).toBe(200);
  expect((await get("/agents/a/resources")).json()).toMatchObject({ revision: 1, resourceIds: [selectable] });
  expect(
    (await post("/resources/skills", { id: randomUUID(), name: "Unsafe", sourceRoot, hooks: {} })).statusCode,
  ).toBe(400);
});
