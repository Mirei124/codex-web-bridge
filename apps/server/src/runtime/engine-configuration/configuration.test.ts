import { mkdtemp, writeFile, readFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { EngineConfigurationService } from "./service.js";
import { parseNativeCodex } from "./parse.js";
const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});
const config =
  'model="fixture-model"\nmodel_provider="fixture"\n[model_providers.fixture]\nname="Fixture"\nbase_url="http://127.0.0.1:4567/v1"\nwire_api="responses"\nenv_key="FIXTURE_KEY"\n';
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "cwb-config-"));
  directories.push(root);
  const configPath = join(root, "native.toml"),
    directory = join(root, "owned");
  await writeFile(configPath, config);
  const environment: Record<string, string> = { FIXTURE_KEY: "fixture-secret-never-public" };
  let now = 0;
  const service = new EngineConfigurationService(
    directory,
    () => environment,
    () => now,
  );
  return {
    root,
    directory,
    configPath,
    environment,
    service,
    source: { configPath },
    setTime: (value: number) => {
      now = value;
    },
  };
}
it("explicitly confirms a private snapshot, survives restart and never rereads its native source afterwards", async () => {
  const { service, source, directory, environment, configPath } = await setup();
  expect(service.store.list()).toEqual([]);
  const preview = service.previewNativeImport(source);
  expect(preview).toMatchObject({
    supported: true,
    authentication: "api-key",
    endpointOrigin: "http://127.0.0.1:4567",
  });
  expect(JSON.stringify(preview)).not.toContain(environment.FIXTURE_KEY);
  const saved = service.confirmNativeImport(preview.id);
  expect(JSON.stringify(saved)).not.toContain(environment.FIXTURE_KEY);
  expect(await readFile(configPath, "utf8")).toBe(config);
  await writeFile(configPath, "not a valid native document");
  environment.FIXTURE_KEY = "new-external-value";
  const restarted = new EngineConfigurationService(directory, () => {
    throw new Error("must not read native environment");
  });
  expect(restarted.store.list()).toEqual([saved]);
  expect(restarted.confirmNativeImport(preview.id)).toEqual(saved);
  expect(restarted.store.resolve(saved.id, saved.revision).authentication).toEqual({
    kind: "api-key",
    key: "fixture-secret-never-public",
  });
  if (process.platform !== "win32") {
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, "codex-configurations.json"))).mode & 0o777).toBe(0o600);
  }
});
it("requires re-preview after credential/source changes or expiration, without persisting a partial import", async () => {
  const { service, source, environment, configPath, setTime } = await setup();
  const first = service.previewNativeImport(source);
  environment.FIXTURE_KEY = "changed";
  expect(() => service.confirmNativeImport(first.id)).toThrow("已变化");
  const second = service.previewNativeImport(source);
  await writeFile(configPath, config.replace("fixture-model", "other-model"));
  expect(() => service.confirmNativeImport(second.id)).toThrow("已变化");
  const third = service.previewNativeImport(source);
  setTime(5 * 60_000);
  expect(() => service.confirmNativeImport(third.id)).toThrow("已过期");
  expect(service.store.list()).toEqual([]);
});
it("rejects unsupported connection semantics rather than importing a different route or credential", () => {
  for (const text of [
    'openai_base_url="http://127.0.0.1:9999/v1"\nmodel="fixture"',
    'model="fixture"\nmodel_providers=42',
    config.replace('base_url="http://127.0.0.1:4567/v1"', "base_url=42"),
    config + "requires_openai_auth=true\n",
    config
      .replace('model_provider="fixture"', 'model_provider="openai"')
      .replace("[model_providers.fixture]", "[model_providers.openai]"),
    'profile="work"\n' + config,
    'model_catalog_json="private-path"\n' + config,
  ])
    expect(parseNativeCodex(text, undefined, { FIXTURE_KEY: "key" }).preview.supported).toBe(false);
  expect(parseNativeCodex(config, undefined, { FIXTURE_KEY: "   " }).preview).toMatchObject({
    supported: false,
    authentication: "missing",
  });
  expect(parseNativeCodex('model="fixture"', '{"tokens":{"access_token":"oauth-secret"}}', {}).preview).toMatchObject({
    supported: false,
    authentication: "unsupported",
  });
  expect(
    parseNativeCodex('model="fixture"\ncli_auth_credentials_store="keyring"', '{"OPENAI_API_KEY":"key"}', {}).preview,
  ).toMatchObject({ supported: false, authentication: "unsupported" });
  expect(parseNativeCodex('model="fixture"', '{"OPENAI_API_KEY":"api-secret"}', {}).preview).toMatchObject({
    supported: true,
    authentication: "api-key",
  });
});
it("excludes tool/policy configuration explicitly and sanitizes parser errors, URLs and credential-bearing metadata", () => {
  const parsed = parseNativeCodex(
    'approval_policy="never"\n' + config + '\n[mcp_servers.unapproved]\ncommand="secret-command"',
    undefined,
    { FIXTURE_KEY: "private-key" },
  );
  expect(parsed.preview.supported).toBe(true);
  expect(parsed.preview.exclusions.length).toBeGreaterThan(0);
  expect(JSON.stringify(parsed.value)).not.toContain("secret-command");
  for (const text of ['key="unclosed-private-key', '__proto__.secret="private-key"']) {
    try {
      parseNativeCodex(text, undefined, {});
      throw new Error("expected parsing rejection");
    } catch (error) {
      expect(String(error)).not.toContain("private-key");
    }
  }
  const hidden = parseNativeCodex(config.replace("fixture-model", "private-key"), undefined, {
    FIXTURE_KEY: "private-key",
  });
  expect(hidden.preview.supported).toBe(false);
  expect(JSON.stringify(hidden.preview)).not.toContain("private-key");
  const url = parseNativeCodex(
    config.replace("http://127.0.0.1:4567/v1", "https://user:private-key@example.com/v1?key=private-key"),
    undefined,
    { FIXTURE_KEY: "private-key" },
  );
  expect(url.preview.endpointOrigin).toBeUndefined();
  expect(JSON.stringify(url.preview)).not.toContain("private-key");
  for (const hostname of ["PrivateKey.example", "%50rivateKey.example"]) {
    const host = parseNativeCodex(config.replace("http://127.0.0.1:4567/v1", `https://${hostname}/v1`), undefined, {
      FIXTURE_KEY: "PrivateKey",
    });
    expect(host.preview).toMatchObject({ supported: false, endpointOrigin: undefined });
    expect(JSON.stringify(host.preview)).not.toMatch(/privatekey/i);
  }
  const inline = parseNativeCodex(
    config.replace('env_key="FIXTURE_KEY"', 'experimental_bearer_token="InlineFixtureBearer"'),
    undefined,
    {},
  );
  expect(inline.preview).toMatchObject({ supported: true, authentication: "bearer" });
  expect(JSON.stringify(inline.preview)).not.toContain("InlineFixtureBearer");
});
it("fails closed on malformed private revisions or receipts without returning their values", async () => {
  const { service, source, directory } = await setup(),
    preview = service.previewNativeImport(source);
  service.confirmNativeImport(preview.id);
  const path = join(directory, "codex-configurations.json"),
    original = JSON.parse(await readFile(path, "utf8"));
  for (const change of [
    (value: typeof original) => {
      value.configurations[0].model = "private-secret-in-corrupt-file\n";
    },
    (value: typeof original) => {
      value.configurations[0].authentication.kind = "oauth-unimplemented";
    },
    (value: typeof original) => {
      value.receipts[preview.id].id = "missing-private-profile";
    },
    (value: typeof original) => {
      value.configurations[0].reasoningEffort = ["high"];
    },
  ]) {
    const altered = structuredClone(original);
    change(altered);
    await writeFile(path, JSON.stringify(altered), { mode: 0o600 });
    try {
      service.store.list();
      throw new Error("expected private file rejection");
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 422 });
      expect(String(error)).not.toContain("private-secret");
    }
  }
});

