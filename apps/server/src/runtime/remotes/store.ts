import { isDeepStrictEqual } from "node:util";
import { PrivateResourceFile } from "../resources/private-file.js";
import { RemoteError, validHost, validOperation, record, type RemoteHost, type RemoteOperation } from "./types.js";
interface Document {
  version: 1;
  hosts: RemoteHost[];
  operations: RemoteOperation[];
}
function valid(value: unknown): value is Document {
  return (
    record(value) &&
    Object.keys(value).sort().join(",") === "hosts,operations,version" &&
    value.version === 1 &&
    Array.isArray(value.hosts) &&
    value.hosts.every(validHost) &&
    new Set(value.hosts.map((host) => host.id)).size === value.hosts.length &&
    Array.isArray(value.operations) &&
    value.operations.every(validOperation) &&
    new Set(value.operations.map((op) => op.operationId)).size === value.operations.length &&
    value.operations.every((op) => (value.hosts as RemoteHost[]).some((host) => host.id === op.hostId))
  );
}
/** Only nonsecret registration metadata and write-before-dispatch lifecycle intentions live here. */
export class RemoteHostStore {
  private readonly file: PrivateResourceFile<Document>;
  private recovered = false;
  constructor(readonly directory: string) {
    this.file = new PrivateResourceFile(directory, "hosts.json", valid);
  }
  private load() {
    const loaded = this.file.load(() => ({ version: 1, hosts: [], operations: [] }));
    if (!this.recovered) {
      const sending = loaded.document.operations.some((op) => op.state === "sending");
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
        this.file.save(loaded.document, loaded.hash);
        loaded.hash = this.file.load(() => loaded.document).hash;
      }
      this.recovered = true;
    }
    return loaded;
  }
  hosts() {
    return this.load().document.hosts;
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
      if (!isDeepStrictEqual(existing, host)) throw new RemoteError("主机 ID 已登记了不同配置。", 409);
      return existing;
    }
    if (!validHost(host)) throw new RemoteError("主机配置无效。", 400);
    document.hosts.push(host);
    this.file.save(document, hash);
    return host;
  }
  operations(hostId: string) {
    this.host(hostId);
    return this.load().document.operations.filter((op) => op.hostId === hostId);
  }
  begin(intent: Omit<RemoteOperation, "state" | "createdAt" | "updatedAt">) {
    const { document, hash } = this.load(),
      existing = document.operations.find((op) => op.operationId === intent.operationId);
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
}
