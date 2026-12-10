import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import type { SshConnection } from "@cwb/remote-runtime";
import {
  validRemoteBootstrapTarget,
  type RemoteBootstrapTarget,
  type ServerPackageSummary,
  type ServerInstallReceipt,
} from "@cwb/runtime-core";
import {
  assertServerPackageUnchanged,
  streamServerPackageFile,
  validateServerPackage,
  type ValidatedServerPackage,
} from "@cwb/server-connection/server-package";
import { bootstrapProbe } from "./bootstrap.js";
import { ServerInstallStore } from "./install-store.js";
import { RemoteError, record, uuid } from "./types.js";
interface Options {
  assertOpen(): void;
  fingerprint(target: RemoteBootstrapTarget): Promise<string>;
  confirm(target: RemoteBootstrapTarget, fingerprint: string): Promise<void>;
  authenticated?(target: RemoteBootstrapTarget & { hostKeySha256: string }, password?: string): void;
  ssh(target: RemoteBootstrapTarget & { hostKeySha256: string }, password?: string): SshConnection;
  run<T>(id: string, action: () => Promise<T>): Promise<T>;
}
function summary(source: ValidatedServerPackage): ServerPackageSummary {
  return {
    buildId: source.buildId,
    bundleHash: source.bundleHash,
    files: source.files.map(({ name, bytes, sha256, mode }) => ({ name, bytes, sha256, mode })),
  };
}
const passwordValid = (value: unknown) =>
  value === undefined ||
  (typeof value === "string" && value.length > 0 && value.length <= 16384 && !value.includes("\0"));
/** Source selections and write challenges are independent of cwd/Skill grants and bootstrap probes. */
export class ServerInstalls {
  private readonly selections = new Map<string, { source: ValidatedServerPackage; expiresAt: number }>();
  private readonly previews = new Map<
    string,
    {
      source: ValidatedServerPackage;
      target: RemoteBootstrapTarget;
      destination: string;
      fingerprint: string;
      expiresAt: number;
    }
  >();
  private readonly store: ServerInstallStore;
  private readonly active = new Set<string>();
  private readonly inspections = new Set<string>();
  constructor(
    directory: string,
    private readonly options: Options,
  ) {
    this.store = new ServerInstallStore(directory);
  }
  private prune() {
    for (const map of [this.selections, this.previews])
      for (const [id, value] of map) if (value.expiresAt <= Date.now()) map.delete(id);
  }
  /** Trusted chooser only; no public renderer-supplied path should call this directly. */
  async selectSource(path: string) {
    this.options.assertOpen();
    this.prune();
    if (this.selections.size >= 100) throw new RemoteError("包来源选择过多，请稍后再试。", 429);
    const source = await validateServerPackage(path);
    this.options.assertOpen();
    const selectionId = randomUUID();
    this.selections.set(selectionId, { source, expiresAt: Date.now() + 600000 });
    return { selectionId, path: source.directory, kind: "server-package", source: summary(source) };
  }
  async preview(input: unknown) {
    this.options.assertOpen();
    this.prune();
    if (
      !record(input) ||
      Object.keys(input).sort().join(",") !== "destination,selectionId,target" ||
      !uuid(input.selectionId) ||
      !validRemoteBootstrapTarget(input.target) ||
      typeof input.destination !== "string" ||
      !input.destination.startsWith("/") ||
      input.destination === "/" ||
      input.destination.length > 4096 ||
      /[\0\r\n]/.test(input.destination) ||
      posix.normalize(input.destination) !== input.destination
    )
      throw new RemoteError("安装预览参数无效。", 400);
    const selected = this.selections.get(input.selectionId);
    if (!selected) throw new RemoteError("包来源授权已过期，请重新选择。", 409);
    if (this.previews.size >= 100) throw new RemoteError("安装待确认过多，请稍后再试。", 429);
    await assertServerPackageUnchanged(selected.source);
    const fingerprint = await this.options.fingerprint(input.target);
    this.options.assertOpen();
    const previewId = randomUUID(),
      expiresAt = Date.now() + 60000;
    this.previews.set(previewId, {
      source: selected.source,
      target: structuredClone(input.target),
      destination: input.destination,
      fingerprint,
      expiresAt,
    });
    return {
      previewId,
      fingerprint,
      expiresAt: new Date(expiresAt).toISOString(),
      destination: input.destination,
      source: summary(selected.source),
    };
  }
  receipts(after?: unknown) {
    if (after !== undefined && !uuid(after)) throw new RemoteError("安装记录分页字段无效。", 400);
    const page = this.store.list(after as string | undefined);
    return {
      ...page,
      receipts: page.receipts.map((receipt) => ({
        ...receipt,
        ...(receipt.state === "sending" && !this.active.has(receipt.requestId)
          ? { state: "unknown" as const, reason: receipt.reason ?? ("interrupted" as const) }
          : {}),
        ...(receipt.inspection?.state === "checking" && !this.inspections.has(receipt.requestId)
          ? { inspection: { ...receipt.inspection, state: "unknown" as const } }
          : {}),
      })),
    };
  }
  receipt(requestId: unknown) {
    if (!uuid(requestId)) throw new RemoteError("安装请求ID无效。", 400);
    return this.store.get(requestId, this.active.has(requestId), this.inspections.has(requestId));
  }
  async confirm(input: unknown) {
    this.options.assertOpen();
    if (
      !record(input) ||
      Object.keys(input).some((key) => !["requestId", "previewId", "fingerprint", "password"].includes(key)) ||
      !uuid(input.requestId) ||
      !uuid(input.previewId) ||
      typeof input.fingerprint !== "string" ||
      !passwordValid(input.password)
    )
      throw new RemoteError("安装确认参数无效。", 400);
    const requestId = input.requestId;
    const password = input.password as string | undefined;
    if (this.store.get(requestId)) throw new RemoteError("原安装请求已存在，请只读核对；不会再次上传。", 409);
    const preview = this.previews.get(input.previewId);
    if (!preview || preview.expiresAt <= Date.now() || preview.fingerprint !== input.fingerprint)
      throw new RemoteError("安装确认已过期或指纹不匹配。", 409);
    this.previews.delete(input.previewId);
    await assertServerPackageUnchanged(preview.source);
    await this.options.confirm(preview.target, preview.fingerprint);
    this.options.assertOpen();
    const now = new Date().toISOString(),
      receipt: ServerInstallReceipt = {
        requestId,
        target: preview.target,
        fingerprint: preview.fingerprint,
        destination: preview.destination,
        source: summary(preview.source),
        state: "sending",
        phase: "preflight",
        createdAt: now,
        updatedAt: now,
      };
    // Once this intent exists, a lost HTTP response can only lead to read-only polling.
    this.store.begin(
      createHash("sha256")
        .update(
          JSON.stringify({
            target: preview.target,
            destination: preview.destination,
            fingerprint: preview.fingerprint,
            bundleHash: preview.source.bundleHash,
          }),
        )
        .digest("hex"),
      receipt,
    );
    this.active.add(requestId);
    let task: Promise<unknown>;
    try {
      task = this.options.run(`install:${requestId}`, async () => {
        const target = { ...preview.target, hostKeySha256: preview.fingerprint };
        const ssh = this.options.ssh(target, password);
        let reason: ServerInstallReceipt["reason"] = "auth-or-connection";
        try {
          const platform = await bootstrapProbe(ssh);
          this.options.authenticated?.(target, password);
          reason = "unsupported-target";
          if (!platform.supported) throw new RemoteError("只支持 Linux x64 目标。", 422);
          reason = "source-changed";
          await assertServerPackageUnchanged(preview.source);
          reason = "interrupted";
          this.options.assertOpen();
          this.store.transferring(requestId);
          reason = "transfer-unconfirmed";
          await ssh.withServerPackageTransfer((transfer) =>
            transfer.install(preview.destination, {
              files: receipt.source.files,
              stream: (name, consume) => streamServerPackageFile(preview.source, name, consume),
            }),
          );
          this.store.finish(requestId, "confirmed");
        } catch {
          this.store.finish(requestId, "unknown", reason);
        } finally {
          try {
            await ssh.disconnect();
          } catch {
            ssh.destroyTransport();
          }
        }
      });
    } catch {
      this.active.delete(requestId);
      return this.store.finish(requestId, "unknown");
    }
    // Lifecycle owns task completion; caller disconnect never replays or cancels the write.
    void task
      .catch(() => {
        try {
          this.store.finish(requestId, "unknown");
        } catch {
          /* Original durable intent remains pending/unknown. */
        }
      })
      .finally(() => this.active.delete(requestId));
    return structuredClone(receipt);
  }

