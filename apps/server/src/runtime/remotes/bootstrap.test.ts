import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { EventEmitter } from "node:events";
import type { CommandStream, SshConnection } from "@cwb/remote-runtime";
import Fastify from "fastify";
import { bootstrapProbe, bootstrapScript } from "./bootstrap.js";
import { RemoteHostService } from "./service.js";
import { HostKeyError } from "./host-key.js";
import { registerRemoteApi } from "./api.js";
const roots: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
const wire = (...values: string[]) =>
  Buffer.from(["CWB_PROBE_V1", "Linux", "x86_64", "/synthetic/home", ...values, "DONE", ""].join("\0"));
function sshOutput(output: Buffer, stderr?: Buffer) {
  const stream = new EventEmitter() as CommandStream;
  stream.close = vi.fn();
  const destroyTransport = vi.fn();
  return {
    connect: vi.fn(async () => {}),
    stream: vi.fn(async () => {
      setTimeout(() => {
        if (stderr) stream.emit("stderr", stderr);
        stream.emit("data", output);
        stream.emit("close");
      }, 0);
      return stream;
    }),
    disconnect: vi.fn(async () => {}),
    destroyTransport,
  } as unknown as SshConnection;
}
it("finds original PATH executables before system fallbacks with a spaced HOME and never runs candidates", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-bootstrap-"));
  roots.push(root);
  const home = join(root, "home with spaces"),
    bin = join(root, "custom bin"),
    marker = join(root, "executed");
  await mkdir(home);
  await mkdir(bin);
  for (const name of ["node", "codex", "claude", "cwb-server", "uname"])
    await writeFile(join(bin, name), `#!/bin/sh\nprintf executed > '${marker}'\n`, { mode: 0o700 });
  const { stdout } = await promisify(execFile)("/bin/sh", ["-c", bootstrapScript], {
    env: { HOME: home, PATH: bin + ":/usr/bin:/bin" },
    encoding: "buffer",
    maxBuffer: 32768,
    timeout: 5000,
  });
  const result = await bootstrapProbe(sshOutput(stdout));
  expect(result).toMatchObject({
    platform: "Linux",
    architecture: "x86_64",
    supported: true,
    home,
    programs: {
      node: join(bin, "node"),
      codex: join(bin, "codex"),
      claude: join(bin, "claude"),
      server: join(bin, "cwb-server"),
    },
  });
  await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });
});
it("rejects malformed, oversized and incomplete responses without exposing their contents", async () => {
  for (const output of [
    Buffer.from("private-remote-output"),
    Buffer.alloc(32769, 65),
    wire("relative-node", "", "", ""),
    Buffer.from([0xff]),
  ])
    await expect(bootstrapProbe(sshOutput(output))).rejects.not.toThrow("private-remote-output");
  expect(await bootstrapProbe(sshOutput(wire("", "", "", "")))).toMatchObject({ programs: {} });
  await expect(bootstrapProbe(sshOutput(wire("", "", "", ""), Buffer.alloc(32769, 65)))).rejects.toMatchObject({
    statusCode: 502,
  });
});
it("bounds a stalled connection and destroys only the probe transport", async () => {
  vi.useFakeTimers();
  const destroyTransport = vi.fn();
  const pending = bootstrapProbe({
    connect: () => new Promise(() => {}),
    destroyTransport,
  } as unknown as SshConnection);
  const rejected = expect(pending).rejects.toMatchObject({ statusCode: 504 });
  await vi.advanceTimersByTimeAsync(15001);
  await rejected;
  expect(destroyTransport).toHaveBeenCalledOnce();
});
it("requires a single-use confirmed challenge through strict HTTP and never registers a host or preview password", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-bootstrap-manager-"));
  roots.push(root);
  const fingerprint = "SHA256:" + "a".repeat(43),
    verifier = vi.fn(async (_host: unknown, accept: boolean) => {
      if (!accept) throw new HostKeyError("HOST_KEY_UNKNOWN", "confirm", false, { fingerprint });
      return { fingerprint };
    });
  const sshFactory = vi.fn(() => sshOutput(wire("/custom/node", "", "", "/custom/cwb-server")));
  const manager = new RemoteHostService(root, { hostVerifier: verifier, sshFactory });
  const app = Fastify();
  app.setErrorHandler((error, _request, reply) =>
    reply
      .code((error as { statusCode?: number }).statusCode ?? 500)
      .send({ message: error instanceof Error ? error.message : "Invalid request" }),
  );
  registerRemoteApi(app, manager, randomUUID());
  const target = { hostname: "example.test", port: 22, username: "user", authentication: "password" };
  try {
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/remote-bootstrap/preview",
          payload: { ...target, password: "not-allowed" },
        })
      ).statusCode,
    ).toBe(400);
    const preview = await app.inject({ method: "POST", url: "/remote-bootstrap/preview", payload: target });
    expect(preview.statusCode).toBe(200);
    const challenge = preview.json();
    expect(manager.list()).toEqual([]);
    expect(sshFactory).not.toHaveBeenCalled();
    await expect(access(join(root, "known_hosts"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/remote-bootstrap/probe",
          payload: { ...challenge, expiresAt: undefined, fingerprint: "wrong" },
        })
      ).statusCode,
    ).toBe(409);
    const input = { challengeId: challenge.challengeId, fingerprint, password: "synthetic-password" };
    expect(
      (await app.inject({ method: "POST", url: "/remote-bootstrap/probe", payload: { ...input, extra: true } }))
        .statusCode,
    ).toBe(400);
    const result = await app.inject({ method: "POST", url: "/remote-bootstrap/probe", payload: input });
    expect(result.statusCode).toBe(200);
    expect(result.body).not.toContain("synthetic-password");
    expect(sshFactory).toHaveBeenCalledOnce();
    expect(manager.list()).toEqual([]);
    expect((await app.inject({ method: "POST", url: "/remote-bootstrap/probe", payload: input })).statusCode).toBe(409);
  } finally {
    await manager.sealAndStop();
    await app.close();
  }
});
