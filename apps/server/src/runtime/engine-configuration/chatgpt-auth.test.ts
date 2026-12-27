import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { EngineConfigurationService } from "./service.js";
import { readChatgptAuthentication, chatgptEndpoint } from "./chatgpt-auth.js";
import { parseNativeCodex } from "./parse.js";
import { prepareOwnedHome, redact, ownedEnvironment } from "./launch.js";
const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true });
});
const token = (claims: object) =>
  Buffer.from("{}").toString("base64url") +
  "." +
  Buffer.from(JSON.stringify(claims)).toString("base64url") +
  ".signature";
const auth = (exp = Math.floor(Date.now() / 1000) + 3600, accountId = "account-one") =>
  JSON.stringify({
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      access_token: token({
        exp,
        "https://api.openai.com/auth": { chatgpt_account_id: accountId, chatgpt_plan_type: "plus" },
      }),
      id_token: token({ "https://api.openai.com/auth": { chatgpt_account_id: accountId } }),
      refresh_token: "must-never-be-copied-refresh",
      account_id: accountId,
    },
    last_refresh: "not-used",
  });
it("accepts current official native login metadata without importing refresh authority or login ownership", () => {
  const source = JSON.parse(auth());
  source.tokens.oauth_provenance = { issuer: "https://auth.openai.com", client_id: "fixture-client" };
  source.tokens.login_owner_id = "fixture-login-owner";
  const parsed = parseNativeCodex(
    'model="gpt-fixture"\napprovals_reviewer="user"\nservice_tier="fast"\n[notice]\nhide=true\n[desktop]\nvalue=true\n[marketplaces]\nvalue=true',
    JSON.stringify(source),
    {},
  );
  expect(parsed.preview.supported).toBe(true);
  expect(parsed.preview.exclusions.join(" ")).toContain("approvals_reviewer");
  expect(JSON.stringify(parsed.value)).not.toMatch(/fixture-client|fixture-login-owner|oauth_provenance|refresh_token/);
  for (const metadata of [
    { issuer: "https://other.example", client_id: "fixture-client" },
    { issuer: "https://auth.openai.com", client_id: "fixture-client", unknown: true },
    { issuer: "https://auth.openai.com", client_id: 1 },
  ]) {
    source.tokens.oauth_provenance = metadata;
    expect(() => readChatgptAuthentication(JSON.stringify(source))).toThrow("来源或登录标识");
  }
  source.tokens.oauth_provenance = null;
  source.tokens.login_owner_id = {};
  expect(() => readChatgptAuthentication(JSON.stringify(source))).toThrow("来源或登录标识");
  source.tokens.login_owner_id = null;
  source.tokens.unknown = true;
  expect(() => readChatgptAuthentication(JSON.stringify(source))).toThrow("未支持字段");
});
it("imports only external access auth and keeps provider credentials off native files/environment/previews", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cwb-chatgpt-import-"));
  directories.push(dir);
  const configPath = join(dir, "config.toml"),
    authPath = join(dir, "auth.json");
  const source = auth();
  await writeFile(
    configPath,
    'model="gpt-fixture"\nmodel_reasoning_effort="high"\nmodel_context_window=100000\nmodel_auto_compact_token_limit=90000\n[tui]\nstatus_line=["model-name"]\n[shell_environment_policy]\ninclude_only=["PRIVATE_ENV"]',
  );
  await writeFile(authPath, source);
  const service = new EngineConfigurationService(join(dir, "app")),
    preview = service.previewNativeImport({ configPath, authPath });
  expect(preview).toMatchObject({ supported: true, authentication: "chatgpt", endpointOrigin: "https://chatgpt.com" });
  expect(preview.exclusions.join(" ")).toContain("model_context_window");
  const summary = service.confirmNativeImport(preview.id),
    profile = service.store.resolve(summary.id, 1);
  expect(summary).toMatchObject({ authentication: "chatgpt", needsReimport: false });
  expect(profile.baseUrl).toBe(chatgptEndpoint);
  expect(profile.authentication.kind).toBe("chatgpt");
  const persisted = await readFile(join(dir, "app/codex-configurations.json"), "utf8");
  expect(persisted).not.toContain("must-never-be-copied-refresh");
  expect(persisted).not.toContain("id_token");
  if (profile.engine !== "codex" || profile.authentication.kind !== "chatgpt") throw new Error("wrong auth");
  prepareOwnedHome(join(dir, "native"), profile);
  const native = await readFile(join(dir, "native/config.toml"), "utf8");
  expect(native).toContain("requires_openai_auth = true");
  expect(native).toContain('cli_auth_credentials_store = "ephemeral"');
  expect(native).toContain("apps = false");
  expect(native).not.toContain(profile.authentication.accessToken);
  expect(JSON.stringify(preview)).not.toContain(profile.authentication.accessToken);
  expect(JSON.stringify(summary)).not.toContain("account-one");
  expect(redact(profile.authentication.accessToken, profile)).toBe("[REDACTED]");
  vi.stubEnv("CWB_AUTH_LEAK", profile.authentication.accessToken);
  expect(ownedEnvironment(join(dir, "native"), profile).CWB_AUTH_LEAK).toBeUndefined();
  expect(ownedEnvironment(join(dir, "native"), profile).CWB_CODEX_API_KEY).toBeUndefined();
  expect(await readFile(authPath, "utf8")).toBe(source);
});
it("reauthenticates the same config with CAS and immutable old versions; a changed source requires a new preview", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cwb-chatgpt-update-"));
  directories.push(dir);
  const configPath = join(dir, "config.toml"),
    authPath = join(dir, "auth.json");
  await writeFile(configPath, 'model="gpt-fixture"');
  await writeFile(authPath, auth());
  const service = new EngineConfigurationService(join(dir, "app")),
    first = service.confirmNativeImport(service.previewNativeImport({ configPath, authPath }).id);
  service.store.invalidate(first.id, 1);
  expect(service.list()[0].needsReimport).toBe(true);
  await writeFile(authPath, auth(Math.floor(Date.now() / 1000) + 7200, "account-two"));
  const preview = service.previewChatgptAuth(first.id, 1, authPath);
  await writeFile(authPath, auth(Math.floor(Date.now() / 1000) + 7200, "account-three"));
  expect(() => service.confirmChatgptAuth(first.id, preview.id)).toThrow("变化");
  const current = service.previewChatgptAuth(first.id, 1, authPath),
    updated = service.confirmChatgptAuth(first.id, current.id);
  expect(updated).toMatchObject({ id: first.id, revision: 2, authentication: "chatgpt", needsReimport: false });
  expect(service.confirmChatgptAuth(first.id, current.id)).toEqual(updated);
  expect(service.store.invalidated(first.id, 1)).toBe(true);
  expect(service.store.resolve(first.id, 1).authentication).toMatchObject({ accountId: "account-one" });
  expect(service.store.resolve(first.id, 2).authentication).toMatchObject({ accountId: "account-three" });
  expect(() => service.previewChatgptAuth(first.id, 1, authPath)).toThrow("变化");
  service.store.remove(first.id);
  expect(service.list()).toEqual([]);
});
it("rejects expired/conflicting auth and custom routes without exposing token values; safely identifies unknown fields", () => {
  expect(() => readChatgptAuthentication(auth(1))).toThrow("重新登录");
  const conflicting = JSON.parse(auth());
  conflicting.tokens.account_id = "wrong";
  expect(() => readChatgptAuthentication(JSON.stringify(conflicting))).toThrow("一致");
  expect(
    parseNativeCodex(
      'model="gpt-fixture"\nmodel_provider="other"\n[model_providers.other]\nbase_url="https://third-party.invalid/v1"\nrequires_openai_auth=true',
      auth(),
      {},
    ).preview.supported,
  ).toBe(false);
  const preview = parseNativeCodex(
    'model="gpt-fixture"\nmodel_catalog_json="private-path"\n"secret-bearing-field-which-is-not-an-identifier"="private-value"',
    auth(),
    {},
  ).preview;
  expect(preview.supported).toBe(false);
  expect(preview.issues.join(" ")).toContain("model_catalog_json");
  expect(preview.issues.join(" ")).not.toContain("private-path");
  expect(preview.issues.join(" ")).not.toContain("secret-bearing-field");
});