  inspect(input: unknown) {
    this.options.assertOpen();
    if (
      !record(input) ||
      Object.keys(input).some((key) => !["requestId", "password"].includes(key)) ||
      !uuid(input.requestId) ||
      !passwordValid(input.password)
    )
      throw new RemoteError("安装核对参数无效。", 400);
    const receipt = this.store.get(input.requestId);
    if (!receipt) throw new RemoteError("未找到原安装请求；不证明请求未提交。", 404);
    if (this.active.has(receipt.requestId) || this.inspections.has(receipt.requestId))
      throw new RemoteError("原请求仍有任务，请先只读轮询。", 409);
    const checking = this.store.checking(receipt.requestId);
    this.inspections.add(receipt.requestId);
    let task: Promise<unknown>;
    try {
      task = this.options.run(`install:${receipt.requestId}`, async () => {
        let ssh: SshConnection | undefined;
        try {
          ssh = this.options.ssh(
            { ...receipt.target, hostKeySha256: receipt.fingerprint },
            input.password as string | undefined,
          );
          await ssh.connect();
          await ssh.withServerPackageTransfer((transfer) =>
            transfer.inspect(receipt.destination, receipt.source.files),
          );
          this.store.verify(receipt.requestId, "matching");
        } catch {
          this.store.verify(receipt.requestId, "unconfirmed");
        } finally {
          if (ssh)
            try {
              await ssh.disconnect();
            } catch {
              ssh.destroyTransport();
            }
        }
      });
    } catch {
      this.inspections.delete(receipt.requestId);
      return this.store.verify(receipt.requestId, "unconfirmed");
    }
    void task
      .catch(() => {
        /* Durable checking becomes unknown when no live task remains. */
      })
      .finally(() => this.inspections.delete(receipt.requestId));
    return structuredClone(checking);
  }
}
