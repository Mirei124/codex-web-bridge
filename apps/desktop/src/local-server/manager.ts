import { randomUUID } from "node:crypto";
import { access, lstat, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  assertServerPackageUnchanged,
  copyServerPackageToNewDirectory,
  validateServerPackage,
  type ValidatedServerPackage,
} from "@cwb/server-connection/server-package";
import type { ServerPackageSummary } from "@cwb/runtime-core";
import type {
  LocalInstallPreview,
  LocalPackageSelection,
  LocalServerDetection,
  LocalServerOperation,
  LocalServiceStatus,
} from "@cwb/desktop-contracts";
import { LocalServerLedger, localOperationId, privateDirectory, privateDirectoryIdentity } from "./ledger.js";
import { localCliStatus, runLocalCli, type LocalCliRunner } from "./service-command.js";

function reject(message: string, statusCode = 409): never {
  throw Object.assign(Error(message), { statusCode });
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((k) => !keys.includes(k)))
    reject("本机管理参数无效。", 400);
  return value as Record<string, unknown>;
}
const summary = (source: ValidatedServerPackage): ServerPackageSummary => ({
  bundleHash: source.bundleHash,
  buildId: source.buildId,
  files: source.files.map(({ name, bytes, sha256, mode }) => ({ name, bytes, sha256, mode })),
});
const absolute = (value: unknown): value is string =>
  typeof value === "string" &&
  isAbsolute(value) &&
  resolve(value) === value &&
  value.length <= 4096 &&
  !/[\0\r\n]/.test(value);
interface Grant {
  owner: string;
  source: ValidatedServerPackage;
  expires: number;
}
interface Preview extends Grant {
  value: LocalInstallPreview;
}

/** Main-process local management, independent of the active workbench Server and its SQLite/credentials. */
export class LocalServerManager {
  readonly dataDirectory: string;
  readonly installationDirectory: string;
  readonly ledger: LocalServerLedger;
  private readonly runner: LocalCliRunner;
  private readonly platform: string;
  private readonly architecture: string;
  private readonly selections = new Map<string, Grant>();
  private readonly previews = new Map<string, Preview>();
  private readonly ownerEpochs = new Map<string, number>();
  private sourceEpoch = 0;
  private active?: { requestId?: string; promise: Promise<unknown> };
  private sealed = false;
  private readonly statusReads = new Set<Promise<LocalServiceStatus>>();
  private observed?: {
    installId: string;
    status: LocalServiceStatus;
    directory: { dev: number; ino: number };
    expires: number;
  };

