import type {
  BrowserOperation,
  BrowserState,
  BrowserTakeoverRequest,
  BrowserContinuation,
  BrowserCommandIntent,
  BrowserReviewConfirmation,
  BrowserHumanSession,
} from "@cwb/runtime-core";
import type { SqliteDatabase } from "./sqlite.js";

/** No writes on GET; all control intent/state pairs commit in the shared SQLite transaction. */
export class BrowserLedger {
  constructor(
    private readonly db: SqliteDatabase["db"],
    private readonly transact: <T>(operation: () => T) => T,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_browser_human_sessions(id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES runtime_agents(id),revision INTEGER NOT NULL,payload TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS runtime_browser_human_active ON runtime_browser_human_sessions(agent_id) WHERE json_extract(payload,'$.phase') != 'closed';
      CREATE TABLE IF NOT EXISTS runtime_browser_human_requests(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES runtime_browser_human_sessions(id),payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_browser_reviewed_leases(scope TEXT PRIMARY KEY,proof_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_browser_review_confirmations(id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES runtime_agents(id),payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_browser_commands(execution_id TEXT NOT NULL REFERENCES runtime_executions(id),attempt INTEGER NOT NULL,request_id TEXT NOT NULL,agent_id TEXT NOT NULL REFERENCES runtime_agents(id),lease_id TEXT NOT NULL,generation TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(execution_id,attempt,request_id));
      CREATE INDEX IF NOT EXISTS runtime_browser_commands_scope ON runtime_browser_commands(agent_id,lease_id,generation);
      CREATE TABLE IF NOT EXISTS runtime_browser_takeover_requests(lease_id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES runtime_agents(id),state TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_browser_takeover_pending ON runtime_browser_takeover_requests(state,agent_id);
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
  takeoverRequest(leaseId: string): BrowserTakeoverRequest | undefined {
    return this.read("SELECT payload FROM runtime_browser_takeover_requests WHERE lease_id=?", leaseId);
  }
  pendingTakeoverRequests(): BrowserTakeoverRequest[] {
    return (
      this.db.prepare("SELECT payload FROM runtime_browser_takeover_requests WHERE state='pending'").all() as {
        payload: string;
      }[]
    ).map((row) => JSON.parse(row.payload));
  }
  saveTakeoverRequest(request: BrowserTakeoverRequest): void {
    this.db
      .prepare(
        "INSERT INTO runtime_browser_takeover_requests(lease_id,agent_id,state,payload) VALUES(?,?,?,?) ON CONFLICT(lease_id) DO UPDATE SET state=excluded.state,payload=excluded.payload",
      )
      .run(request.owner.leaseId, request.agentId, request.state, JSON.stringify(request));
  }
  humanSession(id: string): BrowserHumanSession | undefined {
    return this.read("SELECT payload FROM runtime_browser_human_sessions WHERE id=?", id);
  }
  humanSessions(): BrowserHumanSession[] {
    return (
      this.db.prepare("SELECT payload FROM runtime_browser_human_sessions ORDER BY rowid").all() as {
        payload: string;
      }[]
    ).map((row) => JSON.parse(row.payload));
  }
  activeHumanSession(agentId: string): BrowserHumanSession | undefined {
    return this.read(
      "SELECT payload FROM runtime_browser_human_sessions WHERE agent_id=? AND json_extract(payload,'$.phase') != 'closed'",
      agentId,
    );
  }
  humanRequest(id: string): BrowserHumanSession | undefined {
    return this.read("SELECT payload FROM runtime_browser_human_requests WHERE id=?", id);
  }
  saveHumanSession(value: BrowserHumanSession, expectedRevision: number): void {
    this.atomic(() => {
      if (value.request.sessionId !== value.id || value.request.agentId !== value.agentId)
        throw Error("Human request does not belong to session");
      if (value.revision !== expectedRevision + 1) throw Error("Human session revision must advance exactly once");
      const old = this.humanSession(value.id),
        request = this.humanRequest(value.request.id);
      if (
        expectedRevision === 0 &&
        (value.request.kind !== "open" || value.request.id !== value.id || value.phase !== "opening")
      )
        throw Error("Human session must begin with an independent open intent");
      if (
        old &&
        (old.agentId !== value.agentId || old.browserRevision !== value.browserRevision || old.phase === "closed")
      )
        throw Error("Human session identity changed or already closed");
      if (old?.handoff && JSON.stringify(old.handoff) !== JSON.stringify(value.handoff))
        throw Error("Human handoff target is immutable");
      if (request && !!request.handoff !== !!value.handoff) throw Error("Human request handoff intent changed");
      if (request && JSON.stringify(request.request) !== JSON.stringify(value.request))
        throw Error("Human request identity changed");
      if (expectedRevision === 0)
        this.db
          .prepare("INSERT INTO runtime_browser_human_sessions(id,agent_id,revision,payload) VALUES(?,?,?,?)")
          .run(value.id, value.agentId, value.revision, JSON.stringify(value));
      else if (
        this.db
          .prepare("UPDATE runtime_browser_human_sessions SET revision=?,payload=? WHERE id=? AND revision=?")
          .run(value.revision, JSON.stringify(value), value.id, expectedRevision).changes !== 1
      )
        throw Error("Human session CAS failed");
      this.db
        .prepare(
          "INSERT INTO runtime_browser_human_requests(id,session_id,payload) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
        )
        .run(value.request.id, value.id, JSON.stringify(value));
    });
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
  commandIntent(executionId: string, attempt: number, requestId: string): BrowserCommandIntent | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_browser_commands WHERE execution_id=? AND attempt=? AND request_id=?")
      .get(executionId, attempt, requestId) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
  commandIntents(): BrowserCommandIntent[] {
    return (
      this.db.prepare("SELECT payload FROM runtime_browser_commands ORDER BY rowid").all() as { payload: string }[]
    ).map((row) => JSON.parse(row.payload));
  }
  saveCommandIntent(value: BrowserCommandIntent): void {
    const fields = [
      "requestId",
      "agentId",
      "executionId",
      "conversationId",
      "attempt",
      "leaseId",
      "generation",
      "hostInstanceId",
      "runtimeInstanceId",
      "kind",
      "hash",
      "state",
      "reviewRequired",
      "reviewResolved",
      "createdAt",
    ] as const;
    if (
      Object.keys(value).some((key) => !fields.includes(key as (typeof fields)[number])) ||
      fields.some((key) => !Object.hasOwn(value, key)) ||
      ![
        value.requestId,
        value.agentId,
        value.executionId,
        value.conversationId,
        value.leaseId,
        value.generation,
        value.hostInstanceId,
        value.runtimeInstanceId,
      ].every((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(id)) ||
      ![
        "snapshot",
        "navigate",
        "click",
        "fill",
        "press",
        "scroll",
        "screenshot",
        "tabs_list",
        "tabs_create",
        "tabs_select",
        "tabs_close",
      ].includes(value.kind) ||
      typeof value.createdAt !== "string" ||
      value.createdAt.length > 64 ||
      !Number.isSafeInteger(value.attempt) ||
      value.attempt < 1 ||
      !/^[a-f0-9]{64}$/.test(value.hash) ||
      !["pending", "sent", "applied", "not-sent", "unknown"].includes(value.state) ||
      typeof value.reviewRequired !== "boolean" ||
      typeof value.reviewResolved !== "boolean"
    )
      throw Error("Invalid browser command metadata");
    const old = this.commandIntent(value.executionId, value.attempt, value.requestId);
    if (
      old &&
      fields.some((key) => !["state", "reviewRequired", "reviewResolved"].includes(key) && old[key] !== value[key])
    )
      throw Error("Browser command identity or review proof changed");
    this.db
      .prepare(
        "INSERT INTO runtime_browser_commands(execution_id,attempt,request_id,agent_id,lease_id,generation,payload) VALUES(?,?,?,?,?,?,?) ON CONFLICT(execution_id,attempt,request_id) DO UPDATE SET payload=excluded.payload",
      )
      .run(
        value.executionId,
        value.attempt,
        value.requestId,
        value.agentId,
        value.leaseId,
        value.generation,
        JSON.stringify({
          ...value,
          reviewRequired: value.reviewRequired || old?.reviewRequired || false,
          reviewResolved: value.reviewResolved || old?.reviewResolved || this.leaseReviewed(value),
        }),
      );
  }
  private commandLease(
    value: Pick<BrowserCommandIntent, "agentId" | "leaseId" | "generation" | "hostInstanceId" | "runtimeInstanceId">,
  ): string {
    return JSON.stringify([
      value.agentId,
      value.leaseId,
      value.generation,
      value.hostInstanceId,
      value.runtimeInstanceId,
    ]);
  }
  leaseReviewed(
    value: Pick<BrowserCommandIntent, "agentId" | "leaseId" | "generation" | "hostInstanceId" | "runtimeInstanceId">,
  ): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM runtime_browser_reviewed_leases WHERE scope=?")
      .get(this.commandLease(value));
  }
  resolveLeaseReview(
    value: Pick<BrowserCommandIntent, "agentId" | "leaseId" | "generation" | "hostInstanceId" | "runtimeInstanceId">,
    proofId: string,
  ): void {
    this.atomic(() => {
      this.db
        .prepare("INSERT OR IGNORE INTO runtime_browser_reviewed_leases(scope,proof_id) VALUES(?,?)")
        .run(this.commandLease(value), proofId);
      for (const intent of this.commandIntents())
        if (this.commandLease(intent) === this.commandLease(value))
          this.saveCommandIntent({ ...intent, reviewResolved: true });
    });
  }
  unresolvedCommands(agentId: string): BrowserCommandIntent[] {
    return this.commandIntents().filter(
      (value) => value.agentId === agentId && value.reviewRequired && !value.reviewResolved,
    );
  }
  reviewConfirmation(id: string): BrowserReviewConfirmation | undefined {
    return this.read("SELECT payload FROM runtime_browser_review_confirmations WHERE id=?", id);
  }
  saveReviewConfirmation(value: BrowserReviewConfirmation): void {
    this.db
      .prepare("INSERT INTO runtime_browser_review_confirmations(id,agent_id,payload) VALUES(?,?,?)")
      .run(value.requestId, value.agentId, JSON.stringify(value));
  }
  recoverCommandIntents(): void {
    this.atomic(() => {
      for (const value of this.commandIntents())
        if (value.state === "pending" || value.state === "sent")
          this.saveCommandIntent({
            ...value,
            state: "unknown",
            reviewRequired: value.reviewRequired || !["snapshot", "screenshot", "tabs_list"].includes(value.kind),
          });
    });
  }
  commandReview(
    agentId: string,
    leaseId: string,
    generation: string,
    hostInstanceId: string,
    runtimeInstanceId: string,
  ): boolean {
    return (
      this.db
        .prepare("SELECT payload FROM runtime_browser_commands WHERE agent_id=? AND lease_id=? AND generation=?")
        .all(agentId, leaseId, generation) as { payload: string }[]
    ).some((row) => {
      const value = JSON.parse(row.payload) as BrowserCommandIntent;
      return (
        value.hostInstanceId === hostInstanceId &&
        value.runtimeInstanceId === runtimeInstanceId &&
        value.reviewRequired &&
        !value.reviewResolved
      );
    });
  }
  private read<T>(sql: string, id: string): T | undefined {
    const row = this.db.prepare(sql).get(id) as { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
}
