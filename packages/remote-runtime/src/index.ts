import { ServerPackageTransfer } from "./server-package-transfer.js";
export { ServerPackageTransfer, type PackageTransferSource, type TransferFile } from "./server-package-transfer.js";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import { Client, type ConnectConfig, type ClientChannel } from "ssh2";

export interface CommandResult {
  stdout: string;
  stderr: string;
  code: number | null;
  signal?: string;
}
export interface CommandStream extends EventEmitter {
  on(event: "data" | "stderr", listener: (chunk: Buffer) => void): this;
  close(): void;
}
export interface RemoteExecutor {
  execute(program: string, args?: readonly string[]): Promise<CommandResult>;
  stream(program: string, args?: readonly string[]): Promise<CommandStream>;
  probeTcp?(host: string, port: number): Promise<boolean>;
  realpath?(path: string): Promise<string>;
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
export function commandLine(program: string, args: readonly string[] = []): string {
  return [program, ...args].map(shellQuote).join(" ");
}

export class SshConnection implements RemoteExecutor {
  private client?: Client;
  private connecting?: Promise<void>;
  private readonly disconnected = new Set<() => void>();
  onDisconnect(listener: () => void): () => void {
    this.disconnected.add(listener);
    return () => {
      this.disconnected.delete(listener);
    };
  }
  constructor(private readonly config: ConnectConfig) {}
  async connect(): Promise<void> {
    if (this.connecting) return this.connecting;
    if (this.client) return;
    const client = new Client();
    this.client = client;
    client.on("error", () => {}); // Handshake rejection and close observation carry failures to callers.
    client.once("close", () => {
      if (this.client !== client) return;
      this.client = undefined;
      for (const listener of this.disconnected) {
        try {
          listener();
        } catch {
          /* Never escape an SSH event callback. */
        }
      }
    });
    this.connecting = new Promise<void>((resolve, reject) => {
      client
        .once("ready", resolve)
        .once("error", reject)
        .once("close", () => reject(new Error("SSH closed before ready")))
        .connect(this.config);
    });
    try {
      await this.connecting;
    } catch (error) {
      if (this.client === client) this.client = undefined;
      client.end();
      throw error;
    } finally {
      this.connecting = undefined;
    }
  }
  close(): void {
    this.client?.end();
    this.client = undefined;
  }
  /** Explicitly abandon only this local SSH transport; this is never remote stop confirmation. */
  destroyTransport(): void {
    const client = this.client;
    this.client = undefined;
    client?.destroy();
  }
  async disconnect(timeoutMs = 5000): Promise<void> {
    const client = this.client;
    if (!client) return;
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        client.removeListener("close", done);
        reject(new Error("SSH disconnect was not confirmed"));
      }, timeoutMs);
      client.once("close", done);
      client.end();
    });
    if (this.client === client) this.client = undefined;
  }
  async execute(
    program: string,
    args: readonly string[] = [],
    limits: { timeoutMs?: number; maxOutputBytes?: number } = {},
  ): Promise<CommandResult> {
    const marker = `__CWB_EXIT_${randomUUID()}__`;
    const command = commandLine(program, args);
    const started = Date.now();
    const channel = await this.exec(
      `${command}; cwb_exit_status=$?; printf '\\n${marker}%s\\n' "$cwb_exit_status" >&2; exit "$cwb_exit_status"`,
      limits.timeoutMs,
    );
    let stdout = "",
      stderr = "",
      code: number | null = null,
      signal: string | undefined,
      bytes = 0;
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = (error?: Error) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        error ? reject(error) : resolve();
      };
      const stop = (message: string) => {
        finish(new Error(message));
        try {
          channel.close();
        } catch {
          /* Outcome remains unknown. */
        }
      };
      const timer =
        limits.timeoutMs === undefined
          ? undefined
          : setTimeout(
              () => stop("SSH command timed out; outcome is unconfirmed"),
              Math.max(1, limits.timeoutMs - (Date.now() - started)),
            );
      const output = (chunk: Buffer, err: boolean) => {
        if (done) return;
        bytes += chunk.length;
        if (limits.maxOutputBytes !== undefined && bytes > limits.maxOutputBytes) {
          stop("SSH command exceeded its output limit; outcome is unconfirmed");
          return;
        }
        if (err) stderr += chunk.toString();
        else stdout += chunk.toString();
      };
      channel.on("data", (chunk: Buffer) => output(chunk, false));
      channel.stderr.on("data", (chunk: Buffer) => output(chunk, true));
      channel.stderr.on("error", (error: Error) => finish(error));
      channel
        .once("exit", (c: number | null, s?: string) => {
          code = c;
          signal = s;
        })
        .once("close", () => finish())
        .once("error", (error: Error) => finish(error));
    });
    const markerStart = stderr.lastIndexOf(`\n${marker}`);
    if (markerStart >= 0) {
      const encodedStatus = stderr.slice(markerStart + marker.length + 1).trim();
      if (/^\d+$/.test(encodedStatus)) {
        code = Number(encodedStatus);
        stderr = stderr.slice(0, markerStart);
      }
    }
    return { stdout, stderr, code, signal };
  }
  async stream(program: string, args: readonly string[] = []): Promise<CommandStream> {
    const channel = await this.exec(commandLine(program, args));
    const output = new EventEmitter() as CommandStream;
    output.addListener("error", () => {});
    channel.on("data", (chunk: Buffer) => output.emit("data", Buffer.from(chunk)));
    channel.stderr.on("data", (chunk: Buffer) => output.emit("stderr", Buffer.from(chunk)));
    channel.on("close", () => output.emit("close"));
    channel.on("error", (error: Error) => output.emit("error", error));
    output.close = () => channel.close();
    return output;
  }
  async forwardRemotePort(remotePort: number, localPort = 0): Promise<{ port: number; close(): Promise<void> }> {
    const client = this.requireClient(),
      sockets = new Set<Socket>(),
      channels = new Set<ClientChannel>();
    let closing: Promise<void> | undefined;
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.once("close", () => sockets.delete(socket));
      client.forwardOut("127.0.0.1", 0, "127.0.0.1", remotePort, (error, channel) => {
        if (error) {
          socket.destroy(error);
          return;
        }
        if (closing || socket.destroyed) {
          channel.close();
          return;
        }
        channels.add(channel);
        channel.on("error", () => socket.destroy());
        channel.once("close", () => {
          channels.delete(channel);
          socket.destroy();
        });
        socket.once("close", () => channel.close());
        socket.pipe(channel).pipe(socket);
      });
    });
    server.on("error", () => {});
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(localPort, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local port forward did not bind TCP");
    return {
      port: address.port,
      close: () =>
        (closing ??= (async () => {
          for (const socket of sockets) socket.destroy();
          for (const channel of channels) channel.close();
          await closeServer(server);
        })()),
    };
  }
  async probeTcp(host: string, port: number): Promise<boolean> {
    const client = this.requireClient();
    return new Promise((resolve) =>
      client.forwardOut("127.0.0.1", 0, host, port, (error, channel) => {
        if (error) return resolve(false);
        channel.close();
        resolve(true);
      }),
    );
  }
  async realpath(path: string): Promise<string> {
    const client = this.requireClient();
    const sftp = await new Promise<import("ssh2").SFTPWrapper>((resolve, reject) =>
      client.sftp((error, value) => (error ? reject(error) : resolve(value))),
    );
    try {
      return await new Promise((resolve, reject) =>
        sftp.realpath(path, (error, value) => (error ? reject(error) : resolve(value))),
      );
    } finally {
      sftp.end();
    }
  }
  async withServerPackageTransfer<T>(action: (transfer: ServerPackageTransfer) => Promise<T>): Promise<T> {
    const client = this.requireClient();
    const sftp = await new Promise<import("ssh2").SFTPWrapper>((resolve, reject) =>
      client.sftp((error, value) =>
        error ? reject(Error("Server package SFTP channel was not established.")) : resolve(value),
      ),
    );
    try {
      return await action(new ServerPackageTransfer(sftp));
    } finally {
      sftp.end();
    }
  }
  private requireClient(): Client {
    if (!this.client) throw new Error("SSH connection is not open");
    return this.client;
  }
  private async exec(command: string, timeoutMs?: number): Promise<ClientChannel> {
    const client = this.requireClient();
    return new Promise((resolve, reject) => {
      let expired = false;
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              expired = true;
              reject(new Error("SSH command channel timed out; outcome is unconfirmed"));
            }, timeoutMs);
      client.exec(command, (error, channel) => {
        if (timer) clearTimeout(timer);
        if (expired) {
          channel?.close();
          return;
        }
        error ? reject(error) : resolve(channel);
      });
    });
  }
}
function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
}
