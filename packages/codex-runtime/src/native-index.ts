import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { constants } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/** Index data is only a change hint. History still comes from the native engine. */
export async function codexIndexHint(root: string, nativeId: string, indexRoot = root) {
  const databaseHint = await sqliteHint(indexRoot, nativeId);
  if (databaseHint !== undefined) return { kind: "sqlite" as const, ...databaseHint };
  try {
    if ((await realpath(root)) !== root) return;
    const file = await open(
      join(root, "session_index.jsonl"),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile()) return;
      const limit = 256 * 1024;
      const bytes = Buffer.alloc(Math.min(stat.size, limit));
      const { bytesRead } = await file.read(bytes, 0, bytes.length, stat.size - bytes.length);
      const lines = bytes.subarray(0, bytesRead).toString().split("\n");
      if (stat.size > limit) lines.shift();
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        if (!line?.includes(nativeId)) continue;
        try {
          const row = JSON.parse(line);
          if (row.id === nativeId && typeof row.thread_name === "string")
            return { kind: "jsonl" as const, value: row.thread_name, title: row.thread_name };
        } catch {
          // A concurrently appended row can be incomplete.
        }
      }
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

async function sqliteHint(root: string, nativeId: string) {
  try {
    if ((await realpath(root)) !== root) return;
    const index = (await readdir(root))
      .filter((name) => /^state_\d+\.sqlite$/.test(name))
      .sort((a, b) => Number(b.slice(6, -7)) - Number(a.slice(6, -7)))[0];
    if (!index) return;
    const file = join(root, index);
    if (!(await lstat(file)).isFile()) return;
    const optional = async (suffix: string) =>
      lstat(file + suffix).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
    const [wal, shared] = await Promise.all([optional("-wal"), optional("-shm")]);
    // Do not create shared memory to inspect a WAL that has no existing shared-memory file.
    if ((wal && (!wal.isFile() || !shared)) || (shared && !shared.isFile())) return;
    const address = pathToFileURL(file);
    if (!wal) address.searchParams.set("immutable", "1");
    const database = new DatabaseSync(address, { readOnly: true });
    try {
      const columns = database.prepare("PRAGMA table_info(threads)").all();
      const hasPath = columns.some(({ name }) => name === "rollout_path");
      const entry = database
        .prepare(
          hasPath
            ? "SELECT name, archived, rollout_path FROM threads WHERE id = ?"
            : "SELECT name, archived FROM threads WHERE id = ?",
        )
        .get(nativeId);
      return {
        value: entry ? JSON.stringify([entry.name, entry.archived]) : null,
        title: typeof entry?.name === "string" ? entry.name : null,
        ...(typeof entry?.rollout_path === "string" ? { path: entry.rollout_path } : {}),
      };
    } finally {
      database.close();
    }
  } catch {
    return undefined;
  }
}
