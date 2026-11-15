import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { mkdtemp, writeFile, readFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { serviceCommand, servicePaths, type Discovery } from "./service-daemon.js";
import { credentialFailure, readPrivateCredential } from "./private-credential.js";
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0).reverse()) await close();
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-crd-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const tokenFile = join(root, "token"),
    token = "private_only_stdout_token_123456789012345",
    paths = servicePaths(root);
  const discovery: Discovery = {
    protocolVersion: 1,
    role: "worker",
    instanceId: randomUUID(),
    pid: process.pid,
    address: "http://127.0.0.1:12345",
  };
  await writeFile(paths.discovery, JSON.stringify(discovery), { mode: 0o600 });
  await writeFile(tokenFile, token + "\n", { mode: 0o600 });
  const requests: Array<Record<string, unknown>> = [];
  let phase = "ready";
  const server = createServer((socket) =>
    socket.once("data", (chunk) => {
      requests.push(JSON.parse(chunk.toString()));
      socket.end(
        JSON.stringify({
          protocolVersion: 1,
          instanceId: discovery.instanceId,
          ok: true,
          status: { ...discovery, phase, healthy: true, cron: "running" },
        }) + "\n",
      );
    }),
  );
  await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
  await chmod(paths.socket, 0o600);
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const stdout = vi.spyOn(console, "info").mockImplementation(() => {});
  const args = [
    "credential-read",
    "--data-dir",
    root,
    "--role",
    "worker",
    "--instance-id",
    discovery.instanceId,
    "--token-file",
    tokenFile,
  ];
  return {
    root,
    paths,
    tokenFile,
    token,
    discovery,
    requests,
    stdout,
    args,
    setPhase(value: string) {
      phase = value;
    },
  };
}
it("emits only the private fixed receipt after two same-worker status checks, without touching files or lifecycle", async () => {
  const f = await fixture();
  const before = await readFile(f.paths.discovery),
    tokenBefore = await readFile(f.tokenFile);
  await serviceCommand(f.args);
  expect(JSON.parse(f.stdout.mock.calls[0]![0])).toEqual({
    protocolVersion: 1,
    operation: "credential-read",
    ok: true,
    role: "worker",
    instanceId: f.discovery.instanceId,
    token: f.token,
  });
  expect(f.requests).toHaveLength(2);
  expect(f.requests.every((request) => request.operation === "status")).toBe(true);
  expect(await readFile(f.paths.discovery)).toEqual(before);
  expect(await readFile(f.tokenFile)).toEqual(tokenBefore);
});
it("rejects invalid options, roles and identities before reading the token or sending control requests", async () => {
  const f = await fixture();
  await rm(f.tokenFile);
  for (const args of [
    [...f.args, "--unknown", "secret"],
    f.args.map((value) => (value === "worker" ? "primary" : value)),
    f.args.map((value) => (value === f.discovery.instanceId ? randomUUID() : value)),
  ])
    await expect(serviceCommand(args)).rejects.toThrow(credentialFailure);
  expect(f.requests).toHaveLength(0);
  expect(f.stdout).not.toHaveBeenCalled();
});
it("does not emit a credential if the worker stops being ready after the read", async () => {
  const f = await fixture(),
    read = readPrivateCredential;
  vi.spyOn(await import("./private-credential.js"), "readPrivateCredential").mockImplementationOnce((path) => {
    const token = read(path);
    f.setPhase("stop_failed");
    return token;
  });
  await expect(serviceCommand(f.args)).rejects.toThrow(credentialFailure);
  expect(f.requests).toHaveLength(2);
  expect(f.stdout).not.toHaveBeenCalled();
});
it("does not emit a credential when the discovery instance changes after the bounded read", async () => {
  const f = await fixture(),
    read = readPrivateCredential;
  vi.spyOn(await import("./private-credential.js"), "readPrivateCredential").mockImplementationOnce((path) => {
    const token = read(path);
    writeFileSync(f.paths.discovery, JSON.stringify({ ...f.discovery, instanceId: randomUUID() }));
    return token;
  });
  await expect(serviceCommand(f.args)).rejects.toThrow(credentialFailure);
  expect(f.requests).toHaveLength(1);
  expect(f.stdout).not.toHaveBeenCalled();
});
