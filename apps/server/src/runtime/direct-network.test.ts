import { it, expect } from "vitest";
import { request } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runtimeOptions, startRuntime } from "./bootstrap.js";

it("validates network options before lifecycle changes and canonicalizes standard ports", async () => {
  const base = ["--data-dir", "/tmp/network-options", "--token-file", "/tmp/network-token"];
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
