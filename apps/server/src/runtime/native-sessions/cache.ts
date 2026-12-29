import type { NativeIndexObservation } from "./watch.js";
import { createHash } from "node:crypto";
import type {
  NativeHistoryItem,
  NativeHistoryRecords,
  NativeSessionAssociation,
  NativeSessionCacheTarget,
  NativeSessionCacheView,
} from "@cwb/runtime-core";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import { RuntimeServiceError } from "../service-errors.js";
import type { NativeHistoryService } from "./history.js";
import type { NativeSessionService } from "./service.js";

type Status = NativeSessionCacheView["state"];
type Listener = (view: NativeSessionCacheView) => void;
interface Tracking {
  status: Status;
  generation: number;
  observation: number;
  readers: number;
  listeners: Map<symbol, Listener>;
  dispose?: () => void;
  installing?: Promise<void>;
  opening?: Promise<NativeSessionCacheView>;
  timer?: ReturnType<typeof setTimeout>;
  dirty: boolean;
  watchPath?: string;
  recovering?: boolean;
  indexObservation: NativeIndexObservation;
  watching?: NativeSessionCacheView["watching"];
  watchRevision: number;
  lastPublished?: string;
}
const debounceMs = 180;

function displayItem(value: NativeHistoryItem): NativeHistoryItem {
  if (value.kind === "tool")
    return { kind: "tool", tool: value.tool, ...(value.status ? { status: value.status } : {}) };
  return {
    kind: value.kind,
    text: value.text,
    ...(value.hasImage ? { hasImage: true } : {}),
    ...(value.embeddedImages?.length ? { embeddedImages: value.embeddedImages } : {}),
    ...(value.truncated ? { truncated: true } : {}),
  };
}
export function displayRecords({
  session,
  turns,
  traceTimes,
  hasOtherBranches,
}: NativeHistoryRecords): NativeHistoryRecords {
  const { nativeId, cwd, title, firstPrompt, updatedAt, provider, archived } = session;
  return {
    session: {
      nativeId,
      cwd,
      title,
      firstPrompt,
      archived,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
      ...(provider !== undefined ? { provider } : {}),
    },
    turns: turns.map(({ items }) => ({ items: items.map(displayItem) })),
    ...(hasOtherBranches ? { hasOtherBranches } : {}),
    ...(traceTimes?.length ? { traceTimes: traceTimes.slice(-10_000) } : {}),
  };
}

export function nativeCacheVersion(body: NativeHistoryRecords) {
  const { updatedAt: _, ...stableSession } = body.session;
  return createHash("sha256")
    .update(JSON.stringify([stableSession, body.turns, ...(body.hasOtherBranches ? [true] : [])]))
    .digest("hex");
}

export class NativeSessionCacheService {
  private readonly tracked = new Map<string, Tracking>();
  private closed = false;

  constructor(
    private readonly options: {
      links: NativeSessionService;
      history: Pick<NativeHistoryService, "readAssociated" | "watchAssociated">;
      ledger: RuntimeStorage["nativeSessions"];
      write<T>(operation: () => T): T;
    },
  ) {}

  read(target: NativeSessionCacheTarget): NativeSessionCacheView {
    this.options.links.read(target.source, target.associationId);
    return this.view(target.associationId);
  }

  refresh(
    target: NativeSessionCacheTarget,
    verified?: (records: Awaited<ReturnType<NativeHistoryService["readAssociated"]>>) => void,
  ): Promise<NativeSessionCacheView> {
    const association = this.options.links.read(target.source, target.associationId);
    const tracking = this.tracking(association.id);
    const fixed = this.target(association);
    if (tracking.listeners.size) void this.install(fixed, tracking);
    return this.load(fixed, tracking, undefined, verified);
  }