  constructor(
    readonly root: string,
    options: { runner?: LocalCliRunner; platform?: string; architecture?: string } = {},
  ) {
    if (!absolute(root)) reject("本机管理目录必须为规范绝对路径。", 400);
    this.platform = options.platform ?? process.platform;
    this.architecture = options.architecture ?? process.arch;
    this.runner = options.runner ?? runLocalCli;
    this.ledger = new LocalServerLedger(join(root, "local-server-management"));
    this.installationDirectory = join(root, "server-installations");
    this.dataDirectory = join(root, "independent-primary");
  }
  private supported() {
    if (this.platform !== "linux" || this.architecture !== "x64")
      reject("当前本机独立Server安装与启停仅支持Linux x64；不会套用Linux程序到其他平台。", 422);
  }
  private writable() {
    this.supported();
    if (this.sealed) reject("本机管理正在关闭。", 503);
  }
  private prune() {
    const now = Date.now();
    for (const map of [this.selections, this.previews])
      for (const [key, item] of map) if (item.expires <= now) map.delete(key);
  }
  revoke(owner: string) {
    this.ownerEpochs.set(owner, (this.ownerEpochs.get(owner) ?? 0) + 1);
    for (const map of [this.selections, this.previews])
      for (const [key, item] of map) if (item.owner === owner) map.delete(key);
  }
  sourceContext(owner: string) {
    return `${this.sourceEpoch}:${this.ownerEpochs.get(owner) ?? 0}`;
  }
  revokeAllSources() {
    this.sourceEpoch++;
    this.ownerEpochs.clear();
    this.selections.clear();
    this.previews.clear();
  }
  private async exclusive<T>(task: () => Promise<T>): Promise<T> {
    this.writable();
    if (this.active) reject("已有本机管理操作进行中，请核对原回执。", 409);
    // Reserve before any asynchronous IO or callbacks can reenter.
    const slot = { promise: Promise.resolve() as Promise<unknown>, requestId: undefined as string | undefined };
    this.active = slot;
    const preparation = Promise.resolve().then(task);
    slot.promise = preparation;
    try {
      return (await preparation) as T;
    } finally {
      if (this.active === slot && slot.promise === preparation) this.active = undefined;
    }
  }
  private launch(record: LocalServerOperation, task: () => Promise<Partial<LocalServerOperation>>) {
    const slot = this.active!;
    slot.requestId = record.requestId;
    slot.promise = Promise.resolve()
      .then(async () => {
        let outcome: LocalServerOperation;
        try {
          outcome = { ...record, ...(await task()), state: "confirmed", updatedAt: new Date().toISOString() };
        } catch {
          outcome = {
            ...record,
            state: "unknown",
            reason: record.action === "install" ? "copy-unconfirmed" : "command-unconfirmed",
            updatedAt: new Date().toISOString(),
          };
        }
        // An outcome-write failure also remains unknown on reopen. Never replay the original operation.
        await this.ledger.finish(outcome);
      })
      .finally(() => {
        if (this.active === slot) this.active = undefined;
      });
    // Keep lifecycle ownership without an unhandled rejection; drain still observes failure.
    void slot.promise.catch(() => {});
  }
  async selectPackage(
    path: string,
    owner: string,
    context = this.sourceContext(owner),
  ): Promise<LocalPackageSelection> {
    this.writable();
    this.prune();
    if (!absolute(path) || !owner || this.selections.size >= 100)
      reject("请重新通过本机专用目录选择器选择完整安装包。", 400);
    if (context !== this.sourceContext(owner)) reject("本机来源授权已失效。", 409);
    const source = await validateServerPackage(path);
    if (this.sealed || context !== this.sourceContext(owner)) reject("本机来源授权已失效。", 409);
    const selectionId = randomUUID();
    this.selections.set(selectionId, { owner, source, expires: Date.now() + 600000 });
    return { selectionId, path, source: summary(source) };
  }
  async previewInstall(selectionId: string, owner: string): Promise<LocalInstallPreview> {
    this.writable();
    this.prune();
    const selected = this.selections.get(selectionId);
    if (!selected || selected.owner !== owner || this.previews.size >= 100)
      reject("包选择授权已失效，请重新选择。", 409);
    await assertServerPackageUnchanged(selected.source);
    if (this.selections.get(selectionId) !== selected || this.sealed) reject("包选择授权已失效。", 409);
    const requestId = randomUUID(),
      previewId = randomUUID(),
      expires = Date.now() + 600000;
    const value = {
      previewId,
      requestId,
      directory: join(this.installationDirectory, requestId),
      source: summary(selected.source),
      expiresAt: new Date(expires).toISOString(),
    };
    this.previews.set(previewId, { ...selected, expires, value });
    return structuredClone(value);
  }
  async install(input: unknown, owner: string): Promise<LocalServerOperation> {
    const body = object(input, ["previewId", "requestId"]);
    if (!localOperationId(body.previewId) || !localOperationId(body.requestId)) reject("安装请求身份无效。", 400);
    const requestId = body.requestId;
    return this.exclusive(async () => {
      if (await this.ledger.get(requestId)) reject("原安装已提交，请只读核对。", 409);
      this.prune();
      const preview = this.previews.get(body.previewId as string);
      if (!preview || preview.owner !== owner || preview.value.requestId !== requestId)
        reject("安装预览授权已失效。", 409);
      await assertServerPackageUnchanged(preview.source);
      if (this.previews.get(body.previewId as string) !== preview || this.sealed) reject("安装预览授权已失效。", 409);
      await privateDirectory(this.installationDirectory);
      const record: LocalServerOperation = {
        requestId,
        installId: requestId,
        action: "install",
        state: "sending",
        createdAt: new Date().toISOString(),
        directory: preview.value.directory,
        source: preview.value.source,
      };
      await this.ledger.begin(record);
      this.previews.delete(body.previewId as string);
      this.launch(record, async () => {
        await copyServerPackageToNewDirectory(preview.source, record.directory!);
        return {};
      });
      return structuredClone(record);
    });
  }
  async receipt(requestId: string) {
    if (!localOperationId(requestId)) reject("原操作身份无效。", 400);
    return this.ledger.get(requestId, this.active?.requestId === requestId);
  }
  async operations(kind: "install" | "service", after?: string) {
    if (kind !== "install" && kind !== "service") reject("记录类型无效。", 400);
    const page = await this.ledger.list(kind, after);
    return {
      ...page,
      operations: page.operations.map((item) =>
        this.active?.requestId === item.requestId && item.reason === "interrupted"
          ? { ...item, state: "sending" as const, reason: undefined }
          : item,
      ),
    };
  }
  private async installed(installId: string) {
    this.supported();
    if (!localOperationId(installId)) reject("安装身份无效。", 400);
    const original = await this.ledger.get(installId);
    if (
      !original ||
      original.action !== "install" ||
      original.directory !== join(this.installationDirectory, installId) ||
      !original.source
    )
      reject("没有该本机安装的原始记录。", 404);
    const source = await validateServerPackage(original.directory);
    if (source.bundleHash !== original.source.bundleHash || source.buildId !== original.source.buildId)
      reject("已安装包与原意图不符；不会执行。", 409);
    return source;
  }
  async inspectInstallation(installId: string) {
    const source = await this.installed(installId);
    return { installId, directory: source.directory, source: summary(source) };
  }
  private arguments(action: "status" | "start" | "stop", instanceId?: string) {
    if (Buffer.byteLength(join(this.dataDirectory, "runtime-control.sock")) > 100)
      reject("当前profile路径过长，独立Server私有控制socket不能安全启动。", 422);
    return [
      "service",
      action,
      "--data-dir",
      this.dataDirectory,
      "--role",
      "primary",
      ...(action === "start" ? ["--token-file", join(this.dataDirectory, "token"), "--port", "0"] : []),
      ...(instanceId ? ["--instance-id", instanceId] : []),
    ];
  }
  status(installId: string): Promise<LocalServiceStatus> {
    if (this.sealed) return Promise.reject(Object.assign(Error("本机管理正在关闭。"), { statusCode: 503 }));
    if (this.statusReads.size >= 8)
      return Promise.reject(Object.assign(Error("本机状态读取过多。"), { statusCode: 429 }));
    const result = this.readStatus(installId);
    this.statusReads.add(result);
    void result.finally(() => this.statusReads.delete(result)).catch(() => {});
    return result;
  }
  private async readStatus(installId: string): Promise<LocalServiceStatus> {
    const source = await this.installed(installId);
    const directory = await privateDirectoryIdentity(this.dataDirectory);
    if (this.sealed) reject("本机管理正在关闭。", 503);
    const status = localCliStatus(
      await this.runner(join(source.directory, "cwb-server"), this.arguments("status")),
      "status",
    );
    const final = await privateDirectoryIdentity(this.dataDirectory);
    if (directory?.dev !== final?.dev || directory?.ino !== final?.ino)
      reject("独立Server目录身份变化，请重新核对。", 409);
    this.observed =
      directory && status.instanceId ? { installId, status, directory, expires: Date.now() + 600000 } : undefined;
    return status;
  }
  async command(input: unknown): Promise<LocalServerOperation> {
    const body = object(input, ["requestId", "installId", "action", "expectedInstanceId"]);
    if (
      !localOperationId(body.requestId) ||
      !localOperationId(body.installId) ||
      !["start", "stop"].includes(body.action as string) ||
      (body.action === "stop" ? !localOperationId(body.expectedInstanceId) : body.expectedInstanceId !== undefined)
    )
      reject("独立Server启停参数无效。", 400);
    const requestId = body.requestId,
      installId = body.installId,
      action = body.action as "start" | "stop";
    return this.exclusive(async () => {
      if (await this.ledger.get(requestId)) reject("原操作已提交，请只读核对，不会重发。", 409);
      const source = await this.installed(installId),
        executable = join(source.directory, "cwb-server");
      const directory = await privateDirectoryIdentity(this.dataDirectory);
      const observed = this.observed;
      if (
        action === "stop" &&
        (!directory ||
          !observed ||
          observed.installId !== installId ||
          observed.expires <= Date.now() ||
          observed.status.instanceId !== body.expectedInstanceId ||
          observed.directory.dev !== directory.dev ||
          observed.directory.ino !== directory.ino)
      )
        reject("请先显式核对管理专用profile的当前primary实例，再停止该实例。", 409);
      const current = localCliStatus(await this.runner(executable, this.arguments("status")), "status");
      if (action === "start" && current.phase !== "stopped")
        reject("独立Server已有实例，请先核对或明确停止原实例。", 409);
      if (
        action === "stop" &&
        (current.pid !== observed?.status.pid ||
          current.address !== observed?.status.address ||
          current.role !== "primary" ||
          current.instanceId !== body.expectedInstanceId ||
          current.phase === "stopped")
      )
        reject("独立Server实例不匹配，未停止。", 409);

      if (this.sealed) reject("本机管理正在关闭。", 503);
      if (action === "start") await privateDirectory(this.dataDirectory);
      const beforeWrite = await privateDirectoryIdentity(this.dataDirectory);
      if (directory && (beforeWrite?.dev !== directory.dev || beforeWrite?.ino !== directory.ino))
        reject("独立Server目录身份变化，未发送控制操作。", 409);
      const record: LocalServerOperation = {
        requestId,
        installId,
        action,
        state: "sending",
        createdAt: new Date().toISOString(),
        ...(action === "stop" ? { expectedInstanceId: body.expectedInstanceId as string } : {}),
      };
      await this.ledger.begin(record);
      this.launch(record, async () => {
        await assertServerPackageUnchanged(source);
        const status = localCliStatus(
          await this.runner(executable, this.arguments(action, record.expectedInstanceId)),
          action,
        );
        if (
          action === "stop" &&
          (status.instanceId !== current.instanceId || status.pid !== current.pid || status.address !== current.address)
        )
          throw Error("Original instance stop unconfirmed");
        return { status };
      });
      return structuredClone(record);
    });
  }
  async detect(after?: string): Promise<LocalServerDetection> {
    const programs: LocalServerDetection["programs"] = {};
    const directories = [...new Set((process.env.PATH ?? "").split(":").filter(absolute))].slice(0, 64);
    for (const [key, name] of [
      ["node", "node"],
      ["codex", "codex"],
      ["claude", "claude"],
      ["server", "cwb-server"],
    ] as const) {
      for (const directory of directories) {
        const path = join(directory, name);
        try {
          // macOS engine and Node metadata can point at executable shims or symlinks.
          const info = await (this.platform === "darwin" && key !== "server" ? stat(path) : lstat(path));
          if (!info.isFile()) continue;
          await access(path, constants.X_OK);
          programs[key] = path;
          break;
        } catch {
          /* Missing candidates are metadata, not startup failure. */
        }
      }
    }
    const page = await this.operations("install", after);
    return {
      platform: this.platform,
      architecture: this.architecture,
      supported: this.platform === "linux" && this.architecture === "x64",
      programs,
      installations: page.operations,
      ...(page.next ? { next: page.next } : {}),
    };
  }
  async sealAndDrain() {
    this.sealed = true;
    this.revokeAllSources();
    // This drains only local copy / CLI children, never stops an independent daemon.
    let failed = false;
    while (this.active) {
      const result = await Promise.allSettled([this.active.promise]);
      if (result.some((item) => item.status === "rejected")) failed = true;
    }
    await Promise.allSettled(this.statusReads);
    if (failed) throw Error("本机管理任务收尾回执未确认；保留原记录，请核对后重试退出。");
  }
  resumeAfterCancelledQuit() {
    if (this.active || this.statusReads.size) reject("本机任务仍在收尾，不能恢复管理操作。", 409);
    this.sealed = false;
  }
}
