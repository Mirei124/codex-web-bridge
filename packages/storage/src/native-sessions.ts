import type { NativeArchiveScope, NativePathReferences } from "@cwb/runtime-core";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import type {
  NativeSessionAssociation,
  NativeSessionReceipt,
  NativeSessionSource,
  NativeSessionHistoryCache,
  NativeModelPreferences,
  NativeSessionPreferenceSnapshot,
} from "@cwb/runtime-core";
import type { DatabaseConnection } from "./sqlite.js";

export type NativeExecutionState = "queued" | "active" | "completed" | "cancelled" | "failed" | "read-only" | "unknown";
export type NativeQueuePause =
  "restart" | "history" | "unknown" | "occupied" | "risk" | "unavailable" | "configuration" | "permission";
export interface NativeExecutionRequest {
  requestId: string;
  fingerprint: string;
  engine: NativeSessionSource["engine"];
  associationId?: string | null;
  input?: string | null;
  state: NativeExecutionState;
  nativeTurnId?: string | null;
  nativeId?: string | null;
  environmentId?: string | null;
  deviceId?: string | null;
  message?: string | null;
}
export type NativeExecutionChoice = NativeModelPreferences & {
  readonly needsPermission?: true;
  readonly skillId?: string;
  readonly imageIds?: string[];
  readonly paths?: NativePathReferences;
};
export interface NativeQueueCheckpoint {
  baseline: string | null;
  pause: NativeQueuePause | null;
}
const executionFields =
  "request_id AS requestId,fingerprint,engine,association_id AS associationId,input,state,native_turn_id AS nativeTurnId,message,native_id AS nativeId,environment_id AS environmentId,device_id AS deviceId";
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
      CREATE TABLE IF NOT EXISTS runtime_native_session_titles(
        association_id TEXT PRIMARY KEY REFERENCES runtime_native_sessions(id) ON DELETE CASCADE,
        title TEXT NOT NULL, from_prompt INTEGER NOT NULL CHECK(from_prompt IN (0, 1))
      );
      CREATE TABLE IF NOT EXISTS runtime_native_session_activity(
        association_id TEXT PRIMARY KEY REFERENCES runtime_native_sessions(id) ON DELETE CASCADE,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runtime_native_session_indices(
        association_id TEXT PRIMARY KEY REFERENCES runtime_native_sessions(id) ON DELETE CASCADE,
        fingerprint TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runtime_native_session_archives(
        association_id TEXT PRIMARY KEY REFERENCES runtime_native_sessions(id) ON DELETE CASCADE,
        scope TEXT NOT NULL CHECK(scope IN ('native', 'workbench'))
      );
      CREATE TABLE IF NOT EXISTS runtime_native_session_mutations(
        request_id TEXT PRIMARY KEY,
        request_hash TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('associate', 'move', 'remove')),
        association_id TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK(revision >= 0)
      );
      CREATE TABLE IF NOT EXISTS runtime_native_execution_requests(
        sequence INTEGER PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, engine TEXT NOT NULL,
        association_id TEXT REFERENCES runtime_native_sessions(id) ON DELETE SET NULL,
        input TEXT, state TEXT NOT NULL, native_turn_id TEXT, message TEXT,
        native_id TEXT, environment_id TEXT, device_id TEXT,
        reviewed INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS runtime_native_execution_lane
        ON runtime_native_execution_requests(association_id, state, sequence);
      CREATE TABLE IF NOT EXISTS runtime_native_execution_checkpoints(
        association_id TEXT PRIMARY KEY REFERENCES runtime_native_sessions(id) ON DELETE CASCADE,
        baseline TEXT, pause TEXT
      );
      CREATE TRIGGER IF NOT EXISTS runtime_native_association_clear_execution
      BEFORE DELETE ON runtime_native_sessions
      BEGIN
        UPDATE runtime_native_execution_requests
        SET input=NULL, message=NULL, native_turn_id=NULL, native_id=NULL, environment_id=NULL, device_id=NULL,
            state=CASE state WHEN 'queued' THEN 'cancelled' WHEN 'active' THEN 'unknown' ELSE state END
        WHERE association_id=OLD.id;
      END;
      CREATE TABLE IF NOT EXISTS runtime_native_session_preferences(
        association_id TEXT PRIMARY KEY REFERENCES runtime_native_sessions(id) ON DELETE CASCADE,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runtime_native_transport_receipts(
        request_id TEXT PRIMARY KEY, scope TEXT NOT NULL, fingerprint TEXT NOT NULL,
        kind TEXT NOT NULL, response TEXT
      );
      CREATE TABLE IF NOT EXISTS runtime_native_remote_directory(
        host_id TEXT NOT NULL, device_id TEXT NOT NULL, instance_id TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY(host_id, device_id)
      );
      CREATE TABLE IF NOT EXISTS runtime_native_settings_requests(
        request_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
        association_id TEXT REFERENCES runtime_native_sessions(id) ON DELETE SET NULL,
        result TEXT
      );
      CREATE TRIGGER IF NOT EXISTS runtime_native_association_clear_settings
      BEFORE DELETE ON runtime_native_sessions
      BEGIN
        UPDATE runtime_native_settings_requests SET result=NULL WHERE association_id=OLD.id;
      END;
      CREATE TABLE IF NOT EXISTS runtime_native_execution_choices(
        request_id TEXT PRIMARY KEY REFERENCES runtime_native_execution_requests(request_id) ON DELETE CASCADE,
        payload TEXT NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS runtime_native_execution_clear_choice
      AFTER UPDATE OF state ON runtime_native_execution_requests WHEN NEW.state <> 'queued'
      BEGIN
        DELETE FROM runtime_native_execution_choices WHERE request_id=NEW.request_id;
      END;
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
  directory(entries: readonly NativeSessionAssociation[], includeActivity = false): NativeSessionDirectoryEntry[] {
    const read = this.db.prepare(
      "SELECT title, from_prompt AS fromPrompt FROM runtime_native_session_titles WHERE association_id=?",
    );
    const activity =
      includeActivity &&
      this.db.prepare("SELECT updated_at AS updatedAt FROM runtime_native_session_activity WHERE association_id=?");
    return entries.map((entry) => {
      const { updatedAt } = ((activity ? activity.get(entry.id) : undefined) as { updatedAt?: number }) ?? {};
      const row = read.get(entry.id) as { title: string; fromPrompt: number } | undefined;
      return {
        ...entry,
        ...(row ? { title: row.title, ...(row.fromPrompt ? { titleFromPrompt: true as const } : {}) } : {}),
        ...(updatedAt === undefined ? {} : { updatedAt }),
      };
    });
  }
  archiveScope(associationId: string): NativeArchiveScope | undefined {
    const row = this.db
      .prepare("SELECT scope FROM runtime_native_session_archives WHERE association_id=?")
      .get(associationId) as { scope: NativeArchiveScope } | undefined;
    return row?.scope;
  }
  updateArchive(associationId: string, scope: NativeArchiveScope | undefined) {
    if (scope) {
      this.db
        .prepare(
          `INSERT INTO runtime_native_session_archives(association_id,scope) VALUES(?,?)
        ON CONFLICT(association_id) DO UPDATE SET scope=excluded.scope WHERE scope<>excluded.scope`,
        )
        .run(associationId, scope);
    } else this.db.prepare("DELETE FROM runtime_native_session_archives WHERE association_id=?").run(associationId);
  }
  reviseManagement(source: NativeSessionSource, id: string, revision: number) {
    return (
      this.db
        .prepare(`UPDATE runtime_native_sessions SET revision=revision+1 WHERE ${sourceFields} AND id=? AND revision=?`)
        .run(...sourceValues(source), id, revision).changes === 1
    );
  }
  reconcileDirectoryTitle(associationId: string, session: NativeSessionHistoryCache["session"]) {
    const association = this.db.prepare("SELECT engine FROM runtime_native_sessions WHERE id=?").get(associationId) as
      Pick<NativeSessionAssociation, "engine"> | undefined;
    if (association?.engine === "codex") this.updateArchive(associationId, session.archived ? "native" : undefined);
    const { updatedAt } = session;
    if (updatedAt !== undefined && Number.isSafeInteger(updatedAt) && updatedAt >= 0)
      this.db
        .prepare(
          `
        INSERT INTO runtime_native_session_activity(association_id,updated_at) VALUES(?,?)
        ON CONFLICT(association_id) DO UPDATE SET updated_at=excluded.updated_at WHERE updated_at<>excluded.updated_at
      `,
        )
        .run(associationId, updatedAt);
    else this.db.prepare("DELETE FROM runtime_native_session_activity WHERE association_id=?").run(associationId);
    const fromPrompt = !!session.firstPrompt && session.title === session.firstPrompt;
    const title = session.title.slice(0, fromPrompt ? 80 : 300).replace(/\0/g, "");
    if (!title) return;
    this.db
      .prepare(
        `
      INSERT INTO runtime_native_session_titles(association_id,title,from_prompt)
      SELECT id,?,? FROM runtime_native_sessions WHERE id=?
      ON CONFLICT(association_id) DO UPDATE SET title=excluded.title,from_prompt=excluded.from_prompt
      WHERE title<>excluded.title OR from_prompt<>excluded.from_prompt
    `,
      )
      .run(title, Number(fromPrompt), associationId);
  }
  get(source: NativeSessionSource, id: string): NativeSessionAssociation | undefined {
    return this.db
      .prepare(`SELECT ${associationFields} FROM runtime_native_sessions WHERE ${sourceFields} AND id=?`)
      .get(...sourceValues(source), id) as NativeSessionAssociation | undefined;
  }
  indexFingerprint(associationId: string): string | undefined {
    const row = this.db
      .prepare("SELECT fingerprint FROM runtime_native_session_indices WHERE association_id=?")
      .get(associationId) as { fingerprint: string } | undefined;
    return row?.fingerprint;
  }
  bindIndex(associationId: string, fingerprint: string): boolean {
    this.db
      .prepare("INSERT OR IGNORE INTO runtime_native_session_indices(association_id,fingerprint) VALUES(?,?)")
      .run(associationId, fingerprint);
    return this.indexFingerprint(associationId) === fingerprint;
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
    const saved =
      this.db
        .prepare(
          `
      INSERT INTO runtime_native_session_history(association_id,payload)
        SELECT id,? FROM runtime_native_sessions WHERE id=?
      ON CONFLICT(association_id) DO UPDATE SET payload=excluded.payload
    `,
        )
        .run(JSON.stringify(history), associationId).changes === 1;
    if (saved) this.reconcileDirectoryTitle(associationId, history.session);
    return saved;
  }
  preferences(associationId: string): NativeSessionPreferenceSnapshot | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_native_session_preferences WHERE association_id=?")
      .get(associationId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
  savePreferences(associationId: string, snapshot: NativeSessionPreferenceSnapshot) {
    this.db
      .prepare(
        `
      INSERT INTO runtime_native_session_preferences(association_id,payload)
      SELECT id,? FROM runtime_native_sessions WHERE id=?
      ON CONFLICT(association_id) DO UPDATE SET payload=excluded.payload
    `,
      )
      .run(JSON.stringify(snapshot), associationId);
  }
  transportReceipt(requestId: string) {
    return this.db
      .prepare("SELECT scope,fingerprint,kind,response FROM runtime_native_transport_receipts WHERE request_id=?")
      .get(requestId) as { scope: string; fingerprint: string; kind: string; response: string | null } | undefined;
  }
  reserveTransportReceipt(requestId: string, scope: string, fingerprint: string, kind: string) {
    this.db
      .prepare("INSERT INTO runtime_native_transport_receipts(request_id,scope,fingerprint,kind) VALUES(?,?,?,?)")
      .run(requestId, scope, fingerprint, kind);
  }
  saveTransportReceipt(requestId: string, response: string) {
    this.db
      .prepare("UPDATE runtime_native_transport_receipts SET response=? WHERE request_id=?")
      .run(response, requestId);
  }
  forgetTransportReceipt(requestId: string) {
    this.db
      .prepare("DELETE FROM runtime_native_transport_receipts WHERE request_id=? AND response IS NULL")
      .run(requestId);
  }
  saveRemoteNativeDirectory(
    hostId: string,
    deviceId: string,
    instanceId: string,
    entries: readonly NativeSessionDirectoryEntry[],
    includesActivity = false,
  ) {
    const previous = includesActivity
      ? new Map<string, number>()
      : new Map(
          this.remoteNativeDirectory(hostId, deviceId, instanceId)
            .filter((entry) => entry.updatedAt !== undefined)
            .map((entry) => [
              JSON.stringify([entry.id, entry.engine, entry.environmentId, entry.nativeId]),
              entry.updatedAt!,
            ]),
        );
    this.db
      .prepare(
        `
      INSERT INTO runtime_native_remote_directory(host_id,device_id,instance_id,payload) VALUES(?,?,?,?)
      ON CONFLICT(host_id,device_id) DO UPDATE SET instance_id=excluded.instance_id,payload=excluded.payload
    `,
      )
      .run(
        hostId,
        deviceId,
        instanceId,
        JSON.stringify(
          entries.map(({ title, titleFromPrompt, ...entry }) => {
            const updatedAt =
              entry.updatedAt ??
              previous.get(JSON.stringify([entry.id, entry.engine, entry.environmentId, entry.nativeId]));
            return {
              ...entry,
              ...(title && !titleFromPrompt ? { title } : {}),
              ...(updatedAt !== undefined ? { updatedAt } : {}),
            };
          }),
        ),
      );
  }
  remoteNativeDirectoryIdentity(hostId: string, instanceId?: string) {
    const rows = this.db
      .prepare(
        "SELECT device_id AS deviceId, instance_id AS instanceId FROM runtime_native_remote_directory WHERE host_id=? AND (? IS NULL OR instance_id=?) LIMIT 2",
      )
      .all(hostId, instanceId ?? null, instanceId ?? null) as { deviceId: string; instanceId: string }[];
    return rows.length === 1 ? rows[0] : undefined;
  }
  remoteNativeDirectory(hostId: string, deviceId: string, instanceId: string): NativeSessionDirectoryEntry[] {
    const row = this.db
      .prepare(
        `
      SELECT payload FROM runtime_native_remote_directory WHERE host_id=? AND device_id=? AND instance_id=?
    `,
      )
      .get(hostId, deviceId, instanceId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : [];
  }
  settingsReceipt(requestId: string) {
    return this.db
      .prepare(
        "SELECT fingerprint,result,association_id AS associationId FROM runtime_native_settings_requests WHERE request_id=?",
      )
      .get(requestId) as { fingerprint: string; result: string | null; associationId: string | null } | undefined;
  }
  reserveSettings(requestId: string, associationId: string, fingerprint: string) {
    this.db
      .prepare("INSERT INTO runtime_native_settings_requests(request_id,association_id,fingerprint) VALUES(?,?,?)")
      .run(requestId, associationId, fingerprint);
  }
  settleSettings(requestId: string, result: string) {
    this.db
      .prepare("UPDATE runtime_native_settings_requests SET result=? WHERE request_id=? AND association_id IS NOT NULL")
      .run(result, requestId);
  }
  saveExecutionChoice(requestId: string, choice: NativeExecutionChoice) {
    this.db
      .prepare("INSERT INTO runtime_native_execution_choices(request_id,payload) VALUES(?,?)")
      .run(requestId, JSON.stringify(choice));
  }
  executionChoice(requestId: string): NativeExecutionChoice | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_native_execution_choices WHERE request_id=?")
      .get(requestId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
  clearExecutionChoice(requestId: string) {
    this.db.prepare("DELETE FROM runtime_native_execution_choices WHERE request_id=?").run(requestId);
  }
  executionRequest(requestId: string): NativeExecutionRequest | undefined {
    return this.db
      .prepare(`SELECT ${executionFields} FROM runtime_native_execution_requests WHERE request_id=?`)
      .get(requestId) as NativeExecutionRequest | undefined;
  }
  addExecutionRequest(request: NativeExecutionRequest): void {
    this.db
      .prepare(
        `
      INSERT INTO runtime_native_execution_requests(request_id,fingerprint,engine,association_id,input,state)
      VALUES(?,?,?,?,?,?)
    `,
      )
      .run(
        request.requestId,
        request.fingerprint,
        request.engine,
        request.associationId ?? null,
        request.input ?? null,
        request.state,
      );
  }
  executionQueue(associationId: string): NativeExecutionRequest[] {
    return this.db
      .prepare(
        `
      SELECT ${executionFields} FROM runtime_native_execution_requests
      WHERE association_id=? AND (state IN ('queued','active') OR (state='unknown' AND reviewed=0))
      ORDER BY sequence
    `,
      )
      .all(associationId) as NativeExecutionRequest[];
  }
  beginExecutionRequest(requestId: string) {
    return (
      this.db
        .prepare(
          `
      UPDATE runtime_native_execution_requests SET state='active', input=NULL, message=NULL WHERE request_id=? AND state='queued'
    `,
        )
        .run(requestId).changes === 1
    );
  }
  rejectQueuedExecution(requestId: string, message: string | undefined) {
    this.db
      .prepare(
        "UPDATE runtime_native_execution_requests SET state='failed',input=NULL,message=? WHERE request_id=? AND state='queued'",
      )
      .run(message ?? null, requestId);
  }
  recordQueuedExecutionMessage(requestId: string, message: string | undefined) {
    this.db
      .prepare("UPDATE runtime_native_execution_requests SET message=? WHERE request_id=? AND state='queued'")
      .run(message ?? null, requestId);
  }
  settleExecutionRequest(
    requestId: string,
    result: Pick<
      NativeExecutionRequest,
      "state" | "message" | "nativeTurnId" | "nativeId" | "environmentId" | "deviceId"
    >,
  ) {
    const live = result.state === "cancelled" ? ["queued", "active"] : ["active", "active"];
    this.db
      .prepare(
        `
      UPDATE runtime_native_execution_requests SET state=?, input=NULL, native_turn_id=COALESCE(?,native_turn_id), message=?, native_id=?, environment_id=?, device_id=?
      WHERE request_id=? AND state IN (?,?)
    `,
      )
      .run(
        result.state,
        result.nativeTurnId ?? null,
        result.message ?? null,
        result.nativeId ?? null,
        result.environmentId ?? null,
        result.deviceId ?? null,
        requestId,
        ...live,
      );
  }
  recordExecutionStart(requestId: string, associationId: string, nativeTurnId?: string) {
    this.db
      .prepare(
        `
      UPDATE runtime_native_execution_requests SET association_id=?, native_turn_id=COALESCE(?, native_turn_id)
      WHERE request_id=? AND state='active'
    `,
      )
      .run(associationId, nativeTurnId ?? null, requestId);
  }
  executionCheckpoint(associationId: string): NativeQueueCheckpoint | undefined {
    return this.db
      .prepare(
        `
      SELECT baseline,pause FROM runtime_native_execution_checkpoints WHERE association_id=?
    `,
      )
      .get(associationId) as NativeQueueCheckpoint | undefined;
  }
  saveExecutionCheckpoint(associationId: string, checkpoint: NativeQueueCheckpoint) {
    this.db
      .prepare(
        `
      INSERT INTO runtime_native_execution_checkpoints(association_id,baseline,pause)
      SELECT id,?,? FROM runtime_native_sessions WHERE id=?
      ON CONFLICT(association_id) DO UPDATE SET baseline=excluded.baseline,pause=excluded.pause
    `,
      )
      .run(checkpoint.baseline, checkpoint.pause, associationId);
  }
  reviewUnknownExecutions(associationId: string) {
    this.db
      .prepare(
        `
      UPDATE runtime_native_execution_requests SET reviewed=1 WHERE association_id=? AND state='unknown'
    `,
      )
      .run(associationId);
  }
  pauseExecutionQueues() {
    this.atomic(() => {
      this.db.exec(`
        UPDATE runtime_native_execution_requests SET state='unknown', input=NULL WHERE state='active';
        INSERT INTO runtime_native_execution_checkpoints(association_id,baseline,pause)
        SELECT DISTINCT association_id,NULL,'restart'
        FROM runtime_native_execution_requests WHERE association_id IS NOT NULL AND (state='queued' OR (state='unknown' AND reviewed=0))
        ON CONFLICT(association_id) DO UPDATE SET pause='restart';
      `);
    });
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