  open(target: NativeSessionCacheTarget, onChange: Listener) {
    const association = this.options.links.read(target.source, target.associationId);
    const fixed = this.target(association);
    const tracking = this.tracking(association.id);
    const token = Symbol();
    const first = !tracking.listeners.size;
    tracking.listeners.set(token, onChange);
    const observation = tracking.observation;
    if (first) {
      const opening = this.install(fixed, tracking)
        .then(() =>
          this.active(fixed, tracking, observation)
            ? this.load(fixed, tracking, observation)
            : { associationId: association.id, state: "unverified" as const },
        )
        .finally(() => {
          if (tracking.opening === opening) tracking.opening = undefined;
        });
      tracking.opening = opening;
    }
    const ready = tracking.opening ?? Promise.resolve(this.view(association.id));
    return {
      ready,
      close: () => {
        if (tracking.listeners.delete(token) && !tracking.listeners.size) this.dispose(tracking);
      },
    };
  }

  releaseAssociation(id: string) {
    const tracking = this.tracked.get(id);
    if (!tracking) return;
    this.tracked.delete(id);
    tracking.listeners.clear();
    this.dispose(tracking);
  }

  close() {
    this.closed = true;
    for (const id of this.tracked.keys()) this.releaseAssociation(id);
  }

  private target(association: NativeSessionAssociation): NativeSessionCacheTarget {
    const { deviceId, engine, environmentId, id } = association;
    return { source: { deviceId, engine, environmentId }, associationId: id };
  }

  private tracking(id: string) {
    if (this.closed) throw new RuntimeServiceError("原生会话同步已关闭。", 503);
    let value = this.tracked.get(id);
    if (!value) {
      value = {
        status: "unverified",
        generation: 0,
        observation: 0,
        readers: 0,
        dirty: false,
        indexObservation: new Map(),
        watchRevision: 0,
        listeners: new Map(),
      };
      this.tracked.set(id, value);
    }
    return value;
  }

  private view(
    associationId: string,
    state = this.tracked.get(associationId)?.status ?? "unverified",
  ): NativeSessionCacheView {
    const cache = this.options.ledger.cache(associationId);
    const watching = this.tracked.get(associationId)?.watching;
    return { associationId, state, ...(cache ? { cache } : {}), ...(watching ? { watching } : {}) };
  }

  private active(target: NativeSessionCacheTarget, tracking: Tracking, observation?: number) {
    return (
      !this.closed &&
      this.tracked.get(target.associationId) === tracking &&
      (observation === undefined || (tracking.observation === observation && tracking.listeners.size > 0))
    );
  }

  private dispose(tracking: Tracking) {
    tracking.observation++;
    tracking.dispose?.();
    tracking.dispose = undefined;
    tracking.installing = undefined;
    tracking.opening = undefined;
    clearTimeout(tracking.timer);
    tracking.timer = undefined;
    tracking.dirty = false;
    tracking.watching = undefined;
    tracking.lastPublished = undefined;
    tracking.recovering = undefined;
    tracking.indexObservation = new Map();
    tracking.watchRevision++;
  }

  private install(target: NativeSessionCacheTarget, tracking: Tracking) {
    if (tracking.dispose) return Promise.resolve();
    if (tracking.installing) return tracking.installing;
    const observation = tracking.observation;
    const watchRevision = ++tracking.watchRevision;
    const active = () => this.active(target, tracking, observation) && tracking.watchRevision === watchRevision;
    const lost = () => {
      if (!active()) return;
      tracking.dispose = undefined;
      tracking.watchRevision++;
      this.setWatching(target, tracking, "unavailable");
      this.schedule(target, tracking);
    };
    const request = this.options.history
      .watchAssociated(
        target,
        () => {
          if (active()) this.schedule(target, tracking);
        },
        lost,
        tracking.watchPath,
        tracking.recovering,
        tracking.indexObservation,
      )
      .then(
        (dispose) => {
          if (active()) {
            tracking.dispose = dispose;
            this.setWatching(target, tracking, tracking.watchPath ? "active" : "unavailable");
          } else dispose();
        },
        () => {
          if (active()) this.setWatching(target, tracking, "unavailable");
        },
      )
      .finally(() => {
        if (tracking.installing === request) tracking.installing = undefined;
      });
    tracking.installing = request;
    return request;
  }

