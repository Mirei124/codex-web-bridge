import type {
  NativeSessionAssociation,
  NativeSessionReceipt,
  NativeSessionSource,
  NativeSessionHistoryCache,
} from "@cwb/runtime-core";
import type { DatabaseConnection } from "./sqlite.js";

type StoredReceipt = NativeSessionReceipt & { requestHash: string };
const associationFields =
  "id, device_id AS deviceId, engine, environment_id AS environmentId, native_id AS nativeId, cwd, project_id AS projectId, revision";
const sourceFields = "device_id=? AND engine=? AND environment_id=?";
const sourceValues = ({ deviceId, engine, environmentId }: NativeSessionSource) => [deviceId, engine, environmentId];

export class NativeSessionLedger {
  constructor(
    private readonly db: DatabaseConnection,
    readonly atomic: <T>(operation: () => T) => T,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_native_sessions(
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        engine TEXT NOT NULL CHECK(engine IN ('codex', 'claude')),
        environment_id TEXT NOT NULL,
        native_id TEXT NOT NULL,
        cwd TEXT NOT NULL,
        project_id TEXT REFERENCES runtime_projects(id),
        revision INTEGER NOT NULL CHECK(revision >= 0),
        UNIQUE(device_id, engine, environment_id, native_id)
      );
      CREATE TABLE IF NOT EXISTS runtime_native_session_history(
        association_id TEXT PRIMARY KEY REFERENCES runtime_native_sessions(id) ON DELETE CASCADE,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runtime_native_session_mutations(
        request_id TEXT PRIMARY KEY,
        request_hash TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('associate', 'move', 'remove')),
        association_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision >= 0)
      );
    `);
  }
  list(deviceId: string, source?: NativeSessionSource): NativeSessionAssociation[] {
    if (source)
      return this.db
        .prepare(`SELECT ${associationFields} FROM runtime_native_sessions WHERE ${sourceFields} ORDER BY rowid`)
        .all(...sourceValues(source)) as NativeSessionAssociation[];
    return this.db
      .prepare(`SELECT ${associationFields} FROM runtime_native_sessions WHERE device_id=? ORDER BY rowid`)
      .all(deviceId) as NativeSessionAssociation[];
  }
  get(source: NativeSessionSource, id: string): NativeSessionAssociation | undefined {
    return this.db
      .prepare(`SELECT ${associationFields} FROM runtime_native_sessions WHERE ${sourceFields} AND id=?`)
      .get(...sourceValues(source), id) as NativeSessionAssociation | undefined;
  }
  find(source: NativeSessionSource, nativeId: string): NativeSessionAssociation | undefined {
    return this.db
      .prepare(`SELECT ${associationFields} FROM runtime_native_sessions WHERE ${sourceFields} AND native_id=?`)
      .get(...sourceValues(source), nativeId) as NativeSessionAssociation | undefined;
  }
  insert(association: NativeSessionAssociation): void {
    this.db
      .prepare(
        "INSERT INTO runtime_native_sessions(id,device_id,engine,environment_id,native_id,cwd,project_id,revision) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        association.id,
        ...sourceValues(association),
        association.nativeId,
        association.cwd,
        association.projectId,
        association.revision,
      );
  }
  move(source: NativeSessionSource, id: string, revision: number, projectId: string | null): boolean {
    return (
      this.db
        .prepare(
          `UPDATE runtime_native_sessions SET project_id=?,revision=revision+1 WHERE ${sourceFields} AND id=? AND revision=?`,
        )
        .run(projectId, ...sourceValues(source), id, revision).changes === 1
    );
  }
  remove(source: NativeSessionSource, id: string, revision: number): boolean {
    return (
      this.db
        .prepare(`DELETE FROM runtime_native_sessions WHERE ${sourceFields} AND id=? AND revision=?`)
        .run(...sourceValues(source), id, revision).changes === 1
    );
  }
  cache(associationId: string): NativeSessionHistoryCache | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_native_session_history WHERE association_id=?")
      .get(associationId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
  saveCache(associationId: string, history: NativeSessionHistoryCache): boolean {
    return (
      this.db
        .prepare(
          `
      INSERT INTO runtime_native_session_history(association_id,payload)
        SELECT id,? FROM runtime_native_sessions WHERE id=?
      ON CONFLICT(association_id) DO UPDATE SET payload=excluded.payload
    `,
        )
        .run(JSON.stringify(history), associationId).changes === 1
    );
  }
  receipt(requestId: string): StoredReceipt | undefined {
    return this.db
      .prepare(
        "SELECT request_id AS requestId,request_hash AS requestHash,kind,association_id AS associationId,revision FROM runtime_native_session_mutations WHERE request_id=?",
      )
      .get(requestId) as StoredReceipt | undefined;
  }
  saveReceipt({ requestId, requestHash, kind, associationId, revision }: StoredReceipt): void {
    this.db
      .prepare(
        "INSERT INTO runtime_native_session_mutations(request_id,request_hash,kind,association_id,revision) VALUES(?,?,?,?,?)",
      )
      .run(requestId, requestHash, kind, associationId, revision);
  }
}