it("does not clear a known invalid token through metadata edits or importing the same token", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cwb-chatgpt-invalid-"));
  directories.push(dir);
  const configPath = join(dir, "config.toml"),
    authPath = join(dir, "auth.json");
  await writeFile(configPath, 'model="gpt-fixture"');
  await writeFile(authPath, auth());
  const service = new EngineConfigurationService(join(dir, "app")),
    first = service.confirmNativeImport(service.previewNativeImport({ configPath, authPath }).id);
  service.store.invalidate(first.id, 1);
  expect(() => service.previewChatgptAuth(first.id, 1, authPath)).toThrow("重新登录");
  const edited = service.update(first.id, { expectedRevision: 1, name: "Renamed", model: "gpt-fixture" });
  expect(edited).toMatchObject({ revision: 2, needsReimport: true });
  const profile = service.store.resolve(first.id, 2);
  if (profile.authentication.kind !== "chatgpt") throw new Error("wrong auth");
  expect(service.store.invalidatedToken(profile.authentication.accessToken)).toBe(true);
  expect(() => service.previewChatgptAuth(first.id, 2, authPath)).toThrow("重新登录");
  service.store.invalidate(first.id, 2);
  expect(service.list()[0].needsReimport).toBe(true);
});

it("invalidates all already saved revisions sharing a token but preserves a separately imported fresh token", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cwb-chatgpt-concurrent-"));
  directories.push(dir);
  const configPath = join(dir, "config.toml"),
    authPath = join(dir, "auth.json");
  await writeFile(configPath, 'model="gpt-fixture"');
  await writeFile(authPath, auth());
  const service = new EngineConfigurationService(join(dir, "app")),
    first = service.confirmNativeImport(service.previewNativeImport({ configPath, authPath }).id);
  service.update(first.id, { expectedRevision: 1, name: "Renamed before old execution fails", model: "gpt-fixture" });
  service.store.invalidate(first.id, 1);
  expect(service.list()[0]).toMatchObject({ revision: 2, needsReimport: true });
  expect(service.store.invalidated(first.id, 2)).toBe(true);
  await writeFile(authPath, auth(Math.floor(Date.now() / 1000) + 7200));
  const fresh = service.confirmChatgptAuth(first.id, service.previewChatgptAuth(first.id, 2, authPath).id);
  expect(fresh.needsReimport).toBe(false);
  service.store.invalidate(first.id, 1);
  expect(service.list()[0]).toMatchObject({ revision: 3, needsReimport: false });
});