it("versions owned edits with optimistic concurrency and preserves in-flight credential revisions", async () => {
  const { service } = await setup();
  const input = {
    id: randomUUID(),
    name: "Managed",
    model: "fixture-model",
    baseUrl: "http://127.0.0.1:4567/v1",
    authentication: { kind: "api-key" as const, key: "old-private-key" },
  };
  const created = service.create(input);
  expect(service.create({ ...input })).toEqual(created);
  const updated = service.update(created.id, {
    expectedRevision: 1,
    name: "Changed",
    model: "new-model",
    baseUrl: input.baseUrl,
    authentication: { kind: "api-key", key: "new-private-key" },
  });
  expect(updated.revision).toBe(2);
  expect(service.store.resolve(created.id, 1).authentication).toEqual(input.authentication);
  expect(service.store.resolve(created.id, 2).authentication).toEqual({ kind: "api-key", key: "new-private-key" });
  expect(() =>
    service.update(created.id, { expectedRevision: 1, name: "stale", model: "stale-model", baseUrl: input.baseUrl }),
  ).toThrow("已变化");
  expect(JSON.stringify(service.list())).not.toMatch(/old-private-key|new-private-key/);
  const modelOnly = service.update(created.id, { expectedRevision: 2, name: "Model only", model: "third-model" });
  expect(service.store.resolve(created.id, modelOnly.revision)).toMatchObject({
    baseUrl: input.baseUrl,
    authentication: { kind: "api-key", key: "new-private-key" },
  });
});
it("requires a deletion guard, removes all private revisions and never recreates a deleted import", async () => {
  const { directory, source, environment } = await setup();
  let referenced = true;
  const service = new EngineConfigurationService(
    directory,
    () => environment,
    Date.now,
    () => {
      if (referenced) throw new Error("referenced");
    },
  );
  const preview = service.previewNativeImport(source),
    imported = service.confirmNativeImport(preview.id);
  expect(() => service.remove(imported.id)).toThrow("referenced");
  expect(service.list()).toHaveLength(1);
  referenced = false;
  service.remove(imported.id);
  service.remove(imported.id);
  expect(service.list()).toEqual([]);
  expect(await readFile(join(directory, "codex-configurations.json"), "utf8")).not.toContain(environment.FIXTURE_KEY);
  expect(() => service.confirmNativeImport(preview.id)).toThrow("已删除");
  expect(() =>
    service.create({
      id: imported.id,
      name: "Reused",
      model: "fixture",
      baseUrl: "http://127.0.0.1/v1",
      authentication: { kind: "none" },
    }),
  ).toThrow("已删除");
});

