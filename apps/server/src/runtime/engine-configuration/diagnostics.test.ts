import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { AuxiliaryIsolationRefused } from "@cwb/runtime-core";
import { RuntimeStorage } from "@cwb/storage/runtime";
import { EngineDiagnosticService } from "./diagnostics.js";
import { EngineConfigurationService } from "./service.js";
import { RuntimeService } from "../service.js";
import { buildRuntimeApi } from "../api.js";

const close: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of close.splice(0).reverse()) await cleanup();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-diagnostics-"));
  const store = new RuntimeStorage(join(root, "data.sqlite"));
  const configs = new EngineConfigurationService(join(root, "private"));
  close.push(async () => {
    store.close();
    await rm(root, { force: true, recursive: true });
  });
  const makeCli = async (name: string, version: string) => {
    const path = join(root, name);
    await writeFile(path, `#!/bin/sh\n[ "$1" = --version ] || exit 1\nprintf 'fixture ${version}\\n'\n`);
    await chmod(path, 0o700);
    return path;
  };
  return { root, store, configs, makeCli };
}

it("resolves a manual CLI path, uses it, and never reports a deleted saved path as available after restart", async () => {
  const { root, store, configs, makeCli } = await fixture();
  const startup = await makeCli("startup-codex", "1.2.3");
  const override = await makeCli("manual-codex", "4.5.6");
  const model = vi.fn();
  const changed = vi.fn();
  const factory = (explicit: readonly "codex"[] = []) =>
    new EngineDiagnosticService(store, configs, { codex: startup }, explicit, changed, () => {}, model);
  const current = factory();
  await current.inspectStartup();
  expect(current.read().programs[0]).toMatchObject({ available: true, path: startup, version: "1.2.3" });
  const result = await current.run({ kind: "program", engine: "codex", path: override });
  expect(result.programs[0]).toMatchObject({ available: true, path: override, version: "4.5.6" });
  expect(current.executable("codex")).toBe(override);
  expect(changed).toHaveBeenLastCalledWith("codex", override);
  expect(model).not.toHaveBeenCalled();
  expect(factory(["codex"]).executable("codex")).toBe(startup);
  await rm(override);
  const reopened = new RuntimeStorage(join(root, "data.sqlite"));
  close.push(async () => reopened.close());
  const restarted = new EngineDiagnosticService(reopened, configs, { codex: startup }, [], changed, () => {}, model);
  await restarted.inspectStartup();
  expect(restarted.read().programs[0]).toMatchObject({ available: false, path: override });
  expect(restarted.executable("codex")).toBeUndefined();
  expect((await restarted.run({ kind: "program", engine: "codex" })).programs[0]?.available).toBe(false);
  expect(model).not.toHaveBeenCalled();
});

