import type { BrowserOperation, BrowserState, BrowserContinuation } from "@cwb/runtime-core";
import type { Storage } from "./index.js";

/** No writes on GET; all control intent/state pairs commit in the shared SQLite transaction. */
export class BrowserLedger {
  constructor(
    private readonly db: Storage["db"],
    private readonly transact: <T>(operation: () => T) => T,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_browser_states(agent_id TEXT PRIMARY KEY REFERENCES runtime_agents(id),revision INTEGER NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_browser_operations(id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES runtime_agents(id),execution_id TEXT NOT NULL REFERENCES runtime_executions(id),payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_browser_operations_agent ON runtime_browser_operations(agent_id);
      CREATE TABLE IF NOT EXISTS runtime_browser_continuations(id TEXT PRIMARY KEY,takeover_id TEXT NOT NULL UNIQUE,execution_id TEXT NOT NULL UNIQUE,source_execution_id TEXT NOT NULL REFERENCES runtime_executions(id),payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_browser_finish_requests(id TEXT PRIMARY KEY,intent_id TEXT NOT NULL REFERENCES runtime_browser_continuations(id),payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_browser_cancel_markers(execution_id TEXT NOT NULL REFERENCES runtime_executions(id),attempt INTEGER NOT NULL,PRIMARY KEY(execution_id,attempt));
    `);
  }
  atomic<T>(operation: () => T): T {
    return this.transact(operation);
  }
  continuation(id: string): BrowserContinuation | undefined {
    return this.read("SELECT payload FROM runtime_browser_continuations WHERE id=?", id);
  }
  forTakeover(id: string): BrowserContinuation | undefined {
    return this.read("SELECT payload FROM runtime_browser_continuations WHERE takeover_id=?", id);
  }
  forExecution(id: string): BrowserContinuation | undefined {
    return this.read("SELECT payload FROM runtime_browser_continuations WHERE execution_id=?", id);
  }
  continuations(): BrowserContinuation[] {
    return (
      this.db.prepare("SELECT payload FROM runtime_browser_continuations ORDER BY rowid").all() as { payload: string }[]
    ).map((row) => JSON.parse(row.payload));
  }
  createContinuation(intent: BrowserContinuation): void {
    this.db
      .prepare(
        "INSERT INTO runtime_browser_continuations(id,takeover_id,execution_id,source_execution_id,payload) VALUES(?,?,?,?,?)",
      )
      .run(intent.id, intent.takeoverId, intent.executionId, intent.owner.executionId, JSON.stringify(intent));
  }
  saveContinuation(intent: BrowserContinuation): void {
    const old = this.continuation(intent.id);
    if (
      !old ||
      old.takeoverId !== intent.takeoverId ||
      old.agentId !== intent.agentId ||
      old.createdAt !== intent.createdAt ||
      JSON.stringify(old.group) !== JSON.stringify(intent.group) ||
      old.executionId !== intent.executionId ||
      JSON.stringify(old.owner) !== JSON.stringify(intent.owner)
    )
      throw new Error("Browser continuation identity changed");
    this.db
      .prepare("UPDATE runtime_browser_continuations SET payload=? WHERE id=?")
      .run(JSON.stringify(intent), intent.id);
  }
  finishRequest(
    id: string,
  ): { id: string; intentId: string; takeoverId: string; agentId: string; expectedRevision: number } | undefined {
    return this.read("SELECT payload FROM runtime_browser_finish_requests WHERE id=?", id);
  }
  aliasFinish(value: {
    id: string;
    intentId: string;
    takeoverId: string;
    agentId: string;
    expectedRevision: number;
  }): void {
    this.db
      .prepare("INSERT INTO runtime_browser_finish_requests(id,intent_id,payload) VALUES(?,?,?)")
      .run(value.id, value.intentId, JSON.stringify(value));
  }
  cancel(executionId: string, attempt: number): void {
    this.db
      .prepare("INSERT OR IGNORE INTO runtime_browser_cancel_markers(execution_id,attempt) VALUES(?,?)")
      .run(executionId, attempt);
  }
  cancelled(executionId: string, attempt?: number): boolean {
    return attempt === undefined
      ? !!this.db.prepare("SELECT 1 FROM runtime_browser_cancel_markers WHERE execution_id=? LIMIT 1").get(executionId)
      : !!this.db
          .prepare("SELECT 1 FROM runtime_browser_cancel_markers WHERE execution_id=? AND attempt=?")
          .get(executionId, attempt);
  }
  state(agentId: string): BrowserState | undefined {
    return this.read<BrowserState>("SELECT payload FROM runtime_browser_states WHERE agent_id=?", agentId);
  }
  states(): BrowserState[] {
    return (
      this.db.prepare("SELECT payload FROM runtime_browser_states ORDER BY rowid").all() as { payload: string }[]
    ).map((row) => JSON.parse(row.payload));
  }
  operation(id: string): BrowserOperation | undefined {
    return this.read<BrowserOperation>("SELECT payload FROM runtime_browser_operations WHERE id=?", id);
  }
  save(state: BrowserState, expectedRevision: number, operation?: BrowserOperation): void {
    this.atomic(() => {
      if (state.revision !== expectedRevision + 1) throw new Error("Browser state revision must advance exactly once");
      if (expectedRevision === 0)
        this.db
          .prepare("INSERT INTO runtime_browser_states(agent_id,revision,payload) VALUES(?,?,?)")
          .run(state.agentId, state.revision, JSON.stringify(state));
      else if (
        this.db
          .prepare("UPDATE runtime_browser_states SET revision=?,payload=? WHERE agent_id=? AND revision=?")
          .run(state.revision, JSON.stringify(state), state.agentId, expectedRevision).changes !== 1
      )
        throw new Error("Browser state CAS failed");
      if (operation) {
        const old = this.operation(operation.request.id);
        if (old && JSON.stringify(old.request) !== JSON.stringify(operation.request))
          throw new Error("Browser operation identity changed");
        this.db
          .prepare(
            "INSERT INTO runtime_browser_operations(id,agent_id,execution_id,payload) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
          )
          .run(
            operation.request.id,
            operation.request.agentId,
            operation.request.owner.executionId,
            JSON.stringify(operation),
          );
      }
    });
  }
  private read<T>(sql: string, id: string): T | undefined {
    const row = this.db.prepare(sql).get(id) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
}
