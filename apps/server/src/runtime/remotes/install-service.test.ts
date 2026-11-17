import Fastify from "fastify";
import { registerServerInstallApi } from "./install-api.js";
import { bootstrapProbe } from "./bootstrap.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, writeFile, chmod, rm, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import type { SshConnection } from "@cwb/remote-runtime";
import { ServerInstalls } from "./install-service.js";
vi.mock("./bootstrap.js", () => ({ bootstrapProbe: vi.fn(async () => ({ supported: true })) }));
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "cwb-install-service-"));
  roots.push(root);
  const source = join(root, "source");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(source, { mode: 0o700 });
  const sha = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");
  const binary = Buffer.alloc(64);
  binary.write("\x7fELF", 0, "binary");
  binary[4] = 2;
  binary[5] = 1;
  binary.writeUInt16LE(62, 18);
  const files = new Map<string, Buffer>([
    ["cwb-server", binary],
    ["README.txt", Buffer.from("readme")],
    ["THIRD_PARTY_NOTICES.txt", Buffer.from("original")],
    ["SHA256SUMS", Buffer.from(`${sha(binary)}  cwb-server\n`)],
  ]);
  const artifacts = [...files].map(([name, value]) => ({
    name,
    bytes: value.length,
    sha256: sha(value),
    mode: name === "cwb-server" ? "755" : "644",
  }));
  files.set(
    "manifest.json",
    Buffer.from(
      JSON.stringify({
        formatVersion: 1,
        product: "cwb-server",
        target: "linux-x64",
        distribution: "single-executable",
        buildId: "a".repeat(64),
        binarySha256: sha(binary),
        artifacts,
      }),
    ),
  );
  for (const [name, value] of files) {
    await writeFile(join(source, name), value);
    await chmod(join(source, name), name === "cwb-server" ? 0o755 : 0o644);
  }
  const tasks = new Map<string, Promise<unknown>>();
  let uploads = 0,
    inspections = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const ssh = {
    connect: async () => {},
    disconnect: async () => {},
    destroyTransport() {},
    withServerPackageTransfer: async (action: Function) =>
      action({
        install: async () => {
          uploads++;
          await held;
        },
        inspect: async () => {
          inspections++;
        },
      }),
  } as unknown as SshConnection;
  const options = {
    assertOpen() {},
    fingerprint: async () => `SHA256:${"a".repeat(43)}`,
    confirm: async () => {},
    ssh: () => ssh,
    run<T>(id: string, action: () => Promise<T>) {
      if (tasks.has(id)) throw Error("busy");
      const task = Promise.resolve().then(action);
      tasks.set(id, task);
      return task.finally(() => tasks.delete(id));
    },
  };
  return { root, source, tasks, release, options, uploads: () => uploads, inspections: () => inspections };
}
describe("durable Server install intents", () => {
  it("returns sending before upload ACK, never repeats original ID and retains only metadata", async () => {
    const f = await fixture(),
      service = new ServerInstalls(join(f.root, "ledger"), f.options);
    const selected = await service.selectSource(f.source);
    const target = { hostname: "host.test", port: 22, username: "user", authentication: "password" as const };
    const preview = await service.preview({ selectionId: selected.selectionId, target, destination: "/owned/new" });
    const requestId = randomUUID();
    const input = {
      requestId,
      previewId: preview.previewId,
      fingerprint: preview.fingerprint,
      password: "PRIVATE_PASSWORD_CANARY",
    };
    const receipt = await service.confirm(input);
    expect(receipt.state).toBe("sending");
    expect(service.receipt(requestId)?.state).toBe("sending");
    expect(new ServerInstalls(join(f.root, "ledger"), f.options).receipt(requestId)?.state).toBe("unknown");
    await expect(service.confirm(input)).rejects.toThrow();
    f.release();
    await Promise.all([...f.tasks.values()]);
    expect(service.receipt(requestId)?.state).toBe("confirmed");
    expect(f.uploads()).toBe(1);
    const reopened = new ServerInstalls(join(f.root, "ledger"), f.options);
    await expect(reopened.confirm(input)).rejects.toThrow();
    const before = await readFile(join(f.root, "ledger", "installs.sqlite"));
    expect(before.includes(Buffer.from("PRIVATE_PASSWORD_CANARY"))).toBe(false);
    expect(reopened.receipt(requestId)?.state).toBe("confirmed");
    expect(await readFile(join(f.root, "ledger", "installs.sqlite"))).toEqual(before);
    const inspected = await reopened.inspect({ requestId, password: "PRIVATE_PASSWORD_CANARY" });
    expect(inspected.state).toBe("confirmed");
    expect(inspected.inspection?.state).toBe("checking");
    await Promise.all([...f.tasks.values()]);
    expect(reopened.receipt(requestId)?.verification?.state).toBe("matching");
    expect(f.uploads()).toBe(1);
    expect(f.inspections()).toBe(1);
  });
  it("records unsupported preflight without claiming any upload and never retries it", async () => {
    const f = await fixture(),
      service = new ServerInstalls(join(f.root, "ledger"), f.options);
    const selection = await service.selectSource(f.source);
    const preview = await service.preview({
      selectionId: selection.selectionId,
      target: { hostname: "host.test", port: 22, username: "user", authentication: "ssh-agent" },
      destination: "/owned/new",
    });
    vi.mocked(bootstrapProbe).mockResolvedValueOnce({ supported: false } as never);
    const requestId = randomUUID(),
      input = { requestId, previewId: preview.previewId, fingerprint: preview.fingerprint };
    await service.confirm(input);
    await Promise.all([...f.tasks.values()]);
    expect(service.receipt(requestId)).toMatchObject({
      state: "unknown",
      phase: "preflight",
      reason: "unsupported-target",
    });
    expect(f.uploads()).toBe(0);
    await expect(service.confirm(input)).rejects.toThrow();
    await service.inspect({ requestId });
    await Promise.all([...f.tasks.values()]);
    expect(service.receipt(requestId)).toMatchObject({
      state: "unknown",
      phase: "preflight",
      verification: { state: "matching" },
    });
    expect(f.uploads()).toBe(0);
  });
  it("rejects HTTP unknown fields and GET bodies before source/auth dispatch", async () => {
    const f = await fixture(),
      service = new ServerInstalls(join(f.root, "ledger"), f.options),
      app = Fastify();
    app.setErrorHandler((error, _request, reply) =>
      reply
        .code((error as { statusCode?: number }).statusCode ?? 500)
        .send({ message: error instanceof Error ? error.message : "Invalid request" }),
    );
    registerServerInstallApi(app, service, randomUUID());
    try {
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/server-package-sources/select",
            payload: { path: f.source, extra: true },
          })
        ).statusCode,
      ).toBe(400);
      const response = await app.inject({
        method: "POST",
        url: "/server-package-sources/select",
        payload: { path: f.source },
      });
      expect(response.statusCode).toBe(200);
      const selection = response.json();
      const target = { hostname: "host.test", port: 22, username: "user", authentication: "ssh-agent" };
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/server-installs/preview",
            payload: {
              selectionId: selection.selectionId,
              target: { ...target, password: "forbidden" },
              destination: "/new",
            },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/server-installs/confirm",
            payload: { requestId: randomUUID(), previewId: randomUUID(), fingerprint: "x", extra: true },
          })
        ).statusCode,
      ).toBe(400);
      for (const url of ["/server-package-sources", "/server-installs", `/server-installs/${randomUUID()}`]) {
        expect((await app.inject({ method: "GET", url: `${url}?extra=1` })).statusCode).toBe(400);
        expect(
          (
            await app.inject({
              method: "GET",
              url,
              headers: { "content-length": "2", "content-type": "application/json" },
              payload: "{}",
            })
          ).statusCode,
        ).toBe(400);
      }
      expect(f.uploads()).toBe(0);
    } finally {
      await app.close();
    }
  });
  it("does not create a ledger for missing receipt reads or malformed requests", async () => {
    const f = await fixture(),
      service = new ServerInstalls(join(f.root, "ledger"), f.options);
    expect(service.receipt(randomUUID())).toBeNull();
    expect(await readdir(f.root)).toEqual(["source"]);
    await expect(service.preview({ selectionId: randomUUID(), target: {}, destination: "/new" })).rejects.toThrow();
    expect(f.uploads()).toBe(0);
  });
});