it("records the actual selected revision, deduplicates paid checks, and fences an uncertain timeout", async () => {
  const { store, configs } = await fixture();
  const id = randomUUID();
  configs.create({
    id,
    name: "saved",
    model: "fixture-model",
    baseUrl: "https://provider.example/v1",
    authentication: { kind: "api-key", key: "fixture-never-public" },
  });
  const cancel = vi.fn(async () => {});
  const model = vi
    .fn()
    .mockReturnValueOnce({ completion: Promise.resolve({ output: "private-output" }), cancel })
    .mockReturnValueOnce({ completion: new Promise(() => {}), cancel })
    .mockImplementationOnce(() => ({ completion: Promise.reject(Error("provider-fixture-rejection")), cancel }));
  const service = new EngineDiagnosticService(
    store,
    configs,
    { codex: process.execPath },
    [],
    () => {},
    () => {},
    model,
    20,
  );
  close.push(() => service.close());
  const first = {
    kind: "model" as const,
    requestId: randomUUID(),
    configurationId: id,
    expectedRevision: 1,
    confirmPaid: true as const,
  };
  const result = await service.run(first);
  expect(result.modelChecks[0]).toMatchObject({ requestId: first.requestId, revision: 1, status: "running" });
  await vi.waitFor(() => expect(service.read().modelChecks[0]?.status).toBe("passed"));
  expect(model).toHaveBeenCalledWith(
    process.execPath,
    expect.objectContaining({ id, model: "fixture-model", revision: 1 }),
    expect.any(Array),
    expect.any(Function),
  );
  expect(JSON.stringify(service.read())).not.toMatch(/fixture-never-public|private-output/);
  await service.run(first);
  expect(model).toHaveBeenCalledOnce();
  configs.update(id, { expectedRevision: 1, name: "edited", model: "changed-model" });
  await expect(service.run({ ...first, requestId: randomUUID() })).rejects.toHaveProperty("statusCode", 409);
  expect(service.read().modelChecks[0]?.revision).toBe(1);
  await service.run({ ...first, requestId: randomUUID(), expectedRevision: 2 });
  await vi.waitFor(() => expect(service.read().modelChecks[0]).toMatchObject({ status: "unknown", revision: 2 }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(model).toHaveBeenCalledTimes(2);
  await service.run({ ...first, requestId: randomUUID(), expectedRevision: 2 });
  await vi.waitFor(() => expect(service.read().modelChecks[0]?.status).toBe("failed"));
  expect(JSON.stringify(service.read())).not.toContain("provider-fixture-rejection");
  const interrupted = {
    requestId: randomUUID(),
    configurationId: id,
    revision: 2,
    startedAt: "2026-11-25T00:00:00.000Z",
    status: "running" as const,
  };
  store.saveEngineModelCheck(interrupted);
  const recovered = new EngineDiagnosticService(
    store,
    configs,
    { codex: process.execPath },
    [],
    () => {},
    () => {},
    model,
  );
  expect(recovered.read().modelChecks[0]).toMatchObject({ requestId: interrupted.requestId, status: "unknown" });
  expect(model).toHaveBeenCalledTimes(3);
});

it("uses an explicitly configured executable for a normal native attempt without using the model check route", async () => {
  const { root, store } = await fixture();
  const executable = join(root, "configured-codex"),
    marker = join(root, "invoked");
  await writeFile(
    executable,
    `#!/bin/sh\nif [ "$1" = --version ]; then printf 'codex-cli 1.2.3\\n'; exit 0; fi\nprintf native-attempt > '${marker}'\nexit 1\n`,
  );
  await chmod(executable, 0o700);
  const service = new RuntimeService({ store, agentDataDirectory: join(root, "agents") });
  const token = "diagnostic-owned-service-test-secret-length";
  const app = buildRuntimeApi({ service, token });
  close.push(async () => {
    await service.stopOwnedExecutions();
    await app.close();
  });
  const post = (url: string, payload: object) =>
    app.inject({ method: "POST", url, payload, headers: { authorization: `Bearer ${token}` } });
  expect(service.engines().find(({ id }) => id === "codex")?.available).toBe(false);
  expect((await post("/engine-diagnostics", { kind: "program", engine: "codex", path: executable })).statusCode).toBe(
    200,
  );
  expect((await post("/engine-diagnostics", { kind: "program", engine: "codex", args: ["--help"] })).statusCode).toBe(
    400,
  );
  expect(service.engines().find(({ id }) => id === "codex")?.available).toBe(true);
  const profile = service.engineConfigurations.create({
    id: randomUUID(),
    name: "Fixture",
    model: "fixture-model",
    baseUrl: "http://127.0.0.1:1",
    authentication: { kind: "none" },
  });
  expect(
    (
      await post("/engine-diagnostics", {
        kind: "model",
        requestId: randomUUID(),
        configurationId: profile.id,
        expectedRevision: 1,
        confirmPaid: false,
      })
    ).statusCode,
  ).toBe(400);
  service.createAgent({ id: "a", engine: "codex" });
  service.setAgentConfiguration("a", profile.id);
  expect((await post("/conversations", { id: "c", agentId: "a", cwd: root })).statusCode).toBe(201);
  expect((await post("/executions", { id: "e", conversationId: "c", input: "fixed fixture" })).statusCode).toBe(202);
  await vi.waitFor(async () => expect(await readFile(marker, "utf8")).toBe("native-attempt"));
  await vi.waitFor(() => expect(store.execution("e")?.status).toBe("failed"));
  expect(service.engineDiagnostics.read().modelChecks).toEqual([]);
});

it("allows a new Codex version to reach the isolated model check", async () => {
  const { store, configs, makeCli } = await fixture();
  const executable = await makeCli("unverified-codex", "0.174.1");
  const id = randomUUID();
  configs.create({
    id,
    name: "unverified fixture",
    model: "fixture-model",
    baseUrl: "https://provider.example/v1",
    authentication: { kind: "api-key", key: "fixture-never-public" },
  });
  const model = vi.fn(() => ({ completion: Promise.resolve({ output: "OK" }), cancel: async () => {} }));
  const service = new EngineDiagnosticService(
    store,
    configs,
    { codex: executable },
    [],
    () => {},
    () => {},
    model,
  );
  close.push(() => service.close());
  await service.inspectStartup();
  await service.run({
    kind: "model",
    requestId: randomUUID(),
    configurationId: id,
    expectedRevision: 1,
    confirmPaid: true,
  });
  await vi.waitFor(() => expect(service.read().modelChecks[0]?.status).toBe("passed"));
  expect(model).toHaveBeenCalledOnce();
  model.mockImplementationOnce(() => ({
    completion: Promise.reject(new AuxiliaryIsolationRefused()),
    cancel: async () => {},
  }));
  const refused = randomUUID();
  await service.run({ kind: "model", requestId: refused, configurationId: id, expectedRevision: 1, confirmPaid: true });
  await vi.waitFor(() =>
    expect(service.read().modelChecks.find(({ requestId }) => requestId === refused)).toMatchObject({
      status: "failed",
      reason: "auxiliary-isolation-refused",
    }),
  );
});
