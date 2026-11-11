import { randomUUID } from "node:crypto";
import { constants, closeSync, fstatSync, openSync, readSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { SshConnection } from "@cwb/remote-runtime";
import { ensurePrivateDirectory } from "../markdown-files.js";
import { verifyHostKey, HostKeyError, opensshSha256ToHex } from "../../host-key.js";
import { RemoteHostStore } from "./store.js";
import {
  RemoteError,
  uuid,
  record,
  validHostInput,
  type RemoteHostInput,
  type RemoteHost,
  type RemoteRuntime,
  type RemoteState,
  type RemoteOperation,
  type OperationInput,
} from "./types.js";

// Static, argument-based remote reader: never send authentication content as an SSH command argument.
const readTokenScript = String.raw`try{const fs=require('node:fs'),path=require('node:path'),p=process.argv[1];let part=path.parse(p).root;for(const item of p.slice(part.length).split('/').filter(Boolean)){part=path.join(part,item);if(fs.lstatSync(part).isSymbolicLink())throw Error();}const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);try{const a=fs.fstatSync(fd);if(!a.isFile()||(a.mode&63)||a.uid!==process.getuid()||a.size>16384)throw Error();const b=Buffer.alloc(16385);let n=0,k;while(n<b.length&&(k=fs.readSync(fd,b,n,b.length-n,null))>0)n+=k;const z=fs.fstatSync(fd);if(n>16384||z.size!==a.size||z.mtimeMs!==a.mtimeMs||z.ctimeMs!==a.ctimeMs)throw Error();const token=b.subarray(0,n).toString('utf8').trim();if(!/^[A-Za-z0-9_-]{32,16384}$/.test(token))throw Error();process.stdout.write(JSON.stringify({token}));}finally{fs.closeSync(fd);}}catch{process.stderr.write('Private runtime credential could not be read safely');process.exitCode=1;}`;
interface Session {
  ssh: SshConnection;
  runtime?: RemoteRuntime;
  forward?: { port: number; close(): Promise<void> };
  token?: string;
  secrets: string[];
  unsubscribe: () => void;
}
interface Owned {
  runtime?: RemoteRuntime;
  unconfirmedStart: boolean;
}
interface CliResult {
  ok: boolean;
  runtime?: RemoteRuntime;
  address?: string;
  errorCode?: string;
}
interface RemoteOptions {
  sshFactory?: (config: ConstructorParameters<typeof SshConnection>[0]) => SshConnection;
  hostVerifier?: typeof verifyHostKey;
  clock?: () => number;
}
function redact(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string")
    return secrets.reduce((text, secret) => (secret ? text.replaceAll(secret, "[已隐藏]") : text), value);
  if (Array.isArray(value)) return value.map((item) => redact(item, secrets));
  if (record(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [redact(key, secrets) as string, redact(item, secrets)]),
    );
  return value;
}
/** Server-side only: public state never includes SSH credentials, bearer tokens or a forwarded URL. */
export class RemoteHostService {
  readonly store: RemoteHostStore;
  private readonly previews = new Map<string, { host: RemoteHostInput; fingerprint: string; expiresAt: number }>();
  private readonly sessions = new Map<string, Session>();
  private readonly owned = new Map<string, Owned>();
  private readonly states = new Map<string, RemoteState>();
  private readonly tasks = new Map<string, Promise<unknown>>();
  private sealed = false;
  private confirmation = Promise.resolve();
  private readonly now: () => number;
  constructor(
    readonly directory: string,
    private readonly options: RemoteOptions = {},
  ) {
    this.store = new RemoteHostStore(directory);
    this.now = options.clock ?? Date.now;
  }
  private assertOpen() {
    if (this.sealed) throw new RemoteError("本机服务正在停止，不能开始新的远端操作。", 503);
  }
  private checkKnownHosts() {
    ensurePrivateDirectory(this.directory);
    if (lstatSync(this.directory).mode & 0o077) throw new RemoteError("远端登记目录必须仅所有者可访问。", 422);
    const path = join(this.directory, "known_hosts");
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || info.mode & 0o077 || info.size > 1_000_000)
        throw new RemoteError("主机指纹文件类型或权限无效。", 422);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return path;
  }
  async preview(input: unknown) {
    this.assertOpen();
    if (!validHostInput(input))
      throw new RemoteError("远端主机配置无效；预览不能提供密码，所有运行路径须为绝对路径。", 400);
    const path = this.checkKnownHosts();
    let fingerprint: string;
    try {
      await (this.options.hostVerifier ?? verifyHostKey)(input as unknown as Record<string, unknown>, false, true, {
        knownHostsPath: path,
      });
      throw new Error("Confirmation challenge expected");
    } catch (error) {
      if (
        !(error instanceof HostKeyError) ||
        error.code !== "HOST_KEY_UNKNOWN" ||
        !record(error.details) ||
        typeof error.details.fingerprint !== "string"
      )
        throw new RemoteError(
          error instanceof HostKeyError && error.code === "HOST_KEY_CHANGED"
            ? "SSH 主机指纹已变化，不能登记。"
            : "无法读取 SSH 主机指纹，请检查主机与端口。",
          error instanceof HostKeyError && error.code === "HOST_KEY_CHANGED" ? 409 : 502,
        );
      fingerprint = error.details.fingerprint;
    }
    this.assertOpen();
    for (const [id, value] of this.previews) if (value.expiresAt <= this.now()) this.previews.delete(id);
    if (this.previews.size >= 100) throw new RemoteError("待确认主机过多，请稍后重新预览。", 429);
    const previewId = randomUUID(),
      expiresAt = this.now() + 60_000;
    this.previews.set(previewId, { host: structuredClone(input), fingerprint, expiresAt });
    return { previewId, fingerprint, expiresAt: new Date(expiresAt).toISOString() };
  }
  async confirm(previewId: string, fingerprint: string) {
    this.assertOpen();
    const preview = this.previews.get(previewId);
    if (!preview || preview.expiresAt <= this.now() || fingerprint !== preview.fingerprint)
      throw new RemoteError("主机确认已过期或指纹不匹配，请重新预览。", 409);
    let release!: () => void;
    const previous = this.confirmation;
    this.confirmation = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      this.assertOpen();
      if (preview.expiresAt <= this.now()) throw new RemoteError("主机预览已过期，请重新预览。", 409);
      const path = this.checkKnownHosts();
      try {
        await (this.options.hostVerifier ?? verifyHostKey)(
          { ...preview.host, hostKeySha256: fingerprint },
          true,
          true,
          { knownHostsPath: path },
        );
      } catch {
        throw new RemoteError("确认期间 SSH 指纹发生变化或无法重新核对，请重新预览。", 409);
      }
      this.assertOpen();
      this.checkKnownHosts();
      return this.store.register({ ...preview.host, revision: 1, hostKeySha256: fingerprint });
    } finally {
      release();
    }
  }
  list() {
    return this.store.hosts();
  }
  state(hostId: string): RemoteState {
    this.store.host(hostId);
    return structuredClone(this.states.get(hostId) ?? { hostId, phase: "disconnected" });
  }
  operations(hostId: string) {
    return this.store.operations(hostId);
  }
  private setState(hostId: string, patch: Omit<RemoteState, "hostId">) {
    const value = { hostId, ...patch };
    this.states.set(hostId, value);
    return structuredClone(value);
  }
  private run<T>(id: string, recovery: boolean, action: () => Promise<T>): Promise<T> {
    if (this.sealed && (!recovery || !this.owned.has(id)))
      throw new RemoteError("本机服务正在停止，仅允许核对并停止已管理的远端。", 503);
    if (this.tasks.has(id)) throw new RemoteError("该主机已有连接或生命周期操作，请等待完成后核对。", 409);
    const task = Promise.resolve().then(action);
    this.tasks.set(id, task);
    return task.finally(() => {
      if (this.tasks.get(id) === task) this.tasks.delete(id);
    });
  }
  private checkPassword(host: RemoteHost, password?: string) {
    if (
      password !== undefined &&
      (host.authentication !== "password" ||
        typeof password !== "string" ||
        !password ||
        password.length > 16_384 ||
        password.includes("\0"))
    )
      throw new RemoteError("SSH 密码仅用于密码认证，且不能为空或超限。", 400);
    const active = this.sessions.get(host.id);
    if (active && password !== undefined && !active.secrets.includes(password))
      throw new RemoteError("已有 SSH 连接使用不同凭据；请先断开再重新认证。", 409);
  }
  private makeSession(host: RemoteHost, password?: string): Session {
    this.checkPassword(host, password);
    if (
      password !== undefined &&
      (host.authentication !== "password" ||
        typeof password !== "string" ||
        !password ||
        password.length > 16_384 ||
        password.includes("\0"))
    )
      throw new RemoteError("SSH 密码只可用于密码认证，且不能为空或超限。", 400);
    const config: ConstructorParameters<typeof SshConnection>[0] = {
      host: host.hostname,
      port: host.port,
      username: host.username,
      hostHash: "sha256",
      hostVerifier: (key: string) => key.toLowerCase() === opensshSha256ToHex(host.hostKeySha256),
      readyTimeout: 10_000,
      keepaliveInterval: 5_000,
      keepaliveCountMax: 2,
    };
    if (host.authentication === "password") {
      if (!password) throw new RemoteError("本次操作需要提供 SSH 密码；密码不会持久保存。", 400);
      config.password = password;
    } else if (host.authentication === "ssh-agent") {
      if (!process.env.SSH_AUTH_SOCK) throw new RemoteError("SSH agent 当前不可用。", 422);
      config.agent = process.env.SSH_AUTH_SOCK;
    } else {
      let fd: number | undefined;
      try {
        const info = lstatSync(host.identityFile!);
        if (!info.isFile() || info.isSymbolicLink() || info.mode & 0o077 || info.size > 65536) throw new Error();
        fd = openSync(host.identityFile!, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const opened = fstatSync(fd);
        if (
          !opened.isFile() ||
          opened.mode & 0o077 ||
          opened.uid !== process.getuid?.() ||
          opened.size > 65536 ||
          opened.ino !== info.ino ||
          opened.dev !== info.dev
        )
          throw new Error();
        const bytes = Buffer.alloc(65537);
        let size = 0,
          count: number;
        while (size < bytes.length && (count = readSync(fd, bytes, size, bytes.length - size, null)) > 0) size += count;
        const after = fstatSync(fd);
        if (
          size > 65536 ||
          after.size !== opened.size ||
          after.mtimeMs !== opened.mtimeMs ||
          after.ctimeMs !== opened.ctimeMs
        )
          throw new Error();
        config.privateKey = bytes.subarray(0, size);
      } catch {
        throw new RemoteError("SSH 身份文件不可安全读取；当前不支持加密身份文件口令。", 422);
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    }
    let ssh: SshConnection;
    try {
      ssh = this.options.sshFactory?.(config) ?? new SshConnection(config);
    } catch {
      throw new RemoteError("SSH 身份配置不受支持。", 422);
    }
    const session: Session = { ssh, secrets: password ? [password] : [], unsubscribe: () => {} };
    session.unsubscribe = ssh.onDisconnect(() => {
      if (this.sessions.get(host.id) !== session) return;
      this.sessions.delete(host.id);
      session.token = undefined;
      session.secrets = [];
      session.unsubscribe();
      void session.forward?.close().catch(() => {});
      session.forward = undefined;
      this.setState(host.id, {
        phase: "unknown",
        runtime: session.runtime,
        checkedAt: this.states.get(host.id)?.checkedAt,
        error: "SSH 连接已断开；远端是否仍在运行需重新连接核对。",
      });
    });
    return session;
  }
  private async closeSession(id: string) {
    const session = this.sessions.get(id);
    if (!session) return;
    session.unsubscribe();
    session.token = undefined;
    session.secrets = [];
    await session.forward?.close();
    session.forward = undefined;
    try {
      await session.ssh.disconnect();
    } catch {
      this.setState(id, { phase: "unknown", runtime: session.runtime, error: "无法确认 SSH 传输已释放。" });
      throw new RemoteError("SSH 传输释放未确认，请重新核对。", 502);
    }
    if (this.sessions.get(id) === session) this.sessions.delete(id);
  }
  private async session(host: RemoteHost, password?: string) {
    const existing = this.sessions.get(host.id);
    if (existing) return existing;
    const session = this.makeSession(host, password);
    this.sessions.set(host.id, session);
    try {
      await session.ssh.connect();
      return session;
    } catch {
      await this.closeSession(host.id).catch(() => {});
      throw new RemoteError("无法连接 SSH 或指纹校验失败；未执行远端生命周期命令。", 502);
    }
  }
  private async cli(
    session: Session,
    host: RemoteHost,
    operation: "start" | "status" | "stop",
    instanceId?: string,
  ): Promise<CliResult> {
    const args = [
      host.serverEntry,
      "service",
      operation,
      "--data-dir",
      host.dataDir,
      ...(operation === "start"
        ? [
            "--token-file",
            host.tokenFile,
            "--port",
            String(host.remotePort ?? 0),
            ...(host.codex ? ["--codex", host.codex] : []),
            ...(host.claude ? ["--claude", host.claude] : []),
          ]
        : []),
      ...(instanceId ? ["--instance-id", instanceId] : []),
    ];
    const result = await session.ssh.execute(host.node, args, { timeoutMs: 25_000, maxOutputBytes: 65_536 });
    let value: unknown;
    try {
      value = JSON.parse(result.stdout.trim());
    } catch {
      throw new RemoteError("远端控制回执不完整，结果未确认。", 502);
    }
    if (!record(value) || value.protocolVersion !== 1 || value.operation !== operation || typeof value.ok !== "boolean")
      throw new RemoteError("远端控制协议不匹配，结果未确认。", 502);
    if (!value.ok)
      return {
        ok: false,
        errorCode: record(value.error) && typeof value.error.code === "string" ? value.error.code : undefined,
      };
    if (result.code !== 0 || !record(value.status) || value.status.cron !== "suspended")
      throw new RemoteError("远端服务回执无法确认，未进行自动恢复。", 502);
    if (value.status.phase === "stopped" && !value.status.instanceId) return { ok: true };
    const status = value.status;
    if (
      !uuid(status.instanceId) ||
      !["ready", "stopping", "stop_failed", "stopped"].includes(status.phase as string) ||
      typeof status.healthy !== "boolean" ||
      typeof status.address !== "string"
    )
      throw new RemoteError("远端实例回执无效。", 502);
    let url: URL;
    try {
      url = new URL(status.address);
    } catch {
      throw new RemoteError("远端回环地址无效。", 502);
    }
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.origin !== status.address)
      throw new RemoteError("远端服务必须仅监听回环地址。", 502);
    return {
      ok: true,
      runtime: {
        instanceId: status.instanceId,
        phase: status.phase as string,
        healthy: status.healthy,
        cron: "suspended",
      },
      address: url.origin,
    };
  }
  private async body(response: Response) {
    if (!response.ok || !response.body) throw new RemoteError("远端鉴权或只读状态请求失败，请重新连接核对。", 502);
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 4_194_304) throw new Error();
        chunks.push(chunk.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } catch {
      throw new RemoteError("远端状态响应无效或超限。", 502);
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  private async fetchSnapshot(session: Session) {
    if (!session.token || !session.forward) throw new RemoteError("远端尚未完成连接。", 409);
    const response = await fetch(`http://127.0.0.1:${session.forward.port}/snapshot`, {
        headers: { Authorization: `Bearer ${session.token}` },
        signal: AbortSignal.timeout(10_000),
      }),
      value = await this.body(response);
    if (
      !record(value) ||
      typeof value.healthy !== "boolean" ||
      typeof value.closing !== "boolean" ||
      !Number.isSafeInteger(value.sequence) ||
      !["agents", "engines", "conversations", "executions", "pending", "steering"].every((key) =>
        Array.isArray(value[key]),
      )
    )
      throw new RemoteError("远端 snapshot 协议不兼容。", 502);
    return redact(value, session.secrets);
  }
  connect(id: string, password?: string) {
    const host = this.store.host(id);
    return this.run(id, true, async () => {
      await this.closeSession(id);
      this.setState(id, { phase: "connecting" });
      try {
        const session = await this.session(host, password),
          result = await this.cli(session, host, "status");
        if (!result.ok) throw new RemoteError("远端服务状态未确认；不会自动启动。", 502);
        if (!result.runtime || result.runtime.phase === "stopped") {
          await this.closeSession(id);
          this.owned.delete(id);
          return this.setState(id, { phase: "stopped", checkedAt: new Date().toISOString() });
        }
        if (result.runtime.phase !== "ready" || !result.runtime.healthy)
          throw new RemoteError("远端服务尚未就绪，请先核对其状态。", 409);
        session.runtime = result.runtime;
        this.owned.set(id, { runtime: result.runtime, unconfirmedStart: false });
        session.forward = await session.ssh.forwardRemotePort(Number(new URL(result.address!).port));
        const token = await session.ssh.execute(host.node, ["-e", readTokenScript, host.tokenFile], {
          timeoutMs: 10_000,
          maxOutputBytes: 20_000,
        });
        let credential: unknown;
        try {
          credential = JSON.parse(token.stdout);
        } catch {
          throw new RemoteError("无法安全取得远端服务凭据。", 502);
        }
        if (
          token.code !== 0 ||
          !record(credential) ||
          typeof credential.token !== "string" ||
          !/^[A-Za-z0-9_-]{32,16384}$/.test(credential.token)
        )
          throw new RemoteError("无法安全取得远端服务凭据。", 502);
        session.token = credential.token;
        session.secrets.push(credential.token);
        await this.fetchSnapshot(session);
        // Verify the control identity again after the forwarded snapshot; never bind to a replacement silently.
        const checked = await this.cli(session, host, "status");
        if (!checked.ok || checked.runtime?.instanceId !== result.runtime.instanceId)
          throw new RemoteError("连接期间远端实例已变化，请重新核对。", 409);
        return this.setState(id, { phase: "connected", runtime: result.runtime, checkedAt: new Date().toISOString() });
      } catch (error) {
        await this.closeSession(id).catch(() => {});
        this.setState(id, {
          phase: "unknown",
          runtime: this.owned.get(id)?.runtime,
          error: "远端连接未完成，请核对 SSH、服务状态和私密凭据。",
        });
        throw error instanceof RemoteError ? error : new RemoteError("远端连接结果未确认，请重新核对。", 502);
      }
    });
  }
  disconnect(id: string) {
    this.store.host(id);
    return this.run(id, false, async () => {
      await this.closeSession(id);
      return this.setState(id, {
        phase: "disconnected",
        runtime: this.owned.get(id)?.runtime,
        checkedAt: this.states.get(id)?.checkedAt,
      });
    });
  }
  snapshot(id: string) {
    const host = this.store.host(id);
    return this.run(id, true, async () => {
      const session = this.sessions.get(id);
      if (!session || this.states.get(id)?.phase !== "connected") throw new RemoteError("请先连接远端服务。", 409);
      try {
        const result = await this.cli(session, host, "status");
        if (
          !result.ok ||
          !result.runtime ||
          result.runtime.instanceId !== session.runtime?.instanceId ||
          result.runtime.phase !== "ready"
        )
          throw new RemoteError("远端实例已变化或状态未知，请重新连接。", 409);
        const snapshot = await this.fetchSnapshot(session);
        const checked = await this.cli(session, host, "status");
        if (
          !checked.ok ||
          checked.runtime?.instanceId !== session.runtime?.instanceId ||
          checked.runtime?.phase !== "ready"
        )
          throw new RemoteError("读取期间远端实例已变化，请重新连接。", 409);
        return { state: this.state(id), snapshot };
      } catch {
        this.setState(id, { phase: "unknown", runtime: session.runtime, error: "远端状态读取失败，请重新连接核对。" });
        throw new RemoteError("远端状态读取失败，未重放执行。", 502);
      }
    });
  }
  async lifecycle(id: string, type: "start" | "stop", input: OperationInput) {
    const host = this.store.host(id);
    if (
      !uuid(input.operationId) ||
      input.expectedRevision !== host.revision ||
      (type === "stop" ? !uuid(input.instanceId) : input.instanceId !== undefined)
    )
      throw new RemoteError("远端操作 ID、主机版本或目标实例无效。", 409);
    const existing = this.store.operations(id).find((op) => op.operationId === input.operationId);
    if (existing) {
      const { operation } = this.store.begin({
        operationId: input.operationId,
        hostId: id,
        hostRevision: input.expectedRevision,
        type,
        ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      });
      return Promise.resolve({ operation, state: this.state(id) });
    }
    return this.run(id, type === "stop", async () => {
      if (type === "start") this.assertOpen();
      this.checkPassword(host, input.password);
      // Validate local credentials before persisting a dispatchable intent; this never authenticates or sends a command.
      if (!this.sessions.has(id)) {
        const prepared = this.makeSession(host, input.password);
        prepared.unsubscribe();
      }
      const { operation, fresh } = this.store.begin({
        operationId: input.operationId,
        hostId: id,
        hostRevision: host.revision,
        type,
        ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      });
      if (!fresh) return { operation, state: this.state(id) };
      let dispatched = false;
      try {
        const session = await this.session(host, input.password);
        if (type === "stop") {
          const checked = await this.cli(session, host, "status");
          if (!checked.ok || checked.runtime?.instanceId !== input.instanceId)
            throw new RemoteError("目标远端实例已变化或无法核对，未发送停止命令。", 409);
        }
        if (type === "start") this.owned.set(id, { runtime: this.owned.get(id)?.runtime, unconfirmedStart: true });
        dispatched = true;
        const result = await this.cli(session, host, type, input.instanceId);
        if (!result.ok) {
          if (result.errorCode === "INSTANCE_MISMATCH") {
            dispatched = false;
            throw new RemoteError("目标实例已变化，未发送停止命令。", 409);
          }
          throw new RemoteError("远端控制未返回已确认结果。", 502);
        }
        if (type === "start") {
          if (!result.runtime || result.runtime.phase !== "ready") throw new RemoteError("远端启动回执未确认。", 502);
          session.runtime = result.runtime;
          this.owned.set(id, { runtime: result.runtime, unconfirmedStart: false });
          this.setState(id, { phase: "disconnected", runtime: result.runtime, checkedAt: new Date().toISOString() });
        } else {
          if (!result.runtime || result.runtime.instanceId !== input.instanceId || result.runtime.phase !== "stopped")
            throw new RemoteError("远端停止回执未确认。", 502);
          this.owned.delete(id);
          await this.closeSession(id);
          this.setState(id, { phase: "stopped", runtime: result.runtime, checkedAt: new Date().toISOString() });
        }
        return {
          operation: this.store.finish(input.operationId, "accepted", undefined, result.runtime),
          state: this.state(id),
        };
      } catch (error) {
        const state = dispatched ? "unknown" : "rejected",
          message = dispatched
            ? "远端操作结果未确认，请只读核对；本操作不会自动重发。"
            : "远端操作在提交前被拒绝，请核对凭据、指纹及实例。";
        if (dispatched) this.setState(id, { phase: "unknown", runtime: this.owned.get(id)?.runtime, error: message });
        return { operation: this.store.finish(input.operationId, state, message), state: this.state(id) };
      }
    });
  }
  /** Seal synchronously, await all in-flight receipts, then stop every still-owned target strictly. */
  async sealAndStop() {
    this.sealed = true;
    await Promise.allSettled([...this.tasks.values()]);
    const failures: unknown[] = [];
    for (const [id, owned] of this.owned) {
      if (owned.unconfirmedStart || !owned.runtime || !this.sessions.has(id)) {
        failures.push(new Error("Owned remote needs explicit reconnection/instance review"));
        continue;
      }
      try {
        const result = await this.lifecycle(id, "stop", {
          operationId: randomUUID(),
          expectedRevision: this.store.host(id).revision,
          instanceId: owned.runtime.instanceId,
        });
        if (result.operation.state !== "accepted") throw new Error("Remote stop was not confirmed");
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new RemoteError("仍有远端服务未确认停止；请核对并显式停止后重试退出。", 503);
    for (const id of this.sessions.keys()) await this.closeSession(id);
  }
}
