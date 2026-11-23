import { chmod, mkdir, mkdtemp, realpath, rmdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Socket } from "node:net";
import { validateLocalSocketDirectory } from "@cwb/server-connection";

/** Serve the existing runtime API over a private, instance-specific Unix socket. */
export async function startLocalDashboardListener(http: Server, peers: WeakSet<Socket>) {
  // Keep the private parent in place so another user cannot claim a stopped instance's path.
  const parent = join(await realpath(tmpdir()), `cwb-dashboard-${process.getuid?.()}`);
  await mkdir(parent, { mode: 0o700 }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  validateLocalSocketDirectory(parent);
  const directory = await mkdtemp(join(parent, "s-"));
  const socketPath = join(directory, "s");
  const server = createServer((request, response) => http.emit("request", request, response));
  server.on("connection", (socket) => peers.add(socket));
  const close = async () => {
    if (server.listening)
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    await rmdir(directory);
  };
  try {
    if (Buffer.byteLength(socketPath) > 100) throw Error("Private Dashboard socket path is too long");
    await chmod(directory, 0o700);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        server.off("error", reject);
        resolve();
      });
    });
    await chmod(socketPath, 0o600);
    return { socketPath, close };
  } catch (error) {
    await close();
    throw error;
  }
}
