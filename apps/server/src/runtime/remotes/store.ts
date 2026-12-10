import type { DirectRemoteHost, SshRemoteHost, RemoteMutation, RemoteResultRef, RemoteReview } from "@cwb/runtime-core";
import { isDeepStrictEqual } from "node:util";
import { PrivateResourceFile } from "../resources/private-file.js";
import {
  RemoteError,
  validMutation,
  validReview,
  validHost,
  validOperation,
  record,
  uuid,
  type RemoteHost,
  type RemoteOperation,
} from "./types.js";
interface Document {
  version: 1;
  hosts: RemoteHost[];
  operations: RemoteOperation[];
  runtimeOperations?: RemoteMutation[];
  reviews?: RemoteReview[];
  removed?: Record<string, string>;
  boundInstances?: Record<string, string>;
}
function valid(value: unknown): value is Document {
  return (
    record(value) &&
    Object.keys(value).every((key) =>
      ["hosts", "operations", "version", "runtimeOperations", "reviews", "removed", "boundInstances"].includes(key),
    ) &&
    (value.reviews === undefined ||
      (Array.isArray(value.reviews) &&
        value.reviews.every(validReview) &&
        new Set(value.reviews.map((review) => review.hostId)).size === value.reviews.length &&
        Array.isArray(value.hosts) &&
        value.reviews.every((review) => (value.hosts as RemoteHost[]).some((host) => host.id === review.hostId)))) &&
    value.version === 1 &&
    Array.isArray(value.hosts) &&
    value.hosts.every(validHost) &&
    [value.removed, value.boundInstances].every(
      (data, index) =>
        data === undefined ||
        (record(data) &&
          Object.entries(data).every(
            ([id, entry]) =>
              (value.hosts as RemoteHost[]).some((host) => host.id === id) &&
              (index === 1 ? uuid(entry) : typeof entry === "string" && Number.isFinite(Date.parse(entry))),
          )),
    ) &&
    new Set(value.hosts.map((host) => host.id)).size === value.hosts.length &&
    Array.isArray(value.operations) &&
    value.operations.every(validOperation) &&
    new Set(value.operations.map((op) => op.operationId)).size === value.operations.length &&
    value.operations.every((op) => (value.hosts as RemoteHost[]).some((host) => host.id === op.hostId)) &&
    (value.runtimeOperations === undefined ||
      (Array.isArray(value.runtimeOperations) &&
        value.runtimeOperations.every(validMutation) &&
        new Set(value.runtimeOperations.map((op) => op.requestId)).size === value.runtimeOperations.length &&
        value.runtimeOperations.every(
          (op) =>
            (value.hosts as RemoteHost[]).some((host) => host.id === op.hostId) &&
            !(value.operations as RemoteOperation[]).some((old) => old.operationId === op.requestId),
        )))
  );
}
/** Only nonsecret registration metadata and write-before-dispatch lifecycle intentions live here. */
export class RemoteHostStore {
  private readonly file: PrivateResourceFile<Document>;
  private recovered = false;
  constructor(readonly directory: string) {
    this.file = new PrivateResourceFile(
      directory,
      "hosts.json",
      valid,
      "远端登记无法安全读取；须含有效 API origin 和固定服务端口。旧版缺少这些字段的登记不受支持，文件未修改；请检查配置及权限。",
    );
  }
  private load() {
    const loaded = this.file.load(() => ({ version: 1, hosts: [], operations: [] }));
    if (!this.recovered) {
      const sending =
        loaded.document.operations.some((op) => op.state === "sending") ||
        loaded.document.runtimeOperations?.some((op) => op.state === "sending");
      if (sending) {
        loaded.document.operations = loaded.document.operations.map((op) =>
          op.state === "sending"
            ? {
                ...op,
                state: "unknown",
                updatedAt: new Date().toISOString(),
                error: "本机服务已重启，远端操作结果需核对；不会自动重发。",
              }
            : op,
        );
        if (loaded.document.runtimeOperations)
          loaded.document.runtimeOperations = loaded.document.runtimeOperations.map((op) =>
            op.state === "sending"
              ? {
                  ...op,
                  state: "unknown",
                  updatedAt: new Date().toISOString(),
                  error: "本机服务已重启，远端请求结果需核对；不会自动重发。",
                }
              : op,
          );
        this.file.save(loaded.document, loaded.hash);
        loaded.hash = this.file.load(() => loaded.document).hash;
      }
      this.recovered = true;
    }
    return loaded;
  }
  hosts() {
    const { hosts, removed } = this.load().document;
    return hosts.filter(({ id }) => !removed?.[id]);
  }
  historySources() {
    const { hosts, removed } = this.load().document;
    return hosts.map(({ id, name }) => ({ hostId: id, name, ...(removed?.[id] ? { removedAt: removed[id] } : {}) }));
  }
  remove(id: string) {
    const { document, hash } = this.load();
    if (document.removed?.[id]) return;
    this.host(id);
    (document.removed ??= {})[id] = new Date().toISOString();
    this.file.save(document, hash);
  }
  isRemoved(id: string) {
    return !!this.load().document.removed?.[id];
  }
  boundInstance(id: string) {
    this.host(id);
    return this.load().document.boundInstances?.[id];
  }
  bindInstance(id: string, instanceId: string) {
    this.host(id);
    const { document, hash } = this.load();
    if (document.boundInstances?.[id] === instanceId) return;
    (document.boundInstances ??= {})[id] = instanceId;
    this.file.save(document, hash);
  }
  host(id: string) {
    const host = this.hosts().find((host) => host.id === id);
    if (!host) throw new RemoteError("远端主机未登记。", 404);
    return host;
  }
  register(host: RemoteHost) {
    const { document, hash } = this.load(),
      existing = document.hosts.find((value) => value.id === host.id);
    if (existing) {
      if (document.removed?.[host.id]) throw new RemoteError("设备已解除登记，请使用新的登记 ID。", 409);
      if (!isDeepStrictEqual(existing, host)) throw new RemoteError("主机 ID 已登记了不同配置。", 409);
      return existing;
    }
    if (!validHost(host)) throw new RemoteError("主机配置无效。", 400);
    document.hosts.push(host);
    this.file.save(document, hash);
    return host;
  }
  saveDirect(host: DirectRemoteHost) {
    const { document, hash } = this.load();
    const index = document.hosts.findIndex((value) => value.id === host.id);
    if (document.removed?.[host.id]) throw new RemoteError("设备已解除登记，请使用新的登记 ID。", 409);
    if (!validHost(host) || (index !== -1 && document.hosts[index]?.kind !== "direct"))
      throw new RemoteError("设备配置与已登记设备不一致。", 409);
    if (index < 0) document.hosts.push(host);
    else {
      if (isDeepStrictEqual(document.hosts[index], host)) return;
      document.hosts[index] = host;
    }
    this.file.save(document, hash);
  }
  saveSsh(host: SshRemoteHost) {
    const { document, hash } = this.load();
    const index = document.hosts.findIndex((value) => value.id === host.id);
    const existing = document.hosts[index];
    if (!existing || !validHost(host)) throw new RemoteError("已登记设备配置已变化。", 409);
    const next = existing.kind === "direct" ? { ...existing, ssh: host } : host;
    if (isDeepStrictEqual(existing, next)) return existing;
    document.hosts[index] = next;
    this.file.save(document, hash);
    return next;
  }
  historyMutations(hostId: string, instanceId?: string) {
    return (this.load().document.runtimeOperations ?? []).filter(
      (item) => item.hostId === hostId && (!instanceId || item.instanceId === instanceId),
    );
  }
  historyOperations(hostId: string, instanceId?: string) {
    return this.load().document.operations.filter(
      (item) =>
        item.hostId === hostId &&
        (!instanceId || item.instanceId === instanceId || item.runtime?.instanceId === instanceId),
    );
  }
  operations(hostId: string) {
    this.host(hostId);
    return this.load().document.operations.filter((op) => op.hostId === hostId);
  }
  begin(intent: Omit<RemoteOperation, "state" | "createdAt" | "updatedAt">) {
    const { document, hash } = this.load(),
      existing = document.operations.find((op) => op.operationId === intent.operationId);
    if (document.runtimeOperations?.some((op) => op.requestId === intent.operationId))
      throw new RemoteError("操作 ID 已用于远端业务请求。", 409);
    if (existing) {
      if (
        existing.hostId !== intent.hostId ||
        existing.hostRevision !== intent.hostRevision ||
        existing.type !== intent.type ||
        existing.instanceId !== intent.instanceId
      )
        throw new RemoteError("操作 ID 已用于另一项意图。", 409);
      return { operation: existing, fresh: false };
    }
    const now = new Date().toISOString(),
      operation: RemoteOperation = { ...intent, state: "sending", createdAt: now, updatedAt: now };
    if (!validOperation(operation)) throw new RemoteError("远端操作配置无效。", 400);
    document.operations.push(operation);
    this.file.save(document, hash);
    return { operation, fresh: true };
  }
  finish(
    id: string,
    state: Exclude<RemoteOperation["state"], "sending">,
    error?: string,
    runtime?: RemoteOperation["runtime"],
  ) {
    const { document, hash } = this.load(),
      index = document.operations.findIndex((op) => op.operationId === id);
    if (index < 0) throw new RemoteError("远端操作意图不存在。", 404);
    const value = document.operations[index];
    if (value.state !== "sending") return value;
    const operation: RemoteOperation = {
      ...value,
      state,
      updatedAt: new Date().toISOString(),
      ...(error ? { error } : {}),
      ...(runtime ? { runtime } : {}),
    };
    if (!validOperation(operation)) throw new RemoteError("远端操作结果无效。", 422);
    document.operations[index] = operation;
    this.file.save(document, hash);
    return operation;
  }
  runtimeOperations(hostId: string, instanceId?: string) {
    this.host(hostId);
    return (this.load().document.runtimeOperations ?? []).filter(
      (op) => op.hostId === hostId && (!instanceId || op.instanceId === instanceId),
    );
  }
  runtimeOperation(requestId: string) {
    return this.load().document.runtimeOperations?.find((op) => op.requestId === requestId);
  }
  beginRuntime(
    intent: Pick<
      RemoteMutation,
      | "requestId"
      | "hostId"
      | "instanceId"
      | "action"
      | "target"
      | "requestHash"
      | "nativeRequestHash"
      | "engineImport"
      | "mcpImport"
      | "cronManual"
    >,
  ) {
    const { document, hash } = this.load();
    if (document.operations.some((op) => op.operationId === intent.requestId))
      throw new RemoteError("请求 ID 已用于远端生命周期操作。", 409);
    const existing = document.runtimeOperations?.find((op) => op.requestId === intent.requestId);
    if (existing) {
      if (
        existing.hostId !== intent.hostId ||
        existing.instanceId !== intent.instanceId ||
        existing.action !== intent.action ||
        existing.target !== intent.target ||
        existing.requestHash !== intent.requestHash
      )
        throw new RemoteError("请求 ID 已用于不同的远端请求。", 409);
      return { operation: existing, fresh: false };
    }
    const now = new Date().toISOString(),
      operation: RemoteMutation = { ...intent, state: "sending", createdAt: now, updatedAt: now };
    if (!validMutation(operation)) throw new RemoteError("远端请求意图无效。", 400);
    (document.runtimeOperations ??= []).push(operation);
    this.file.save(document, hash);
    return { operation, fresh: true };
  }
  finishRuntime(
    requestId: string,
    state: "accepted" | "rejected" | "unknown",
    error?: string,
    resultRef?: RemoteResultRef,
    statusCode?: number,
  ) {
    const { document, hash } = this.load(),
      index = document.runtimeOperations?.findIndex((op) => op.requestId === requestId) ?? -1;
    if (index < 0) throw new RemoteError("远端请求意图不存在。", 404);
    const current = document.runtimeOperations![index];
    if (current.state !== "sending") return current;
    const operation: RemoteMutation = {
      ...current,
      state,
      updatedAt: new Date().toISOString(),
      ...(error ? { error } : {}),
      ...(resultRef ? { resultRef } : {}),
      ...(statusCode === undefined ? {} : { statusCode }),
    };
    if (!validMutation(operation)) throw new RemoteError("远端请求结果格式无效。", 422);
    document.runtimeOperations![index] = operation;
    this.file.save(document, hash);
    return operation;
  }
  confirmRuntimeProject(requestId: string, nativeRequestHash: string, reference: RemoteResultRef) {
    return this.confirmRuntimeIntent(requestId, nativeRequestHash, reference);
  }
  confirmRuntimeIntent(requestId: string, nativeRequestHash: string, reference: RemoteResultRef) {
    const { document, hash } = this.load(),
      index = document.runtimeOperations?.findIndex((op) => op.requestId === requestId) ?? -1;
    if (index < 0) throw new RemoteError("原请求不存在。", 404);
    const current = document.runtimeOperations![index];
    if (
      !["createProject", "updateProject", "startConversation", "saveExecutionPreferences"].includes(current.action) ||
      current.nativeRequestHash !== nativeRequestHash ||
      current.state === "rejected"
    )
      throw new RemoteError("原请求未通过意图核对。", 409);
    if (current.state === "accepted") return current;
    const { error: _error, ...rest } = current,
      operation: RemoteMutation = {
        ...rest,
        state: "accepted",
        updatedAt: new Date().toISOString(),
        resultRef: reference,
      };
    if (!validMutation(operation)) throw new RemoteError("原意图核对记录无效。", 422);
    document.runtimeOperations![index] = operation;
    this.file.save(document, hash);
    return operation;
  }
  pendingReview(hostId: string) {
    return this.load().document.reviews?.find((review) => review.hostId === hostId && review.needsReview);
  }
  recordReviews(reviews: RemoteReview[]) {
    if (!reviews.length) return;
    const { document, hash } = this.load();
    if (!reviews.every(validReview)) throw new RemoteError("待核对记录格式无效。", 422);
    document.reviews = [
      ...(document.reviews ?? []).filter((old) => !reviews.some((review) => review.hostId === old.hostId)),
      ...reviews,
    ];
    this.file.save(document, hash);
  }
  resolveReview(hostId: string) {
    const { document, hash } = this.load(),
      review = document.reviews?.find((review) => review.hostId === hostId && review.needsReview);
    if (!review) return;
    review.needsReview = false;
    review.resolvedAt = new Date().toISOString();
    this.file.save(document, hash);
  }
}
