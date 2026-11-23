import { it, expect } from "vitest";
import { createServer, request } from "node:http";
import { chmod, lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimeOptions, startRuntime } from "./bootstrap.js";
import {
  defaultServerConnectionPaths,
  readLocalServerDescriptor,
  readServerDescriptor,
  ServerConnection,
} from "@cwb/server-connection";

it("validates network options before lifecycle changes and canonicalizes standard ports", async () => {
  const base = ["--data-dir", "/tmp/network-options", "--token-file", "/tmp/network-token"];
  expect(await runtimeOptions([], false, "foreground")).toMatchObject({
    ...defaultServerConnectionPaths(),
    bind: "127.0.0.1",
    port: 0,
  });
  expect(await runtimeOptions(["--port", "12345"], false, "foreground")).toMatchObject({ port: 12345 });
  expect(await runtimeOptions(base, false, "foreground")).not.toHaveProperty("connectionDescriptor");
  await expect(runtimeOptions(["--data-dir", "/tmp/partial"], false, "foreground")).rejects.toThrow();
  await expect(runtimeOptions([], true, "managed")).rejects.toThrow();
  for (const extra of [
    ["--bind", "192.168.1.2"],
    ["--bind", "::"],
    ["--public-origin", "http://0.0.0.0:42"],
    ["--public-origin", "http://*.example.test"],
    ["--bind", "127.0.0.1", "--bind", "0.0.0.0"],
  ])
    await expect(runtimeOptions([...base, ...extra])).rejects.toThrow();
  expect(await runtimeOptions([...base, "--public-origin", "https://example.test:443"])).toMatchObject({
    bind: "0.0.0.0",
    publicOrigin: "https://example.test",
  });
});
it("publishes a private default descriptor for the actual listener and retains the token across restarts", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-default-"));
  const options = {
    dataDir: root,
    tokenFile: join(root, "token"),
    connectionDescriptor: join(root, "connection.json"),
    port: 0,
    bind: "127.0.0.1",
  };
  let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
  let connection: ServerConnection | undefined;
  let unwatch: (() => void) | undefined;
  try {
    runtime = await startRuntime(options, { cron: false });
    const descriptor = await readFile(options.connectionDescriptor, "utf8");
    const credentials = readLocalServerDescriptor(options.connectionDescriptor);
    expect(credentials.origin).toBe(runtime.address);
    for (const path of [options.connectionDescriptor, options.tokenFile])
      expect((await lstat(path)).mode & 0o777).toBe(0o600);
    connection = new ServerConnection(credentials);
    expect(await connection.connect()).toMatchObject({ role: "primary" });
    const { sequence } = await connection.call<{ sequence: number }>("GET", "/snapshot");
    const events: string[] = [];
    unwatch = connection.events(sequence, ({ event }) => events.push(event.type));
    await connection.call("POST", "/projects", {
      id: "local-project",
      requestId: "local-project",
      name: "Local project",
      cwd: root,
    });
    await expect.poll(() => events).toContain("project.updated");
    unwatch();
    connection.close();
    await runtime.stop();
    await expect(lstat(options.connectionDescriptor)).rejects.toHaveProperty("code", "ENOENT");

    let requests = 0;
    const stale = createServer((_request, response) => {
      requests++;
      response.end("{}");
    });
    await new Promise<void>((resolve, reject) => {
      stale.once("error", reject);
      stale.listen(Number(new URL(credentials.origin).port), "127.0.0.1", resolve);
    });
    try {
      await writeFile(options.connectionDescriptor, descriptor, { mode: 0o600 });
      expect(() => readLocalServerDescriptor(options.connectionDescriptor)).toThrow();
      const disconnected = new ServerConnection(credentials);
      try {
        await expect(disconnected.connect()).rejects.toThrow();
        expect(requests).toBe(0);
      } finally {
        disconnected.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) => stale.close((error) => (error ? reject(error) : resolve())));
    }

    await writeFile(
      options.connectionDescriptor,
      JSON.stringify({ origin: "https://example.test", tokenFile: options.tokenFile }),
      { mode: 0o600 },
    );
    expect(() => readLocalServerDescriptor(options.connectionDescriptor)).toThrow();
    expect(readServerDescriptor(options.connectionDescriptor).origin).toBe("https://example.test");

    runtime = await startRuntime(options, { cron: false });
    expect(readLocalServerDescriptor(options.connectionDescriptor)).toMatchObject({
      origin: runtime.address,
      token: credentials.token,
    });
    await chmod(options.connectionDescriptor, 0o644);
    expect(() => readLocalServerDescriptor(options.connectionDescriptor)).toThrow();
  } finally {
    unwatch?.();
    connection?.close();
    await runtime?.stop();
    await rm(root, { recursive: true, force: true });
  }
});
it("allows only its private probe and explicit public authority, ignoring forwarded headers", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-network-"));
  let runtime: Awaited<ReturnType<typeof startRuntime>> | undefined;
  try {
    runtime = await startRuntime(
      { dataDir: root, tokenFile: join(root, "token"), port: 0, publicOrigin: "https://example.test:443" },
      { cron: false },
    );
    const token = (await readFile(join(root, "token"), "utf8")).trim();
    const get = (host: string, headers: Record<string, string> = {}) =>
      new Promise<number>((resolve, reject) => {
        const req = request(
          runtime!.address + "/connection/identity",
          { headers: { Host: host, Authorization: `Bearer ${token}`, ...headers } },
          (res) => {
            res.resume();
            res.once("end", () => resolve(res.statusCode!));
          },
        );
        req.once("error", reject);
        req.end();
      });
    expect(await get(new URL(runtime.address).host)).toBe(200);
    expect(await get("example.test")).toBe(200);
    expect(await get("EXAMPLE.test:443")).toBe(200);
    expect(await get("evil.test", { "X-Forwarded-Host": "example.test", "X-Forwarded-Proto": "https" })).toBe(403);
    expect(await get("127.0.0.1:1")).toBe(403);
    expect(await get("example.test", { Origin: "https://evil.test" })).toBe(403);
  } finally {
    await runtime?.stop();
    await rm(root, { recursive: true, force: true });
  }
});
