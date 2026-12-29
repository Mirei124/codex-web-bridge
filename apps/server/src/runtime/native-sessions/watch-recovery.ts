import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { NativeSessionEngine } from "@cwb/runtime-core";

const interval = 1500;
const recent = new Map<string, Promise<Map<string, string[]>>>();

/** Share a bounded native-layout scan among open associations in the same environment. */
function scan(root: string, engine: NativeSessionEngine) {
  const key = JSON.stringify([root, engine]);
  const existing = recent.get(key);
  if (existing) return existing;
  const paths = new Map<string, string[]>();
  const entries = async (folder: string) => {
    // readdir follows symlinks, so only traverse real directories from the verified root.
    if (!(await lstat(folder).catch(() => undefined))?.isDirectory()) return [];
    return readdir(folder, { withFileTypes: true }).catch(() => []);
  };
  async function collect(folder: string, levels: readonly RegExp[]): Promise<void> {
    const [level, ...next] = levels;
    for (const item of await entries(folder)) {
      if (level) {
        if (item.isDirectory() && level.test(item.name)) await collect(join(folder, item.name), next);
        continue;
      }
      if (!item.isFile()) continue;
      const match = item.name.match(
        engine === "claude" ? /^([a-f0-9-]{36})\.jsonl$/i : /^rollout-.+-([a-f0-9-]{36})\.jsonl$/i,
      );
      if (!match) continue;
      const id = match[1]!.toLowerCase();
      const files = paths.get(id) ?? [];
      files.push(join(folder, item.name));
      paths.set(id, files);
    }
  }
  const reading = (async () => {
    if (engine === "claude") await collect(join(root, "projects"), [/^.+$/]);
    else {
      await collect(join(root, "sessions"), [/^\d{4}$/, /^\d{2}$/, /^\d{2}$/]);
      await collect(join(root, "archived_sessions"), []);
    }
    return paths;
  })();
  recent.set(key, reading);
  void reading.finally(() =>
    setTimeout(() => {
      if (recent.get(key) === reading) recent.delete(key);
    }, interval / 2).unref(),
  );
  return reading;
}

export async function watchReturningHistory(
  root: string,
  engine: NativeSessionEngine,
  nativeId: string,
  appear: () => void,
  closed: () => boolean,
  candidate: () => string | undefined,
) {
  const identity = async (file: string) => {
    const stat = await lstat(file).catch(() => undefined);
    return stat?.isFile() ? [file, stat.ino, stat.size, stat.mtimeMs] : undefined;
  };
  const signature = async () => {
    const path = candidate();
    if (path && isAbsolute(path)) {
      const [scope] = relative(root, path).split(sep);
      const parent = dirname(path);
      if (
        (scope === "sessions" || scope === "archived_sessions") &&
        basename(path).endsWith(`-${nativeId}.jsonl`) &&
        (await realpath(parent).catch(() => undefined)) === parent
      ) {
        const exact = await identity(path);
        if (exact) return JSON.stringify([exact]);
      }
    }
    const files = (await scan(root, engine)).get(nativeId.toLowerCase()) ?? [];
    return JSON.stringify((await Promise.all(files.sort().map(identity))).filter(Boolean));
  };
  const initial = await lstat(root);
  const sameRoot = async () => {
    const current = await lstat(root).catch(() => undefined);
    return (
      current?.isDirectory() &&
      current.ino === initial.ino &&
      current.dev === initial.dev &&
      (await realpath(root).catch(() => undefined)) === root
    );
  };
  let previous = "[]";
  let delay = interval;
  let timer: NodeJS.Timeout | undefined;
  const poll = async () => {
    if (closed() || !(await sameRoot())) return;
    const next = await signature();
    if (closed() || !(await sameRoot())) return;
    if (next !== previous) {
      if (next !== "[]") appear();
      delay = interval;
    } else {
      delay = Math.min(delay * 2, 6000);
    }
    previous = next;
    timer = setTimeout(() => void poll(), delay).unref();
  };
  if (!closed()) timer = setTimeout(() => void poll(), interval).unref();
  return () => clearTimeout(timer);
}
