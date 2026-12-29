import { watch, type FSWatcher } from "node:fs";
import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, sep } from "node:path";
import type { NativeSessionAssociation } from "@cwb/runtime-core";

export type NativeHistoryChange = "history" | "index" | "source";

export async function watchNativeHistory(
  root: string,
  { engine, nativeId }: NativeSessionAssociation,
  path: string | undefined,
  changed: (kind: NativeHistoryChange) => void,
  lost: () => void,
  indexRoot = root,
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

  const close = () => {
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
        changed("index");
      else if (event === "rename" && name === directories.get(root)) replaced();
      else if (!name || (!path && ["sessions", "archived_sessions", "projects"].includes(name))) changed("history");
    });
    attach(dirname(root), (event, name) => {
      if (event === "rename" && name === basename(root)) replaced();
    });
    if (indexRoot !== root) {
      attach(indexRoot, (_event, name) => {
        if (!name || sqliteEvent(name)) changed("index");
      });
      attach(dirname(indexRoot), (event, name) => {
        if (event === "rename" && name === basename(indexRoot)) replaced();
      });
    }
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
