import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
import { configureFixtureAgent } from "../engine-configuration/test-fixture.js";
import { WorkspaceService } from "./service.js";
const headers = { authorization: "Bearer workspace-api-token-at-least-thirty-two" };
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-workspace-api-")),
    cwd = join(root, "cwd");
  await mkdir(cwd);
  await writeFile(join(cwd, "hello"), "Hello");
  const store = new RuntimeStorage(join(root, "runtime.sqlite")),
    service = new RuntimeService({ store, executable: process.execPath, agentDataDirectory: join(root, "agents") });
  service.createAgent({ id: "a", engine: "codex" });
  service.createConversation({ id: "c", agentId: "a", cwd });
  const app = buildRuntimeApi({ service, token: headers.authorization.slice(7) });
  cleanups.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, cwd, service, app, store };
}
describe("fixed workspace API", () => {
  it("requires authenticated conversation scope and rejects invalid/missing query values", async () => {
    const f = await setup();
    expect((await f.app.inject({ url: "/workspaces/c" })).statusCode).toBe(401);
    expect((await f.app.inject({ url: "/workspaces/missing", headers })).statusCode).toBe(404);
    const response = await f.app.inject({ url: "/workspaces/c", headers });
    expect(response.statusCode).toBe(200);
    const scope = response.json();
    expect((await f.app.inject({ url: "/workspaces/c?cwd=%2Fetc", headers })).statusCode).toBe(400);
    expect(
      (await f.app.inject({ url: `/workspaces/c/file?scopeId=${scope.scopeId}&path=hello&command=execute`, headers }))
        .statusCode,
    ).toBe(400);
    expect((await f.app.inject({ url: "/workspaces/c/file?path=hello", headers })).statusCode).toBe(400);
    expect(
      (await f.app.inject({ url: `/workspaces/c/file?scopeId=${scope.scopeId}&path=hello`, headers })).json(),
    ).toMatchObject({ scope, kind: "text", text: "Hello" });
    expect(
      (await f.app.inject({ url: `/workspaces/c/file?scopeId=${scope.scopeId}&path=..%2Foutside`, headers }))
        .statusCode,
    ).toBe(400);
    expect(
      (await f.app.inject({ url: `/workspaces/c/git/commit?scopeId=${scope.scopeId}&commit=HEAD`, headers }))
        .statusCode,
    ).toBe(400);
    expect(
      (await f.app.inject({ url: `/workspaces/c/git/diff?scopeId=${scope.scopeId}&path=hello&kind=execute`, headers }))
        .statusCode,
    ).toBe(400);
    expect(
      (await f.app.inject({ url: `/workspaces/c/git/history?scopeId=${scope.scopeId}&offset=10001`, headers }))
        .statusCode,
    ).toBe(400);
  });
  it("searches nested names in the captured cwd and queues path text against a different same-device cwd", async () => {
    const f = await setup();
    const sibling = join(f.root, "sibling");
    await mkdir(join(f.cwd, "nested", "deeper"), { recursive: true });
    await mkdir(sibling);
    await writeFile(join(f.cwd, "nested/deeper/needle.md"), "private file body");
    await writeFile(join(sibling, "needle.md"), "sibling file");
    await symlink(sibling, join(f.cwd, "foreign"));
    f.service.createConversation({ id: "target", agentId: "a", cwd: sibling });
    configureFixtureAgent(f.service, "a");
    f.service.setAgentPaused("a", true);
    const source = (await f.app.inject({ url: "/workspaces/c", headers })).json();
    const receiver = (await f.app.inject({ url: "/workspaces/target", headers })).json();
    const search = (target: string, scopeId: string, query = "needle") =>
      f.app.inject({ url: `/workspaces/${target}/paths?scopeId=${scopeId}&query=${query}`, headers });
    const matches = await search("c", source.scopeId);
    expect(matches.statusCode).toBe(200);
    expect(matches.json()).toMatchObject({
      scope: source,
      entries: [{ path: "nested/deeper/needle.md", kind: "file" }],
      partial: false,
    });
    expect(matches.body).not.toContain("private file body");
    expect((await search("target", receiver.scopeId)).json().entries).toEqual([{ path: "needle.md", kind: "file" }]);
    expect((await search("target", source.scopeId)).statusCode).toBe(409);
    expect((await search("c", source.scopeId, "needle&root=/")).statusCode).toBe(400);
    expect((await search("c", source.scopeId, "")).json().entries).toEqual([
      { path: "hello", kind: "file" },
      { path: "nested", kind: "directory" },
    ]);
    const input = `请查看以下位置\n\n路径引用（执行设备上的绝对路径，按 JSON 字符串表示）\n- 目录 ${JSON.stringify(join(f.cwd, "nested"))}`;
    const sent = await f.app.inject({
      method: "POST",
      url: "/executions",
      headers,
      payload: { id: "path-reference", conversationId: "target", input },
    });
    expect(sent.statusCode).toBe(202);
    expect(sent.json()).toMatchObject({ id: "path-reference", conversationId: "target", input, status: "queued" });
    expect(f.store.executions().find((entry) => entry.id === "path-reference")?.input).toBe(input);
    expect(f.store.conversation("target")?.cwd).toBe(sibling);
  });
  it("fails an otherwise successful read if conversation scope changes while reading", async () => {
    const f = await setup(),
      other = join(f.root, "other");
    await mkdir(other);
    let reads = 0;
    const service = new WorkspaceService(() => [{ id: "c", agentId: "a", cwd: ++reads >= 4 ? other : f.cwd }]);
    cleanups.push(() => service.close());
    const scope = await service.scope("c");
    await expect(service.file("c", scope.scopeId, "hello")).rejects.toMatchObject({ statusCode: 409 });
  });
});
