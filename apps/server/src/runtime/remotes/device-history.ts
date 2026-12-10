import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { RemoteDeviceHistoryRecord } from "@cwb/runtime-core";
import { PrivateResourceFile } from "../resources/private-file.js";
import { record, uuid } from "./types.js";

function valid(value: unknown): value is RemoteDeviceHistoryRecord {
  return (
    record(value) &&
    uuid(value.instanceId) &&
    typeof value.observedAt === "string" &&
    Number.isFinite(Date.parse(value.observedAt)) &&
    Number.isSafeInteger(value.sequence) &&
    typeof value.truncated === "boolean" &&
    Array.isArray(value.projects) &&
    value.projects.every(
      (item: unknown) => record(item) && typeof item.id === "string" && typeof item.name === "string",
    ) &&
    Array.isArray(value.conversations) &&
    value.conversations.every(
      (item: unknown) =>
        record(item) &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        (item.projectId === undefined || typeof item.projectId === "string"),
    )
  );
}
/** Persist only display metadata from previously authenticated observations. */
export class RemoteDeviceHistory {
  private readonly observed = new Map<string, Pick<RemoteDeviceHistoryRecord, "observedAt" | "sequence">>();
  constructor(private readonly directory: string) {}

  private file(hostId: string, instanceId: string) {
    return new PrivateResourceFile<RemoteDeviceHistoryRecord | null>(
      join(this.directory, hostId),
      instanceId + ".json",
      (value): value is RemoteDeviceHistoryRecord | null => value === null || valid(value),
      "无法读取设备的已知历史。",
    );
  }

  list(hostId: string, instanceId?: string) {
    const directory = join(this.directory, hostId);
    let instances: string[];
    try {
      instances = instanceId
        ? [instanceId]
        : readdirSync(directory)
            .map((file) => file.replace(/\.json$/, ""))
            .filter(uuid);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    return instances
      .flatMap((id) => {
        const found = this.file(hostId, id).load(() => null).document;
        return found ? [found] : [];
      })
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  }

  observe(hostId: string, instanceId: string, value: unknown) {
    if (
      !record(value) ||
      value.instanceId !== instanceId ||
      !uuid(hostId) ||
      !uuid(instanceId) ||
      !Number.isSafeInteger(value.sequence) ||
      !Array.isArray(value.projects) ||
      !Array.isArray(value.conversations)
    )
      return;
    const key = hostId + ":" + instanceId;
    const now = new Date();
    const fresh = (prior: Pick<RemoteDeviceHistoryRecord, "observedAt" | "sequence"> | undefined | null) =>
      prior &&
      (prior.sequence > Number(value.sequence) ||
        (prior.sequence === Number(value.sequence) && now.valueOf() - Date.parse(prior.observedAt) < 60_000));
    if (fresh(this.observed.get(key))) return;
    const file = this.file(hostId, instanceId);
    const { document: previous, hash } = file.load(() => null);
    if (previous && fresh(previous)) {
      this.observed.set(key, { observedAt: previous.observedAt, sequence: previous.sequence });
      return;
    }
    const next: RemoteDeviceHistoryRecord = {
      instanceId,
      sequence: Number(value.sequence),
      observedAt: now.toISOString(),
      projects: [],
      conversations: [],
      truncated: false,
    };
    let bytes = 0;
    const add = <T extends object>(items: T[], entry: T) => {
      bytes += Buffer.byteLength(JSON.stringify(entry), "utf8") + 1;
      if (bytes > 850_000) return false;
      items.push(entry);
      return true;
    };
    for (const item of value.projects) {
      if (
        record(item) &&
        typeof item.id === "string" &&
        typeof item.name === "string" &&
        !add(next.projects, { id: item.id, name: item.name })
      ) {
        next.truncated = true;
        break;
      }
    }
    for (const item of value.conversations) {
      if (
        record(item) &&
        !item.purpose &&
        typeof item.id === "string" &&
        !add(next.conversations, {
          id: item.id,
          title: typeof item.title === "string" ? item.title : "会话",
          ...(typeof item.projectId === "string" ? { projectId: item.projectId } : {}),
        })
      ) {
        next.truncated = true;
        break;
      }
    }
    file.save(next, hash);
    this.observed.set(key, { observedAt: next.observedAt, sequence: next.sequence });
  }
}
