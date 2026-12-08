import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { afterEach, it, expect } from "vitest";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const operation of cleanup.splice(0).reverse()) await operation();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-claude-config-")),
    store = new RuntimeStorage(join(root, "runtime.sqlite"));
  const service = new RuntimeService({ store, executable: process.execPath, agentDataDirectory: join(root, "agents") });
  const token = "fixture-owned-runtime-token-with-sufficient-length",
    headers = { authorization: `Bearer ${token}` },
    app = buildRuntimeApi({ service, token });
  cleanup.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload, headers });
  return { root, store, service, app, headers, post };
}
it("Claude HTTP profiles preserve omitted private URL/key and reject cross-engine paths, bindings, effort and no-auth", async () => {
  const { post, app, headers, service } = await setup(),
    id = randomUUID(),
    key = "claude-fixture-private-key",
    baseUrl = "http://127.0.0.1:9911/proxy/anthropic";
  const created = await post("/engine-configurations/claude", {
    id,
    name: "Claude fixture",
    model: "claude-sonnet-4-6",
    baseUrl,
    authentication: { kind: "api-key", key },
  });
  expect(created.statusCode).toBe(201);
  expect(created.json()).toMatchObject({ engine: "claude", authentication: "api-key" });
  expect(created.body).not.toContain(key);
  const edited = await post(`/engine-configurations/claude/${id}`, {
    expectedRevision: 1,
    name: "Edited",
    model: "claude-opus-4-6",
  });
  expect(edited.statusCode).toBe(200);
  expect(service.engineConfigurations.store.resolve(id, 2)).toMatchObject({
    baseUrl,
    authentication: { kind: "api-key", key },
    model: "claude-opus-4-6",
  });
  expect(
    (await post(`/engine-configurations/codex/${id}`, { expectedRevision: 2, name: "wrong", model: "wrong" }))
      .statusCode,
  ).toBe(404);
  expect((await app.inject({ method: "DELETE", url: `/engine-configurations/codex/${id}`, headers })).statusCode).toBe(
    404,
  );
  expect(service.engineConfigurations.list()).toHaveLength(1);
  expect(
    (
      await post(`/engine-configurations/claude/${id}`, {
        expectedRevision: 2,
        name: "bad",
        model: "bad",
        reasoningEffort: "high",
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await post(`/engine-configurations/claude/${id}`, {
        expectedRevision: 2,
        name: "bad",
        model: "bad",
        authentication: { kind: "none" },
      })
    ).statusCode,
  ).toBe(400);
  await post("/agents", { id: "codex", engine: "codex" });
  expect((await post("/agents/codex/engine-configuration", { configurationId: id })).statusCode).toBe(409);
  expect(() =>
    service.engineConfigurations.store.save(
      {
        ...service.engineConfigurations.store.resolve(id, 2),
        engine: "codex",
        authentication: { kind: "api-key", key },
        revision: 3,
      },
      2,
    ),
  ).toThrow("引擎不能更改");
  expect((await app.inject({ url: "/engine-configurations?engine=codex", headers })).json()).toEqual([]);
  expect((await app.inject({ url: "/engine-configurations?engine=claude", headers })).json()).toHaveLength(1);
  for (let count = 0; count < 2; count++)
    expect(
      (await app.inject({ method: "DELETE", url: `/engine-configurations/claude/${id}`, headers })).statusCode,
    ).toBe(200);
  expect((await app.inject({ method: "DELETE", url: `/engine-configurations/codex/${id}`, headers })).statusCode).toBe(
    404,
  );
});
it("explicit Claude settings import is read-only, confirms once, detects source changes and rejects unsupported credential routes", async () => {
  const { post, root, service } = await setup(),
    path = join(root, "settings.json"),
    key = "private-import-fixture-key";
  const source = JSON.stringify({
    model: "claude-sonnet-4-6",
    env: { ANTHROPIC_API_KEY: key, ANTHROPIC_BASE_URL: "http://127.0.0.1:9912/anthropic" },
    hooks: { SessionStart: [{ command: "never execute" }] },
  });
  await writeFile(path, source);
  const preview = await post("/engine-configurations/claude/import-preview", { configPath: path });
  expect(preview.statusCode).toBe(200);
  expect(preview.json()).toMatchObject({ supported: true, authentication: "api-key" });
  expect(preview.body).not.toContain(key);
  expect(preview.json().exclusions).not.toEqual([]);
  await writeFile(path, source + " ");
  expect(
    (await post("/engine-configurations/claude/import-confirm", { previewId: preview.json().id })).statusCode,
  ).toBe(409);
  const next = (await post("/engine-configurations/claude/import-preview", { configPath: path })).json();
  expect((await post("/engine-configurations/codex/import-confirm", { previewId: next.id })).statusCode).toBe(409);
  const accepted = await post("/engine-configurations/claude/import-confirm", { previewId: next.id });
  expect(accepted.statusCode).toBe(200);
  expect((await post("/engine-configurations/claude/import-confirm", { previewId: next.id })).json()).toEqual(
    accepted.json(),
  );
  expect(await readFile(path, "utf8")).toBe(source + " ");
  await writeFile(
    path,
    JSON.stringify({
      model: "native-top-level-model",
      modelSettings: {},
      env: {
        ANTHROPIC_AUTH_TOKEN: "fixture-bearer",
        ANTHROPIC_MODEL: "claude-fable-5[1m]",
        ANTHROPIC_DEFAULT_FABLE_MODEL: "fable-model-alias",
        ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME: "private-haiku-name",
        CLAUDE_CODE_SUBAGENT_MODEL: "private-subagent-model",
      },
    }),
  );
  const bearer = await post("/engine-configurations/claude/import-preview", { configPath: path });
  expect(bearer.json()).toMatchObject({ supported: true, authentication: "bearer", model: "claude-fable-5[1m]" });
  expect(bearer.json().exclusions.join(" ")).toContain("每模型参数");
  expect(bearer.json().exclusions.join(" ")).toContain("CLAUDE_CODE_SUBAGENT_MODEL");
  expect(bearer.json().exclusions.join(" ")).toContain("顶层 model 不会导入");
  for (const value of ["fixture-bearer", "fable-model-alias", "private-haiku-name", "private-subagent-model"])
    expect(bearer.body).not.toContain(value);
  expect((await post("/engine-configurations/claude/import-confirm", { previewId: bearer.json().id })).statusCode).toBe(
    200,
  );
  await writeFile(path, '{broken "secret":"do-not-display"');
  const invalid = await post("/engine-configurations/claude/import-preview", { configPath: path });
  expect(invalid.statusCode).toBe(400);
  expect(invalid.body).not.toContain("do-not-display");
  expect(service.engineConfigurations.list()).toHaveLength(2);
});
it("rejects a private vault whose revisions silently change engine", async () => {
  const { post, root, service } = await setup(),
    id = randomUUID();
  await post("/engine-configurations/claude", {
    id,
    name: "fixture",
    model: "claude-sonnet-4-6",
    baseUrl: "http://127.0.0.1:1",
    authentication: { kind: "api-key", key: "fixture-key" },
  });
  const path = join(root, "engine-configuration", "codex-configurations.json"),
    document = JSON.parse(await readFile(path, "utf8"));
  document.configurations.push({ ...document.configurations[0], engine: "codex", revision: 2 });
  await writeFile(path, JSON.stringify(document), { mode: 0o600 });
  expect(() => service.engineConfigurations.list()).toThrow("无法安全读取");
});