it("compacts legacy login versions while preserving original import receipts and invalidated tokens after deletion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cwb-chatgpt-compact-"));
  directories.push(dir);
  const configPath = join(dir, "config.toml"),
    authPath = join(dir, "auth.json"),
    directory = join(dir, "app");
  await writeFile(configPath, 'model="gpt-fixture"');
  const old = auth();
  await writeFile(authPath, old);
  const legacy = new EngineConfigurationService(directory);
  const request = legacy.previewNativeImport({ configPath, authPath }).id;
  const first = legacy.confirmNativeImport(request);
  const discarded = readChatgptAuthentication(old).accessToken;
  legacy.store.invalidate(first.id, 1);
  const next = auth(Math.floor(Date.now() / 1000) + 5000, "second-account");
  const latestToken = readChatgptAuthentication(next).accessToken;
  await writeFile(authPath, next);
  const relogin = legacy.previewChatgptAuth(first.id, 1, authPath).id;
  const latest = legacy.confirmChatgptAuth(first.id, relogin);

  const service = new EngineConfigurationService(directory, undefined, undefined, undefined, () => new Set());
  service.store.prune();
  expect(service.store.versions()).toEqual(new Set([`${first.id}:2`]));
  expect(service.list()).toEqual([latest]);
  expect(service.store.secretValues()).not.toContain(discarded);
  expect(service.store.invalidatedToken(discarded)).toBe(true);
  expect(service.store.importReceipt(request, "codex")).toMatchObject({
    state: "confirmed",
    reference: { id: first.id, revision: 1 },
    configuration: { id: first.id, revision: 1, needsReimport: true },
  });
  expect(service.confirmNativeImport(request)).toMatchObject({ id: first.id, revision: 1 });
  expect(service.confirmChatgptAuth(first.id, relogin)).toEqual(latest);

  service.store.invalidate(first.id, 2);
  service.remove(first.id);
  const restarted = new EngineConfigurationService(directory);
  expect(restarted.store.invalidatedToken(discarded)).toBe(true);
  expect(restarted.store.invalidatedToken(latestToken)).toBe(true);
  expect(restarted.store.importReceipt(request, "codex")).toMatchObject({ state: "deleted" });
  expect(() => restarted.confirmNativeImport(request)).toThrow("已删除");
  const saved = await readFile(join(directory, "codex-configurations.json"), "utf8");
  expect(saved).not.toContain(discarded);
  expect(saved).not.toContain(latestToken);
});
