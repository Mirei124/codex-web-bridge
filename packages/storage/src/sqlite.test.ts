import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { SqliteDatabase } from "./sqlite.js";
import { RuntimeStorage } from "./runtime.js";
it("keeps private native SQLite/WAL/foreign-key behavior without initializing retired Bridge tables", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-sqlite-")),
    file = join(directory, "runtime.sqlite");
  try {
    const runtime = new RuntimeStorage(file);
    runtime.createAgent({ id: "agent", engine: "codex" });
    runtime.close();
    const connection = new SqliteDatabase(file);
    try {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect(connection.db.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
      expect(connection.db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      expect(connection.db.prepare("SELECT id FROM runtime_agents").get()).toEqual({ id: "agent" });
      const legacy = connection.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('hosts','threads','messages','login_sessions','pending_requests')",
        )
        .all();
      expect(legacy).toEqual([]);
    } finally {
      connection.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