  private setWatching(target: NativeSessionCacheTarget, tracking: Tracking, state: NativeSessionCacheView["watching"]) {
    if (tracking.watching === state) return;
    tracking.watching = state;
    this.publish(tracking, this.view(target.associationId));
  }

  private publish(tracking: Tracking, view: NativeSessionCacheView) {
    if (!tracking.listeners.size) return;
    const signature = JSON.stringify([view.state, view.watching, view.cache?.version, view.cache?.session.updatedAt]);
    if (tracking.lastPublished === signature) return;
    tracking.lastPublished = signature;
    for (const listener of tracking.listeners.values()) {
      try {
        listener(view);
      } catch {
        /* A viewer cannot disrupt authority or another viewer. */
      }
    }
  }

  private schedule(target: NativeSessionCacheTarget, tracking: Tracking) {
    tracking.dirty = true;
    if (tracking.timer || tracking.readers) return;
    const observation = tracking.observation;
    tracking.timer = setTimeout(() => {
      tracking.timer = undefined;
      if (tracking.readers) return;
      tracking.dirty = false;
      if (this.active(target, tracking, observation)) void this.load(target, tracking, observation).catch(() => {});
    }, debounceMs);
    tracking.timer.unref();
  }

  private async load(
    target: NativeSessionCacheTarget,
    tracking: Tracking,
    observation?: number,
    verified?: (records: Awaited<ReturnType<NativeHistoryService["readAssociated"]>>) => void,
  ): Promise<NativeSessionCacheView> {
    const { associationId } = target;
    const generation = ++tracking.generation;
    tracking.readers++;
    try {
      let status: Status = "ready";
      let records: Awaited<ReturnType<NativeHistoryService["readAssociated"]>> | undefined;
      try {
        records = await this.options.history.readAssociated(target);
      } catch (error) {
        status =
          error instanceof RuntimeServiceError && error.statusCode === 404
            ? "missing"
            : error instanceof RuntimeServiceError && error.statusCode === 409
              ? "source-changed"
              : "unavailable";
      }
      if (!this.active(target, tracking, observation)) return { associationId, state: "unverified" };
      if (generation !== tracking.generation) return this.view(associationId, "unverified");
      const association = this.options.links.read(target.source, associationId);
      const previous = this.view(associationId);
      if (records) {
        if (records.session.nativeId !== association.nativeId || records.session.cwd !== association.cwd)
          status = "source-changed";
        else {
          const body = displayRecords(records);
          const version = nativeCacheVersion(body);
          const sameTiming = JSON.stringify(previous.cache?.traceTimes) === JSON.stringify(body.traceTimes);
          if (
            previous.cache?.version === version &&
            sameTiming &&
            previous.cache.session.updatedAt === body.session.updatedAt
          )
            this.options.write(() => this.options.ledger.reconcileDirectoryTitle(associationId, body.session));
          else if (
            !this.options.write(() =>
              this.options.ledger.saveCache(associationId, {
                ...body,
                version,
                confirmedAt: previous.cache?.version === version ? previous.cache.confirmedAt : Date.now(),
              }),
            )
          )
            return { associationId, state: "unverified" };
        }
      }
      tracking.status = status;
      const path = status === "ready" ? (records?.watchPath ?? tracking.watchPath) : tracking.watchPath;
      const recovering = !path && (status === "missing" || status === "unavailable");
      if (path !== tracking.watchPath || recovering !== !!tracking.recovering) {
        tracking.watchPath = path;
        tracking.recovering = recovering;
        tracking.dispose?.();
        tracking.dispose = undefined;
        tracking.installing = undefined;
        tracking.watchRevision++;
      }
      if (tracking.listeners.size && !tracking.dispose) await this.install(target, tracking);
      if (!this.active(target, tracking, observation) || generation !== tracking.generation)
        return { associationId, state: "unverified" };
      const current = this.view(associationId);
      if (status === "ready" && records) verified?.(records);
      if (previous.state !== current.state || previous.cache?.version !== current.cache?.version)
        this.publish(tracking, current);
      return current;
    } finally {
      tracking.readers--;
      if (tracking.listeners.size && tracking.dirty) this.schedule(target, tracking);
    }
  }
}