it("reads exact historical import receipts without confirming or rereading native sources, including deleted references", async () => {
  const f = await setup(),
    missing = randomUUID();
  expect(f.service.store.importReceipt(missing, "codex")).toEqual({
    previewId: missing,
    engine: "codex",
    state: "not_found",
  });
  const preview = f.service.previewNativeImport(f.source),
    before = await readFile(f.configPath, "utf8");
  expect(f.service.store.importReceipt(preview.id, "codex").state).toBe("not_found");
  expect(f.service.list()).toEqual([]);
  const confirmed = f.service.confirmNativeImport(preview.id);
  f.service.update(confirmed.id, { expectedRevision: 1, name: "Later name", model: "later-model" });
  await writeFile(f.configPath, "invalid new source must not be read");
  f.environment.FIXTURE_KEY = "changed native credential";
  const receipt = f.service.store.importReceipt(preview.id, "codex");
  expect(receipt).toMatchObject({
    state: "confirmed",
    reference: { id: confirmed.id, revision: 1 },
    configuration: { name: confirmed.name, model: confirmed.model, revision: 1 },
  });
  expect(JSON.stringify(receipt)).not.toContain("fixture-secret-never-public");
  expect(JSON.stringify(receipt)).not.toContain("/v1");
  expect(() => f.service.store.importReceipt(preview.id, "claude")).toThrow(/引擎/);
  expect(() => f.service.store.importReceipt(preview.id, "codex", randomUUID())).toThrow(/不属于/);
  f.service.remove(confirmed.id);
  expect(f.service.store.importReceipt(preview.id, "codex", confirmed.id)).toEqual({
    previewId: preview.id,
    engine: "codex",
    configurationId: confirmed.id,
    state: "deleted",
    reference: { id: confirmed.id, revision: 1 },
  });
  expect(() => f.service.store.importReceipt(preview.id, "claude")).toThrow(/引擎/);
  expect(f.service.list()).toEqual([]);
  expect(before).toBe(config);
});
it("exposes fixed GET receipt routes with strict targets and no mutation on unknown confirmation", async () => {
  const f = await setup(),
    { default: Fastify } = await import("fastify"),
    { registerEngineConfigurationApi } = await import("./api.js");
  const app = Fastify();
  app.setErrorHandler<Error & { statusCode?: number }>((error, _request, reply) =>
    reply.code(error.statusCode ?? 500).send({ message: error.message }),
  );
  registerEngineConfigurationApi(app, {
    engineConfigurations: f.service,
  } as unknown as import("../service.js").RuntimeService);
  try {
    const preview = f.service.previewNativeImport(f.source),
      url = `/engine-configurations/codex/import-receipts/${preview.id}`;
    expect((await app.inject({ url })).json()).toMatchObject({ state: "not_found" });
    expect(f.service.list()).toHaveLength(0);
    expect((await app.inject({ url: url + "?path=/arbitrary" })).statusCode).toBe(400);
    const confirmed = f.service.confirmNativeImport(preview.id);
    expect((await app.inject({ url })).json()).toMatchObject({
      state: "confirmed",
      reference: { id: confirmed.id, revision: 1 },
    });
    expect(
      (await app.inject({ url: `/engine-configurations/codex/${randomUUID()}/auth-import-receipts/${preview.id}` }))
        .statusCode,
    ).toBe(409);
    expect((await app.inject({ url: `/engine-configurations/claude/import-receipts/${preview.id}` })).statusCode).toBe(
      409,
    );
    f.service.remove(confirmed.id);
    expect((await app.inject({ url })).json()).toMatchObject({
      state: "deleted",
      reference: { id: confirmed.id, revision: 1 },
    });
    expect(f.service.list()).toEqual([]);
  } finally {
    await app.close();
  }
});
