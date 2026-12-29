import { watch, type FSWatcher } from "node:fs";
import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, sep } from "node:path";
import { codexIndexHint } from "@cwb/codex-runtime";
import { watchReturningHistory } from "./watch-recovery.js";
import type { NativeSessionAssociation } from "@cwb/runtime-core";

export type NativeHistoryChange = "history" | "index" | "source";
export type NativeIndexObservation = Map<string, { value: string | null; title: string | null }>;

export async function watchNativeHistory(
  root: string,
  { engine, nativeId }: NativeSessionAssociation,
  path: string | undefined,
  changed: (kind: NativeHistoryChange) => void,
  lost: () => void,
  indexRoot = root,
  recover = false,
  indexVersions: NativeIndexObservation = new Map(),
) {
  const watchers: FSWatcher[] = [];
  const directories = new Map<string, string>();
  if (path) {
    const tail = relative(root, path);
    const [top] = tail.split(sep);
    const correct =
      engine === "claude"
        ? top === "projects" && basename(path) === `${nativeId}.jsonl`
        : (top === "sessions" || top === "archived_sessions") && basename(path).endsWith(`-${nativeId}.jsonl`);
    if (!correct || isAbsolute(tail)) throw Error("Unverified native watch target");
    for (let child = path; dirname(child) !== root; child = dirname(child))
      directories.set(dirname(child), basename(child));
    directories.set(root, top!);
  }

  let closed = false;
  let stopRecovery: (() => void) | undefined;
  let indexTimer: NodeJS.Timeout | undefined;
  let readingIndex = false;
  let pendingIndex = false;
  let retryIndex = false;
  const recordIndex = (hint: NonNullable<Awaited<ReturnType<typeof codexIndexHint>>>, notify: boolean) => {
    const previous = indexVersions.get(hint.kind);
    const currentTitle = Array.from(indexVersions.values()).at(-1)?.title;
    if (notify && (previous ? hint.value !== previous.value : hint.title !== currentTitle)) changed("index");
    indexVersions.delete(hint.kind);
    indexVersions.set(hint.kind, { value: hint.value, title: hint.title });
  };
  const initialIndex = engine === "codex" ? await codexIndexHint(root, nativeId, indexRoot) : undefined;
  if (initialIndex) recordIndex(initialIndex, indexVersions.size > 0);
  let candidate = initialIndex?.kind === "sqlite" ? initialIndex.path : undefined;
  const checkIndex = () => {
    pendingIndex = true;
    if (readingIndex || indexTimer || closed) return;
    indexTimer = setTimeout(async () => {
      indexTimer = undefined;
      pendingIndex = false;
      const retrying = retryIndex;
      retryIndex = false;
      readingIndex = true;
      try {
        const next = await codexIndexHint(root, nativeId, indexRoot);
        if (closed) return;
        if (next === undefined) {
          if (!retrying) {
            retryIndex = true;
            pendingIndex = true;
          }
        } else {
          recordIndex(next, true);
          if (next.kind === "sqlite") candidate = next.path;
        }
      } finally {
        readingIndex = false;
        if (pendingIndex) checkIndex();
      }
    }, 40).unref();
  };

  const close = () => {
    closed = true;
    clearTimeout(indexTimer);
    stopRecovery?.();
    for (const watcher of watchers.splice(0)) watcher.close();
  };
  let failed = false;
  const attach = (directory: string, onEvent: (event: string, name: string | null) => void) => {
    const watcher = watch(directory, { persistent: false }, onEvent);
    watchers.push(watcher);
    watcher.on("error", () => {
      failed = true;
      close();
      lost();
    });
  };
  const replaced = () => {
    failed = true;
    close();
    lost();
  };
  const sqliteEvent = (name: string) => /^state_\d+\.sqlite(?:-wal)?$/.test(name);
  try {
    if (path && !directories.has(dirname(path))) throw Error("Native watch target has no directory");
    for (const [directory, child] of directories) {
      if (directory === root) continue;
      const canonical = await realpath(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
        throw error;
      });
      if (!canonical) continue; // Its closest surviving ancestor remains watched.
      if (canonical !== directory) throw Error("Native watch directory is not canonical");
      if (failed) throw Error("Native history watch was lost during setup");
      attach(directory, (event, name) => {
        if (name && name !== child) return;
        if (event === "rename" && directory !== (path && dirname(path))) replaced();
        else changed("history");
      });
    }
    attach(root, (event, name) => {
      if (name && engine === "codex" && (name === "session_index.jsonl" || (indexRoot === root && sqliteEvent(name))))
        checkIndex();
      else if (event === "rename" && name === directories.get(root)) replaced();
      else if (!name && path) changed("history");
    });
    attach(dirname(root), (event, name) => {
      if (event === "rename" && name === basename(root)) replaced();
    });
    if (indexRoot !== root) {
      attach(indexRoot, (_event, name) => {
        if (!name || sqliteEvent(name)) checkIndex();
      });
      attach(dirname(indexRoot), (event, name) => {
        if (event === "rename" && name === basename(indexRoot)) replaced();
      });
    }
    if (!path && recover)
      stopRecovery = await watchReturningHistory(
        root,
        engine,
        nativeId,
        () => changed("history"),
        () => closed,
        () => candidate,
      );
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
