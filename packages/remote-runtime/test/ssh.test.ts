import { afterEach, it, expect } from "vitest";
import { generateKeyPairSync, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { Server, utils, type Connection } from "ssh2";
import { SshConnection } from "../src/index.js";
const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "pkcs1", format: "pem" },
});
const parsed = utils.parseKey(privateKey);
if (parsed instanceof Error) throw parsed;
const fingerprint = createHash("sha256").update(parsed.getPublicSSH()).digest("hex");
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
async function fixture() {
  const clients = new Set<Connection>();
  const server = new Server({ hostKeys: [privateKey] }, (client) => {
    clients.add(client);
    client.on("error", () => {});
    client.on("close", () => clients.delete(client));
    client.on("authentication", (ctx) => ctx.accept());
    client.on("ready", () => {
      client.on("tcpip", (_accept, reject) => reject());
      client.on("session", (accept) =>
        accept().on("exec", (accept, _reject, info) => {
          const channel = accept();
          channel.on("error", () => {});
          if (info.command.includes("'silent'")) return;
          const child = spawn("/bin/sh", ["-c", info.command], { stdio: ["ignore", "pipe", "pipe"] });
          child.stdout.pipe(channel, { end: false });
          child.stderr.pipe(channel.stderr, { end: false });
          child.on("close", (code) => {
            channel.exit(code ?? 1);
            channel.end();
          });
          child.on("error", () => channel.end());
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(async () => {
    for (const client of clients) client.end();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const ssh = new SshConnection({
    host: "127.0.0.1",
    port: (server.address() as { port: number }).port,
    username: "fixture",
    hostHash: "sha256",
    hostVerifier: (hash: string) => hash === fingerprint,
    readyTimeout: 1000,
  });
  await ssh.connect();
  cleanup.push(() => ssh.disconnect());
  return ssh;
}
it("executes quoted literal arguments and observes confirmed disconnection", async () => {
  const ssh = await fixture(),
    literal = "literal $(false) ' path with spaces";
  expect(await ssh.execute("printf", ["%s", literal], { timeoutMs: 1000, maxOutputBytes: 1024 })).toMatchObject({
    stdout: literal,
    code: 0,
    stderr: "",
  });
  let disconnected = 0;
  ssh.onDisconnect(() => {
    disconnected++;
  });
  await ssh.disconnect();
  expect(disconnected).toBe(1);
});
it("bounds silent and oversized SSH commands without pretending the remote operation stopped", async () => {
  const ssh = await fixture();
  await expect(ssh.execute("silent", [], { timeoutMs: 30, maxOutputBytes: 128 })).rejects.toThrow("unconfirmed");
  await expect(
    ssh.execute("printf", ["%s", "x".repeat(4096)], { timeoutMs: 1000, maxOutputBytes: 64 }),
  ).rejects.toThrow("output limit");
  expect((await ssh.execute("printf", ["ok"], { timeoutMs: 1000, maxOutputBytes: 128 })).stdout).toBe("ok");
});
it("handles denied forwarded channels without an unhandled local socket error and closes idempotently", async () => {
  const ssh = await fixture(),
    forward = await ssh.forwardRemotePort(12345),
    socket = createConnection({ host: "127.0.0.1", port: forward.port });
  socket.on("error", () => {});
  await new Promise<void>((resolve) => socket.once("close", () => resolve()));
  expect(socket.destroyed).toBe(true);
  await forward.close();
  await forward.close();
});
