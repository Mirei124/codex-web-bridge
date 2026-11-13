import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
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
  return { root, cwd, service, app };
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
