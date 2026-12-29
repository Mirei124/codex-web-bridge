import type {
  Agent,
  CronPlan,
  CronRun,
  CronBashProposal,
  CronGroupIntent,
  AgentFileWrite,
  AgentMemoryUndo,
  KnowledgeFileWrite,
  KnowledgePins,
  Conversation,
  RuntimeServiceEvent,
  RuntimeEventEnvelope,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
  AgentResourceSelection,
  EngineModelCheck,
  EngineProgram,
} from "@cwb/runtime-core";
import { runtimeServiceEventConversationId, sharedKnowledgeMethod, cronBashApprovalMethod } from "@cwb/runtime-core";
import { NativeSessionLedger } from "./native-sessions.js";
import { GroupImagesLedger } from "./group-images.js";
import { ConversationImageLedger } from "./conversation-images.js";
import { ConversationReadingLedger, deliveredReply } from "./conversation-reading.js";
import { ExecutionPreferencesLedger } from "./execution-preferences.js";
import { GroupLedger } from "./groups.js";
import { BrowserLedger } from "./browsers.js";
import { KnowledgeHistoryLedger } from "./knowledge-history.js";
import { ProjectLedger } from "./projects.js";
import { SqliteDatabase } from "./sqlite.js";
import { TraceLedger } from "./traces.js";
export { ExecutionPreferencesConflict } from "./execution-preferences.js";
export { tracePrefix } from "./traces.js";

export interface StoredAgentMemoryUndo extends AgentMemoryUndo {
  readonly afterSegmentHash: string;
  readonly appendedPrefixLength?: number;
}
export type AgentMemoryUndoChange =
  { kind: "record"; value: StoredAgentMemoryUndo } | { kind: "consume"; key: string; id: string };
/** Runtime tables and durable ledgers share one SQLite connection. */
export class RuntimeStorage {
  private readonly storage: SqliteDatabase;
  readonly executionPreferences: ExecutionPreferencesLedger;
  readonly groups: GroupLedger;
  readonly browsers: BrowserLedger;
  readonly projects: ProjectLedger;
  readonly nativeSessions: NativeSessionLedger;
  readonly knowledgeHistory: KnowledgeHistoryLedger;
  readonly traces: TraceLedger;
  readonly reading: ConversationReadingLedger;
  readonly conversationImages: ConversationImageLedger;
  readonly groupImages: GroupImagesLedger;
  private transactionDepth = 0;
  constructor(path: string) {
    this.storage = new SqliteDatabase(path);
    this.storage.db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_agent_memory_settings(agent_id TEXT PRIMARY KEY REFERENCES runtime_agents(id), settings TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_execution_memory(execution_id TEXT PRIMARY KEY REFERENCES runtime_executions(id), background TEXT NOT NULL, project_id TEXT, cwd TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_agent_setups(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_conversation_starts(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_model_checks(id TEXT PRIMARY KEY, configuration_id TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_model_checks_configuration ON runtime_model_checks(configuration_id);
      CREATE TABLE IF NOT EXISTS runtime_agent_engine_configuration(agent_id TEXT PRIMARY KEY REFERENCES runtime_agents(id), configuration_id TEXT);
      CREATE TABLE IF NOT EXISTS runtime_agent_resources(agent_id TEXT PRIMARY KEY REFERENCES runtime_agents(id),revision INTEGER NOT NULL,resource_ids TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_agents(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_agent_file_writes(id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES runtime_agents(id), payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_agent_memory_undo(agent_id TEXT NOT NULL REFERENCES runtime_agents(id), note_key TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(agent_id,note_key));
      CREATE TABLE IF NOT EXISTS runtime_agent_memory_undo_pending(write_id TEXT PRIMARY KEY REFERENCES runtime_agent_file_writes(id), payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_knowledge_pins(document_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_knowledge_file_writes(id TEXT PRIMARY KEY, document_id TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_conversations(id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES runtime_agents(id), payload TEXT NOT NULL, native_thread_id TEXT);
      CREATE TABLE IF NOT EXISTS runtime_executions(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES runtime_conversations(id), agent_id TEXT NOT NULL REFERENCES runtime_agents(id), status TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_executions_agent_status ON runtime_executions(agent_id,status);
      CREATE TABLE IF NOT EXISTS runtime_pending(execution_id TEXT NOT NULL REFERENCES runtime_executions(id), rpc_id TEXT NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(execution_id,rpc_id));
      CREATE TABLE IF NOT EXISTS runtime_steering(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES runtime_conversations(id), execution_id TEXT NOT NULL REFERENCES runtime_executions(id), payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_events(sequence INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_cron_plans(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_cron_frozen_group_bindings(conversation_id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS runtime_cron_group_intents(execution_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_cron_group_conversation ON runtime_cron_group_intents(conversation_id);
      CREATE TABLE IF NOT EXISTS runtime_cron_bash_proposals(id TEXT PRIMARY KEY, plan_id TEXT NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runtime_cron_bash_plan_proposals ON runtime_cron_bash_proposals(plan_id) WHERE state='pending';
      CREATE TABLE IF NOT EXISTS runtime_cron_runs(id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES runtime_cron_plans(id), execution_id TEXT NOT NULL UNIQUE, state TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS runtime_cron_pending_slot ON runtime_cron_runs(plan_id) WHERE state='pending';
      CREATE UNIQUE INDEX IF NOT EXISTS runtime_cron_active_slot ON runtime_cron_runs(plan_id) WHERE state IN ('dispatching','active','unknown');
      CREATE INDEX IF NOT EXISTS runtime_cron_pending_notice ON runtime_cron_runs(id)
        WHERE json_extract(payload, '$.bash.notification.state') = 'pending';
      CREATE TABLE IF NOT EXISTS runtime_cron_manual_requests(id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES runtime_cron_plans(id), run_id TEXT NOT NULL REFERENCES runtime_cron_runs(id));
    `);
    try {
      this.knowledgeHistory = new KnowledgeHistoryLedger(this.storage.db);
      this.conversationImages = new ConversationImageLedger(this.storage.db);
      this.groupImages = new GroupImagesLedger(this.storage.db);
      this.reading = new ConversationReadingLedger(this.storage.db);
      this.transaction(() => this.reading.initializeHistory());
      this.groups = new GroupLedger(this.storage.db, (operation) => this.transaction(operation));
      this.groups.initializeIdentity();
      this.browsers = new BrowserLedger(this.storage.db, (operation) => this.transaction(operation));
      this.projects = new ProjectLedger(
        this.storage.db,
        (operation) => this.transaction(operation),
        (event) => this.event(event),
      );
      this.nativeSessions = new NativeSessionLedger(this.storage.db, (operation) => this.transaction(operation));
      this.executionPreferences = new ExecutionPreferencesLedger(
        this.storage.db,
        (operation) => this.transaction(operation),
        (id) => this.conversations().find((value) => value.id === id),
        (conversation) => this.updateConversation(conversation),
        (id) => this.agents().find((value) => value.id === id),
        (agent) => this.updateAgentProfile(agent),
        () => this.conversations(),
      );
      this.traces = new TraceLedger(
        this.storage.db,
        (operation) => this.transaction(operation),
        (event) => this.event(event),
        () => this.latestSequence(),
      );
    } catch (error) {
      this.storage.close();
      throw error;
    }
  }

  workbenchPreferences(): import("@cwb/runtime-core").WorkbenchPreferences | undefined {
    const row = this.storage.db
      .prepare("SELECT value FROM runtime_metadata WHERE key='workbench-preferences'")
      .get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) : undefined;
  }
  saveWorkbenchPreferences(value: import("@cwb/runtime-core").WorkbenchPreferences): void {
    this.storage.db
      .prepare(
        "INSERT INTO runtime_metadata(key,value) VALUES('workbench-preferences',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(JSON.stringify(value));
  }
  engineProgramPaths(): Partial<Record<EngineProgram, string>> {
    const row = this.storage.db.prepare("SELECT value FROM runtime_metadata WHERE key='engine-program-paths'").get() as
      { value: string } | undefined;
    return row ? JSON.parse(row.value) : {};
  }
  saveEngineProgramPaths(value: Partial<Record<EngineProgram, string>>): void {
    this.storage.db
      .prepare(
        "INSERT INTO runtime_metadata(key,value) VALUES('engine-program-paths',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(JSON.stringify(value));
  }
  engineModelCheck(id: string): EngineModelCheck | undefined {
    return this.payload<EngineModelCheck>("SELECT payload FROM runtime_model_checks WHERE id=?", id);
  }
  engineModelChecks(): EngineModelCheck[] {
    return this.payloads<EngineModelCheck>(
      "SELECT payload FROM runtime_model_checks WHERE rowid IN (SELECT MAX(rowid) FROM runtime_model_checks GROUP BY configuration_id)",
    );
  }
  saveEngineModelCheck(value: EngineModelCheck): void {
    this.storage.db
      .prepare(
        "INSERT INTO runtime_model_checks(id,configuration_id,payload) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      )
      .run(value.requestId, value.configurationId, JSON.stringify(value));
  }

  cronGroupBindingFrozen(conversationId: string): boolean {
    return !!this.storage.db
      .prepare("SELECT 1 FROM runtime_cron_frozen_group_bindings WHERE conversation_id=?")
      .get(conversationId);
  }
  pauseGroupConversationPlans(conversationId: string, departed = false) {
    const now = new Date().toISOString();
    this.storage.db.prepare("INSERT OR IGNORE INTO runtime_cron_frozen_group_bindings VALUES(?)").run(conversationId);
    const error = departed ? "原成员已离群，未通知 Agent。" : "成员已更换工作目录，原计划暂停。";
    for (const intent of this.pendingCronGroupIntents(conversationId, -1)) {
      const run = this.cronRun(intent.runId);
      if (!run) continue;
      if (intent.kind === "bash" && run.bash?.notification?.state === "pending")
        this.saveCronRun({
          ...run,
          bash: { ...run.bash, notification: { ...run.bash.notification, state: "skipped", error } },
        });
      else if (!intent.kind && (run.state === "dispatching" || run.state === "active"))
        this.saveCronRun({ ...run, state: "cancelled", updatedAt: now, error });
    }
    this.storage.db
      .prepare(
        "DELETE FROM runtime_cron_group_intents WHERE conversation_id=? AND NOT EXISTS (SELECT 1 FROM runtime_executions e WHERE e.id=execution_id)",
      )
      .run(conversationId);
    for (const plan of this.cronPlans()) {
      if (plan.deletedAt || plan.action.payload.conversationId !== conversationId) continue;
      if (plan.enabled)
        this.saveCronPlan({
          ...plan,
          enabled: false,
          pauseReason: "user",
          revision: plan.revision + 1,
          controlVersion: (plan.controlVersion ?? 0) + 1,
          updatedAt: now,
        });
      for (const run of this.cronRuns(plan.id)) {
        if (run.state === "pending")
          this.saveCronRun({
            ...run,
            state: "cancelled",
            updatedAt: now,
            error: departed ? "原成员已离群，未通知 Agent。" : "成员已更换工作目录，原计划暂停。 ",
          });
      }
    }
  }

  saveCronGroupIntent(intent: CronGroupIntent): void {
    this.storage.db
      .prepare("INSERT OR IGNORE INTO runtime_cron_group_intents VALUES(?,?,?)")
      .run(intent.executionId, intent.conversationId, JSON.stringify(intent));
  }
  cronGroupIntent(executionId: string): CronGroupIntent | undefined {
    return this.payload<CronGroupIntent>(
      "SELECT payload FROM runtime_cron_group_intents WHERE execution_id=?",
      executionId,
    );
  }
  pendingCronGroupIntents(conversationId: string, limit = 4): CronGroupIntent[] {
    return this.payloads<CronGroupIntent>(
      "SELECT i.payload FROM runtime_cron_group_intents i WHERE i.conversation_id=? AND NOT EXISTS (SELECT 1 FROM runtime_executions e WHERE e.id=i.execution_id) ORDER BY i.rowid LIMIT ?",
      conversationId,
      limit,
    );
  }
  cronTransaction<T>(operation: () => T): T {
    return this.transaction(operation);
  }
  cronBashProposal(id: string): CronBashProposal | undefined {
    return this.payload<CronBashProposal>("SELECT payload FROM runtime_cron_bash_proposals WHERE id=?", id);
  }
  saveCronBashProposal(proposal: CronBashProposal): void {
    this.storage.db
      .prepare(
        `INSERT INTO runtime_cron_bash_proposals(id,plan_id,state,payload) VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload`,
      )
      .run(proposal.id, proposal.plan.id, proposal.state, JSON.stringify(proposal));
  }
  pendingCronBashProposalsForConversation(conversationId: string): CronBashProposal[] {
    return this.payloads<CronBashProposal>(
      "SELECT payload FROM runtime_cron_bash_proposals WHERE state='pending' AND (json_extract(payload,'$.sourceConversationId')=? OR json_extract(payload,'$.plan.action.payload.conversationId')=?)",
      conversationId,
      conversationId,
    );
  }
  pendingCronBashProposals(planId: string): CronBashProposal[] {
    return this.payloads<CronBashProposal>(
      "SELECT payload FROM runtime_cron_bash_proposals WHERE plan_id=? AND state='pending'",
      planId,
    );
  }
  cronPlans(): CronPlan[] {
    return this.payloads<CronPlan>("SELECT payload FROM runtime_cron_plans ORDER BY rowid");
  }
  cronRuns(planId?: string): CronRun[] {
    return planId
      ? this.payloads<CronRun>("SELECT payload FROM runtime_cron_runs WHERE plan_id=? ORDER BY rowid", planId)
      : this.payloads<CronRun>("SELECT payload FROM runtime_cron_runs ORDER BY rowid");
  }
  cronRunSummaries(): CronRun[] {
    return this.payloads<CronRun>(`
      SELECT CASE WHEN json_extract(payload, '$.action.type') = 'bash' THEN
        json_set(
          json_remove(payload, '$.bash.attempts[0].output', '$.bash.attempts[1].output',
            '$.bash.attempts[2].output', '$.bash.attempts[3].output'),
          '$.action.payload', json_object('conversationId', json_extract(payload, '$.action.payload.conversationId'))
        )
        ELSE payload END AS payload FROM runtime_cron_runs ORDER BY rowid
    `);
  }
  cronPendingNotifications(): CronRun[] {
    return this.payloads<CronRun>(
      "SELECT payload FROM runtime_cron_runs WHERE json_extract(payload, '$.bash.notification.state') = 'pending'",
    );
  }
  markCronBashNotificationDeferred(execution: StoredExecution): void {
    const run = execution.cronSource?.kind === "bash" ? this.cronRun(execution.cronSource.runId) : undefined;
    const notification = run?.bash?.notification;
    if (!run?.bash || notification?.executionId !== execution.id || execution.attempts !== 0)
      throw new Error("Invalid Bash notification shutdown recovery");
    this.saveCronRun({
      ...run,
      bash: { ...run.bash, notification: { ...notification, state: "pending", shutdownDeferred: true } },
    });
  }
  deferCronBashNotification(execution: StoredExecution): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.markCronBashNotificationDeferred(execution);
      return this.saveExecution(execution);
    });
  }
  cronRun(id: string): CronRun | undefined {
    return this.payload<CronRun>("SELECT payload FROM runtime_cron_runs WHERE id=?", id);
  }
  cronRunForExecution(id: string): CronRun | undefined {
    return this.payload<CronRun>("SELECT payload FROM runtime_cron_runs WHERE execution_id=?", id);
  }
  cronActive(planId: string): CronRun | undefined {
    return this.payload<CronRun>(
      "SELECT payload FROM runtime_cron_runs WHERE plan_id=? AND state IN ('dispatching','active','unknown')",
      planId,
    );
  }
  cronPending(planId: string): CronRun | undefined {
    return this.payload<CronRun>("SELECT payload FROM runtime_cron_runs WHERE plan_id=? AND state='pending'", planId);
  }
  cronHasUnfinished(planId: string): boolean {
    return !!this.cronActive(planId) || !!this.cronPending(planId);
  }
  createCronPlan(plan: CronPlan): void {
    this.storage.db
      .prepare("INSERT INTO runtime_cron_plans(id,payload) VALUES(?,?)")
      .run(plan.id, JSON.stringify(plan));
  }
  saveCronPlan(plan: CronPlan): void {
    if (
      this.storage.db.prepare("UPDATE runtime_cron_plans SET payload=? WHERE id=?").run(JSON.stringify(plan), plan.id)
        .changes !== 1
    )
      throw new Error("Cron plan does not exist");
  }
  saveCronRun(run: CronRun): void {
    if (
      this.storage.db
        .prepare("UPDATE runtime_cron_runs SET state=?,payload=? WHERE id=? AND plan_id=? AND execution_id=?")
        .run(run.state, JSON.stringify(run), run.id, run.planId, run.executionId).changes !== 1
    )
      throw new Error("Cron run identity does not match");
  }
  cronManualRequest(id: string): { planId: string; runId: string } | undefined {
    return this.storage.db
      .prepare("SELECT plan_id AS planId,run_id AS runId FROM runtime_cron_manual_requests WHERE id=?")
      .get(id) as { planId: string; runId: string } | undefined;
  }
  /** Cursor, one coalesced unsent slot and manual ACK identity commit together. */
  triggerCron(plan: CronPlan, candidate: CronRun, requestId?: string): CronRun {
    return this.transaction(() => {
      if (requestId) {
        const previous = this.cronManualRequest(requestId);
        if (previous) {
          if (previous.planId !== plan.id) throw new Error("Manual request belongs to another plan");
          return this.cronRun(previous.runId)!;
        }
      }
      const stored = this.cronPlans().find((value) => value.id === plan.id);
      if (
        !stored ||
        stored.deletedAt ||
        stored.revision !== plan.revision ||
        (!stored.enabled && !(candidate.source === "manual" && candidate.manualWhilePaused && requestId))
      )
        throw new Error("Cron plan is disabled or changed");
      if (candidate.source === "schedule" && stored.once?.triggeredAt)
        throw new Error("A one-time occurrence is already recorded");
      if (
        candidate.planId !== plan.id ||
        candidate.planRevision !== plan.revision ||
        candidate.state !== "pending" ||
        JSON.stringify(candidate.action) !== JSON.stringify(plan.action)
      )
        throw new Error("Cron trigger identity does not match plan");
      const pending = this.cronPending(plan.id);
      if (pending && pending.planRevision !== plan.revision)
        throw new Error("Pending cron action has another revision");
      const run = pending
        ? {
            ...pending,
            ...(candidate.manualWhilePaused ? { manualWhilePaused: true as const } : {}),
            coveredThrough:
              pending.coveredThrough > candidate.coveredThrough ? pending.coveredThrough : candidate.coveredThrough,
            updatedAt: candidate.updatedAt,
          }
        : candidate;
      if (pending) this.saveCronRun(run);
      else
        this.storage.db
          .prepare("INSERT INTO runtime_cron_runs(id,plan_id,execution_id,state,payload) VALUES(?,?,?,?,?)")
          .run(run.id, run.planId, run.executionId, run.state, JSON.stringify(run));
      this.saveCronPlan(
        candidate.source === "schedule" && plan.once ? { ...plan, once: { ...plan.once, runId: run.id } } : plan,
      );
      if (requestId)
        this.storage.db
          .prepare("INSERT INTO runtime_cron_manual_requests(id,plan_id,run_id) VALUES(?,?,?)")
          .run(requestId, plan.id, run.id);
      return run;
    });
  }
  /** A failed run and the plan pause must be indivisible before another dispatch. */
  finishCronRun(run: CronRun, plan?: CronPlan): void {
    if (plan && plan.id !== run.planId) throw new Error("Cron run belongs to another plan");
    this.transaction(() => {
      this.saveCronRun(run);
      if (plan) this.saveCronPlan(plan);
    });
  }

  initializeOwnedEngineConfiguration(): void {
    if (this.storage.db.prepare("SELECT value FROM runtime_metadata WHERE key='owned-engine-configuration'").get())
      return;
    if (this.storage.db.prepare("SELECT id FROM runtime_agents LIMIT 1").get())
      throw new Error("旧版应用数据不兼容，请使用新的应用数据目录重新初始化；不会读取或迁移原生历史。");
    this.storage.db.prepare("INSERT INTO runtime_metadata(key,value) VALUES('owned-engine-configuration','1')").run();
  }
  agentEngineConfiguration(agentId: string): { agentId: string; configurationId: string | null } {
    const row = this.storage.db
      .prepare("SELECT configuration_id AS configurationId FROM runtime_agent_engine_configuration WHERE agent_id=?")
      .get(agentId) as { configurationId: string | null } | undefined;
    return { agentId, configurationId: row?.configurationId ?? null };
  }
  setAgentEngineConfiguration(agentId: string, configurationId: string | null): void {
    this.storage.db
      .prepare(
        "INSERT INTO runtime_agent_engine_configuration(agent_id,configuration_id) VALUES(?,?) ON CONFLICT(agent_id) DO UPDATE SET configuration_id=excluded.configuration_id",
      )
      .run(agentId, configurationId);
  }
  replaceAgentEngineConfiguration(agentId: string, expectedId: string, configurationId: string): boolean {
    return (
      this.storage.db
        .prepare(
          "UPDATE runtime_agent_engine_configuration SET configuration_id=? WHERE agent_id=? AND configuration_id=?",
        )
        .run(configurationId, agentId, expectedId).changes === 1
    );
  }
  configurationBound(id: string): boolean {
    return !!this.storage.db
      .prepare("SELECT agent_id FROM runtime_agent_engine_configuration WHERE configuration_id=? LIMIT 1")
      .get(id);
  }
  configurationAgentIds(id: string): string[] {
    return (
      this.storage.db
        .prepare(
          "SELECT agent_id AS id FROM runtime_agent_engine_configuration WHERE configuration_id=? ORDER BY agent_id",
        )
        .all(id) as { id: string }[]
    ).map((agent) => agent.id);
  }
  engineConfigurationBindings(): { agentId: string; configurationId: string }[] {
    return this.storage.db
      .prepare(
        "SELECT agent_id AS agentId,configuration_id AS configurationId FROM runtime_agent_engine_configuration WHERE configuration_id IS NOT NULL ORDER BY agent_id",
      )
      .all() as { agentId: string; configurationId: string }[];
  }
  agentResources(agentId: string): AgentResourceSelection {
    const row = this.storage.db
      .prepare("SELECT revision,resource_ids AS resourceIds FROM runtime_agent_resources WHERE agent_id=?")
      .get(agentId) as { revision: number; resourceIds: string } | undefined;
    return { agentId, revision: row?.revision ?? 0, resourceIds: row ? JSON.parse(row.resourceIds) : [] };
  }
  saveAgentResources(agentId: string, expectedRevision: number, resourceIds: readonly string[]): boolean {
    return (
      this.storage.db
        .prepare(
          "INSERT INTO runtime_agent_resources(agent_id,revision,resource_ids) VALUES(?,?,?) ON CONFLICT(agent_id) DO UPDATE SET revision=excluded.revision,resource_ids=excluded.resource_ids WHERE runtime_agent_resources.revision=?",
        )
        .run(agentId, expectedRevision + 1, JSON.stringify(resourceIds), expectedRevision).changes === 1
    );
  }
  removeResourceBindings(id: string, remove: () => void): void {
    this.transaction(() => {
      const rows = this.storage.db
        .prepare(
          "SELECT agent_id AS agentId FROM runtime_agent_resources WHERE EXISTS (SELECT 1 FROM json_each(resource_ids) WHERE value=?)",
        )
        .all(id) as { agentId: string }[];
      for (const { agentId } of rows) {
        const selection = this.agentResources(agentId);
        this.saveAgentResources(
          agentId,
          selection.revision,
          selection.resourceIds.filter((value) => value !== id),
        );
      }
      remove();
    });
  }
  resourceBound(id: string): boolean {
    return !!this.storage.db
      .prepare("SELECT agent_id FROM runtime_agent_resources,json_each(resource_ids) WHERE json_each.value=? LIMIT 1")
      .get(id);
  }
  agents(): Agent[] {
    return this.payloads<Agent>("SELECT payload FROM runtime_agents ORDER BY rowid");
  }
  fileWrites(agentId?: string): AgentFileWrite[] {
    return agentId
      ? this.payloads<AgentFileWrite>(
          "SELECT payload FROM runtime_agent_file_writes WHERE agent_id=? ORDER BY rowid",
          agentId,
        )
      : this.payloads<AgentFileWrite>("SELECT payload FROM runtime_agent_file_writes ORDER BY rowid");
  }
  createFileWrite(value: AgentFileWrite): void {
    this.storage.db
      .prepare("INSERT INTO runtime_agent_file_writes(id,agent_id,payload) VALUES(?,?,?)")
      .run(value.id, value.agentId, JSON.stringify(value));
  }
  finishFileWrite(value: AgentFileWrite): void {
    if (
      this.storage.db
        .prepare("UPDATE runtime_agent_file_writes SET payload=? WHERE id=?")
        .run(JSON.stringify(value), value.id).changes !== 1
    )
      throw new Error("Agent file intent does not exist");
  }
  memoryUndoRecords(agentId: string): StoredAgentMemoryUndo[] {
    return this.payloads<StoredAgentMemoryUndo>(
      "SELECT payload FROM runtime_agent_memory_undo WHERE agent_id=? ORDER BY note_key",
      agentId,
    );
  }
  memoryUndoRecord(agentId: string, key: string): StoredAgentMemoryUndo | undefined {
    return this.payload<StoredAgentMemoryUndo>(
      "SELECT payload FROM runtime_agent_memory_undo WHERE agent_id=? AND note_key=?",
      agentId,
      key,
    );
  }
  createMemoryWrite(intent: AgentFileWrite, change: AgentMemoryUndoChange): void {
    this.transaction(() => {
      this.createFileWrite(intent);
      this.storage.db
        .prepare("INSERT INTO runtime_agent_memory_undo_pending(write_id,payload) VALUES(?,?)")
        .run(intent.id, JSON.stringify(change));
    });
  }
  finishDocumentWrite(intent: AgentFileWrite): void {
    this.transaction(() => {
      this.finishFileWrite(intent);
      const change = this.payload<AgentMemoryUndoChange>(
        "SELECT payload FROM runtime_agent_memory_undo_pending WHERE write_id=?",
        intent.id,
      );
      if (!change) return;
      if (intent.state === "applied") {
        if (change.kind === "record") {
          this.storage.db
            .prepare(
              "INSERT INTO runtime_agent_memory_undo(agent_id,note_key,payload) VALUES(?,?,?) ON CONFLICT(agent_id,note_key) DO UPDATE SET payload=excluded.payload",
            )
            .run(intent.agentId, change.value.key, JSON.stringify(change.value));
        } else {
          this.storage.db
            .prepare(
              "DELETE FROM runtime_agent_memory_undo WHERE agent_id=? AND note_key=? AND json_extract(payload,'$.id')=?",
            )
            .run(intent.agentId, change.key, change.id);
        }
      }
      this.storage.db.prepare("DELETE FROM runtime_agent_memory_undo_pending WHERE write_id=?").run(intent.id);
    });
  }
  knowledgePins(): Map<string, KnowledgePins> {
    const rows = this.storage.db.prepare("SELECT document_id, payload FROM runtime_knowledge_pins").all() as {
      document_id: string;
      payload: string;
    }[];
    return new Map(rows.map((row) => [row.document_id, JSON.parse(row.payload) as KnowledgePins]));
  }
  knowledgeDocumentPins(id: string): KnowledgePins | undefined {
    const row = this.storage.db.prepare("SELECT payload FROM runtime_knowledge_pins WHERE document_id=?").get(id) as
      { payload: string } | undefined;
    return row && JSON.parse(row.payload);
  }
  saveKnowledgePins(id: string, expectedRevision: number, pins: KnowledgePins): boolean {
    return (
      this.storage.db
        .prepare(
          `INSERT INTO runtime_knowledge_pins(document_id,revision,payload) VALUES(?,?,?)
      ON CONFLICT(document_id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload
      WHERE runtime_knowledge_pins.revision=?`,
        )
        .run(id, pins.revision, JSON.stringify(pins), expectedRevision).changes === 1
    );
  }
  knowledgeTransaction<T>(operation: () => T): T {
    return this.transaction(operation);
  }
  deleteKnowledgePins(id: string): void {
    this.storage.db.prepare("DELETE FROM runtime_knowledge_pins WHERE document_id=?").run(id);
  }
  knowledgeWrites(): KnowledgeFileWrite[] {
    return this.payloads<KnowledgeFileWrite>("SELECT payload FROM runtime_knowledge_file_writes ORDER BY rowid");
  }
  createKnowledgeWrite(value: KnowledgeFileWrite): void {
    this.storage.db
      .prepare("INSERT INTO runtime_knowledge_file_writes(id,document_id,payload) VALUES(?,?,?)")
      .run(value.id, value.documentId, JSON.stringify(value));
  }
  finishKnowledgeWrite(value: KnowledgeFileWrite): void {
    if (
      this.storage.db
        .prepare("UPDATE runtime_knowledge_file_writes SET payload=? WHERE id=?")
        .run(JSON.stringify(value), value.id).changes !== 1
    )
      throw new Error("Knowledge write intent does not exist");
  }
  conversations(): Conversation[] {
    return this.payloads<Conversation>("SELECT payload FROM runtime_conversations ORDER BY rowid");
  }
  conversation(id: string): Conversation | undefined {
    return this.payload<Conversation>("SELECT payload FROM runtime_conversations WHERE id=?", id);
  }
  executions(): StoredExecution[] {
    return this.payloads<StoredExecution>("SELECT payload FROM runtime_executions ORDER BY rowid");
  }
  agentMemorySettings(agentId: string): string {
    const row = this.storage.db
      .prepare("SELECT settings FROM runtime_agent_memory_settings WHERE agent_id=?")
      .get(agentId) as { settings: string } | undefined;
    return row?.settings ?? '{"memory":false,"recent":false}';
  }

  saveAgentMemorySettings(agentId: string, settings: string) {
    this.storage.db
      .prepare(
        "INSERT INTO runtime_agent_memory_settings(agent_id, settings) VALUES(?,?) ON CONFLICT(agent_id) DO UPDATE SET settings=excluded.settings",
      )
      .run(agentId, settings);
  }

  frozenExecutionMemory(id: string): string | undefined {
    const row = this.storage.db
      .prepare("SELECT background FROM runtime_execution_memory WHERE execution_id=?")
      .get(id) as { background: string } | undefined;
    return row?.background;
  }

  freezeExecutionMemory(id: string, background: string, conversation: Conversation) {
    this.storage.db
      .prepare("INSERT INTO runtime_execution_memory(execution_id,background,project_id,cwd) VALUES(?,?,?,?)")
      .run(id, background, conversation.projectId ?? null, conversation.cwd);
  }

  recentPrivateConversationExamples(conversation: Conversation) {
    return this.storage.db
      .prepare(
        `
      SELECT c.id, substr(json_extract(c.payload,'$.title'),1,120) AS title,
             substr(json_extract(e.payload,'$.input'),1,600) AS input,
             substr(json_extract(e.payload,'$.output'),1,600) AS output
      FROM runtime_executions e JOIN runtime_conversations c ON c.id=e.conversation_id
      LEFT JOIN runtime_execution_memory m ON m.execution_id=e.id
      WHERE e.agent_id=? AND e.status='completed' AND c.id<>?
        AND json_extract(c.payload,'$.purpose') IS NULL
        AND NOT EXISTS (SELECT 1 FROM runtime_group_members g WHERE g.conversation_id=c.id AND g.agent_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM runtime_group_old_bindings g WHERE g.conversation_id=c.id AND json_extract(g.payload,'$.remote') IS NULL)
        AND NOT EXISTS (SELECT 1 FROM runtime_group_worker_bindings g WHERE g.conversation_id=c.id)
        AND json_extract(c.payload,'$.cwd')=?
        AND json_extract(c.payload,'$.projectId') IS ?
        AND ((m.execution_id IS NOT NULL AND m.cwd=? AND m.project_id IS ?)
          OR (m.execution_id IS NULL AND coalesce(json_extract(c.payload,'$.projectRevision'),0)=0))
        AND json_extract(e.payload,'$.humanMessage')=1
        AND json_extract(e.payload,'$.origin') IS NULL
        AND json_extract(e.payload,'$.cronSource') IS NULL
        AND NOT EXISTS (SELECT 1 FROM runtime_cron_runs r WHERE r.execution_id=e.id)
        AND length(json_extract(e.payload,'$.output'))>0
      ORDER BY e.rowid DESC LIMIT 3
    `,
      )
      .all(
        conversation.agentId,
        conversation.id,
        conversation.cwd,
        conversation.projectId ?? null,
        conversation.cwd,
        conversation.projectId ?? null,
      ) as {
      id: string;
      title: string | null;
      input: string;
      output: string;
    }[];
  }

  execution(id: string): StoredExecution | undefined {
    return this.payload<StoredExecution>("SELECT payload FROM runtime_executions WHERE id=?", id);
  }
  hasUnknown(agentId: string): boolean {
    return !!this.storage.db
      .prepare("SELECT id FROM runtime_executions WHERE agent_id=? AND status='unknown' LIMIT 1")
      .get(agentId);
  }
  steeringById(id: string) {
    return this.payload<StoredSteering>("SELECT payload FROM runtime_steering WHERE id=?", id);
  }
  steering(): StoredSteering[] {
    return this.payloads<StoredSteering>("SELECT payload FROM runtime_steering ORDER BY rowid");
  }
  createSteering(value: StoredSteering): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.storage.db
        .prepare("INSERT INTO runtime_steering(id,conversation_id,execution_id,payload) VALUES(?,?,?,?)")
        .run(value.id, value.conversationId, value.executionId, JSON.stringify(value));
      return this.event({ type: "steering.updated", conversationId: value.conversationId, steering: value });
    });
  }
  saveSteering(value: StoredSteering): RuntimeEventEnvelope {
    return this.transaction(() => {
      const accepted =
        value.state === "accepted" &&
        this.payload<StoredSteering>("SELECT payload FROM runtime_steering WHERE id=?", value.id)?.state !== "accepted";
      if (
        this.storage.db.prepare("UPDATE runtime_steering SET payload=? WHERE id=?").run(JSON.stringify(value), value.id)
          .changes !== 1
      )
        throw new Error("Steering record does not exist");
      return this.event({
        type: "steering.updated",
        conversationId: value.conversationId,
        steering: value,
        ...(accepted ? { messageActivity: { kind: "input" } } : {}),
      });
    });
  }
  pending(): StoredPendingRequest[] {
    return this.payloads<StoredPendingRequest>(
      "SELECT payload FROM runtime_pending WHERE state!='resolved' ORDER BY rowid",
    );
  }

  createAgent(agent: Agent, initialResources?: readonly string[]): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.storage.db
        .prepare("INSERT INTO runtime_agents(id,payload) VALUES(?,?)")
        .run(agent.id, JSON.stringify(agent));
      if (initialResources?.length && !this.saveAgentResources(agent.id, 0, initialResources))
        throw Error("Initial Agent resources could not be saved");
      return this.event({ type: "agent.created", agent });
    });
  }
  updateAgentProfile(agent: Agent): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.storage.db.prepare("UPDATE runtime_agents SET payload=? WHERE id=?").run(JSON.stringify(agent), agent.id);
      return this.event({ type: "agent.updated", agent });
    });
  }
  setAgentPaused(id: string, paused: boolean): RuntimeEventEnvelope | undefined {
    return this.transaction(() => {
      const previous = this.payload<Agent>("SELECT payload FROM runtime_agents WHERE id=?", id);
      if (!previous || !!previous.manuallyPaused === paused) return undefined;
      const agent = { ...previous, manuallyPaused: paused };
      this.storage.db.prepare("UPDATE runtime_agents SET payload=? WHERE id=?").run(JSON.stringify(agent), id);
      return this.event({ type: "agent.updated", agent });
    });
  }
  setAgentArchived(id: string, archived: boolean): RuntimeEventEnvelope | undefined {
    return this.transaction(() => {
      const previous = this.payload<Agent>("SELECT payload FROM runtime_agents WHERE id=?", id);
      if (!previous || !!previous.archived === archived) return undefined;
      const agent = { ...previous, archived };
      this.storage.db.prepare("UPDATE runtime_agents SET payload=? WHERE id=?").run(JSON.stringify(agent), id);
      const preferences = this.workbenchPreferences();
      if (archived && preferences?.defaultAgentId === id)
        this.saveWorkbenchPreferences({ ...preferences, revision: preferences.revision + 1, defaultAgentId: null });
      return this.event({ type: "agent.updated", agent });
    });
  }
  agentSetup(id: string): import("@cwb/runtime-core").AgentSetupRecord | undefined {
    return this.payload("SELECT payload FROM runtime_agent_setups WHERE id=?", id);
  }
  createAgentSetup(
    record: import("@cwb/runtime-core").AgentSetupRecord,
    initialResources = record.intent.resourceIds,
  ): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.storage.db
        .prepare("INSERT INTO runtime_agent_setups(id,payload) VALUES(?,?)")
        .run(record.intent.id, JSON.stringify(record));
      const event = this.createAgent(record.agent, initialResources);
      this.setAgentEngineConfiguration(record.agent.id, record.configurationId);
      if (record.preferences) this.saveWorkbenchPreferences(record.preferences);
      return event;
    });
  }
  conversationStart(id: string): import("@cwb/runtime-core").ConversationStartRecord | undefined {
    return this.payload("SELECT payload FROM runtime_conversation_starts WHERE id=?", id);
  }
  createConversationStart(
    record: import("@cwb/runtime-core").ConversationStartRecord,
    conversation: Conversation,
    execution: StoredExecution,
  ): RuntimeEventEnvelope[] {
    return this.transaction(() => {
      this.storage.db
        .prepare("INSERT INTO runtime_conversation_starts(id,payload) VALUES(?,?)")
        .run(record.request.id, JSON.stringify(record));
      const created = this.createConversation(conversation);
      this.conversationImages.claim(
        {
          requestId: record.request.id,
          executionId: execution.id,
          conversationId: conversation.id,
        },
        (record.request.images ?? []).map((image) => image.id),
      );
      return [created, this.createExecution(execution)];
    });
  }
  createConversation(conversation: Conversation): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.storage.db
        .prepare("INSERT INTO runtime_conversations(id,agent_id,payload) VALUES(?,?,?)")
        .run(conversation.id, conversation.agentId, JSON.stringify(conversation));
      return this.event({ type: "conversation.created", conversation });
    });
  }
  updateConversation(conversation: Conversation): RuntimeEventEnvelope {
    return this.transaction(() => {
      if (
        this.storage.db
          .prepare("UPDATE runtime_conversations SET payload=? WHERE id=? AND agent_id=?")
          .run(JSON.stringify(conversation), conversation.id, conversation.agentId).changes !== 1
      )
        throw new Error("Conversation does not exist or Agent differs");
      return this.event({ type: "conversation.updated", conversation });
    });
  }
  createExecution(execution: StoredExecution): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.storage.db
        .prepare("INSERT INTO runtime_executions(id,conversation_id,agent_id,status,payload) VALUES(?,?,?,?,?)")
        .run(execution.id, execution.conversationId, execution.agentId, execution.status, JSON.stringify(execution));
      const messageActivity = deliveredReply(execution)
        ? { kind: "reply" as const, executionId: execution.id }
        : !execution.origin && (execution.input.trim() || execution.knowledgeReferences?.length)
          ? { kind: "input" as const }
          : undefined;
      return this.event({
        type: "execution.stored",
        conversationId: execution.conversationId,
        execution,
        messageActivity,
      });
    });
  }
  saveExecution(execution: StoredExecution, shutdownDeferredRun?: CronRun): RuntimeEventEnvelope {
    if (
      shutdownDeferredRun &&
      (execution.id !== shutdownDeferredRun.executionId || execution.status !== "cancelled" || execution.attempts !== 0)
    )
      throw new Error("Shutdown deferral requires a confirmed never-started cancellation");
    return this.transaction(() => {
      if (shutdownDeferredRun) this.saveCronRun({ ...shutdownDeferredRun, shutdownDeferred: true });
      const previous = deliveredReply(execution) ? this.execution(execution.id) : undefined;
      if (
        this.storage.db
          .prepare("UPDATE runtime_executions SET status=?,payload=? WHERE id=?")
          .run(execution.status, JSON.stringify(execution), execution.id).changes !== 1
      )
        throw new Error("Execution does not exist");
      return this.event({
        type: "execution.stored",
        conversationId: execution.conversationId,
        execution,
        ...(deliveredReply(execution) && previous && !deliveredReply(previous)
          ? { messageActivity: { kind: "reply", executionId: execution.id } }
          : {}),
      });
    });
  }
  resumeCronExecution(execution: StoredExecution, run: CronRun): RuntimeEventEnvelope {
    if (execution.id !== run.executionId || execution.status !== "queued" || execution.attempts !== 0)
      throw new Error("Cron resume requires a never-started execution");
    return this.transaction(() => {
      this.saveCronRun({ ...run, shutdownDeferred: false });
      if (
        this.storage.db
          .prepare("UPDATE runtime_executions SET status=?,payload=? WHERE id=?")
          .run(execution.status, JSON.stringify(execution), execution.id).changes !== 1
      )
        throw new Error("Execution does not exist");
      return this.event({ type: "execution.stored", conversationId: execution.conversationId, execution });
    });
  }
  workspaceToolEvents(conversationId: string, after: number, limit: number) {
    const rows = this.storage.db
      .prepare(
        "SELECT sequence,CASE WHEN json_extract(payload,'$.type')='tool.completed' AND json_extract(payload,'$.conversationId')=? THEN payload ELSE NULL END AS payload FROM runtime_events WHERE sequence>? ORDER BY sequence LIMIT ?",
      )
      .all(conversationId, after, limit) as Array<{ sequence: number; payload: string | null }>;
    return {
      events: rows
        .filter((row) => row.payload !== null)
        .map((row) => ({ sequence: row.sequence, event: JSON.parse(row.payload!) })),
      sequence: rows.at(-1)?.sequence ?? after,
      hasMore: rows.length === limit,
    };
  }
  saveBrowserTakeoverRequest(request: import("@cwb/runtime-core").BrowserTakeoverRequest): RuntimeEventEnvelope {
    return this.transaction(() => {
      this.browsers.saveTakeoverRequest(request);
      return this.event({ type: "browser.takeover-request", conversationId: request.owner.conversationId, request });
    });
  }
  saveToolCompletion(event: Extract<RuntimeServiceEvent, { type: "tool.completed" }>): RuntimeEventEnvelope {
    return this.transaction(() => this.event(event));
  }
  appendOutput(id: string, text: string): RuntimeEventEnvelope {
    return this.transaction(() => {
      const execution = this.execution(id);
      if (!execution) throw new Error("Execution does not exist");
      this.storage.db
        .prepare("UPDATE runtime_executions SET payload=? WHERE id=?")
        .run(JSON.stringify({ ...execution, output: (execution.output ?? "") + text }), id);
      return this.event({ type: "execution.output", conversationId: execution.conversationId, executionId: id, text });
    });
  }
  managedNativeSessionIds(engine: import("@cwb/runtime-core").NativeSessionEngine): string[] {
    const rows = this.storage.db
      .prepare(
        `
      SELECT c.native_thread_id AS id FROM runtime_conversations c JOIN runtime_agents a ON a.id=c.agent_id
      WHERE c.native_thread_id IS NOT NULL AND json_extract(a.payload,'$.engine')=?
    `,
      )
      .all(engine) as { id: string }[];
    return rows.map(({ id }) => id);
  }
  nativeThreadId(id: string): string | undefined {
    const row = this.storage.db
      .prepare("SELECT native_thread_id AS id FROM runtime_conversations WHERE id=?")
      .get(id) as { id: string | null } | undefined;
    return row?.id ?? undefined;
  }
  bindNativeThread(id: string, nativeId: string): void {
    if (
      this.storage.db.prepare("UPDATE runtime_conversations SET native_thread_id=? WHERE id=?").run(nativeId, id)
        .changes !== 1
    )
      throw new Error("Conversation does not exist");
  }
  bindNativeTurn(id: string, nativeTurnId: string): RuntimeEventEnvelope {
    const execution = this.execution(id);
    if (!execution) throw new Error("Execution does not exist");
    return this.saveExecution({ ...execution, nativeTurnId });
  }
  savePending(request: Omit<StoredPendingRequest, "state">): RuntimeEventEnvelope {
    return this.transaction(() => {
      const pending: StoredPendingRequest = { ...request, state: "pending" };
      const changes = this.storage.db
        .prepare(
          `INSERT INTO runtime_pending(execution_id,rpc_id,state,payload) VALUES(?,?,'pending',?)
          ON CONFLICT(execution_id,rpc_id) DO UPDATE SET state='pending',payload=excluded.payload
          WHERE runtime_pending.state='resolved' AND COALESCE(json_extract(runtime_pending.payload,'$.attempt'),0)<COALESCE(json_extract(excluded.payload,'$.attempt'),0)`,
        )
        .run(request.executionId, JSON.stringify(request.requestId), JSON.stringify(pending)).changes;
      if (changes !== 1) throw new Error("Native request ID already belongs to an unresolved or identical attempt");
      return this.event({ type: "request.pending", conversationId: request.conversationId, request: pending });
    });
  }
  transitionPending(
    executionId: string,
    requestId: string | number,
    expected: StoredPendingRequest["state"][],
    state: StoredPendingRequest["state"],
    responseIntent?: StoredPendingRequest["responseIntent"],
  ): RuntimeEventEnvelope | undefined {
    return this.transaction(() => {
      const pending = this.payload<StoredPendingRequest>(
        "SELECT payload FROM runtime_pending WHERE execution_id=? AND rpc_id=?",
        executionId,
        JSON.stringify(requestId),
      );
      if (!pending || !expected.includes(pending.state)) return undefined;
      const updated = { ...pending, state, ...(responseIntent ? { responseIntent } : {}) };
      this.storage.db
        .prepare("UPDATE runtime_pending SET state=?,payload=? WHERE execution_id=? AND rpc_id=?")
        .run(state, JSON.stringify(updated), executionId, JSON.stringify(requestId));
      return this.event({ type: "request.updated", conversationId: pending.conversationId, request: updated });
    });
  }
  acceptInputResponse(executionId: string, requestId: string | number, attempt: number, nativeTurnId: string) {
    return this.transaction(() => {
      const pending = this.payload<StoredPendingRequest>(
        "SELECT payload FROM runtime_pending WHERE execution_id=? AND rpc_id=?",
        executionId,
        JSON.stringify(requestId),
      );
      if (
        !pending ||
        pending.responseIntent?.kind !== "input" ||
        pending.attempt !== attempt ||
        pending.nativeTurnId !== nativeTurnId
      )
        return;
      const updated: StoredPendingRequest = {
        ...pending,
        state: pending.state === "responding" ? "submitted" : pending.state,
        responseAccepted: true,
      };
      this.storage.db
        .prepare("UPDATE runtime_pending SET state=?,payload=? WHERE execution_id=? AND rpc_id=?")
        .run(updated.state, JSON.stringify(updated), executionId, JSON.stringify(requestId));
      return this.event({ type: "request.updated", conversationId: pending.conversationId, request: updated });
    });
  }
  groupRequestActivity(executionId: string) {
    const requests = this.payloads<StoredPendingRequest>(
      "SELECT payload FROM runtime_pending WHERE execution_id=?",
      executionId,
    );
    if (!requests.length) return;
    const input = (request: StoredPendingRequest) =>
      request.kind === "input" ||
      (!request.kind && ["user.questions", "item/tool/requestUserInput"].includes(request.method));
    return {
      pendingInput: requests.some(
        (request) => input(request) && request.state !== "resolved" && !request.responseAccepted,
      ),
      answeredInput: requests.some((request) => input(request) && !!request.responseAccepted),
      pendingApproval: requests.some((request) => !input(request) && request.state !== "resolved"),
    };
  }
  resolvePending(
    executionId: string,
    requestId: string | number,
    target?: { attempt: number; nativeTurnId: string },
  ): RuntimeEventEnvelope | undefined {
    return this.transaction(() => {
      const pending = this.payload<StoredPendingRequest>(
        "SELECT payload FROM runtime_pending WHERE execution_id=? AND rpc_id=? AND state!='resolved'",
        executionId,
        JSON.stringify(requestId),
      );
      if (!pending || (target && (pending.attempt !== target.attempt || pending.nativeTurnId !== target.nativeTurnId)))
        return undefined;
      this.storage.db
        .prepare("UPDATE runtime_pending SET state='resolved',payload=? WHERE execution_id=? AND rpc_id=?")
        .run(JSON.stringify({ ...pending, state: "resolved" }), executionId, JSON.stringify(requestId));
      return this.event({ type: "request.resolved", conversationId: pending.conversationId, executionId, requestId });
    });
  }
  /** Conservative startup projection, not proof of native process termination. */
  recover(): RuntimeEventEnvelope[] {
    return this.transaction(() => {
      const events: RuntimeEventEnvelope[] = [];
      const blocked = new Set<string>();
      const pausedAgents = new Set(
        this.agents()
          .filter((agent) => agent.manuallyPaused)
          .map((agent) => agent.id),
      );
      for (const execution of this.executions()) {
        if (execution.status === "configuration-blocked") blocked.add(execution.conversationId);
        if (
          execution.status === "queued" &&
          (blocked.has(execution.conversationId) || (execution.attempts === 0 && pausedAgents.has(execution.agentId)))
        )
          continue;
        if (!["running", "retrying", "queued"].includes(execution.status)) continue;
        if (execution.status === "queued" && execution.attempts === 0 && execution.cronSource?.kind === "bash") {
          events.push(this.deferCronBashNotification({ ...execution, status: "paused" }));
          continue;
        }
        const recovered: StoredExecution = {
          ...execution,
          status: execution.status === "queued" ? "paused" : "unknown",
          error:
            execution.status === "queued"
              ? "Not started; paused after service restart"
              : "Native execution outcome requires read-only reconciliation",
        };
        this.storage.db
          .prepare("UPDATE runtime_executions SET status=?,payload=? WHERE id=?")
          .run(recovered.status, JSON.stringify(recovered), recovered.id);
        events.push(
          this.event({ type: "execution.stored", conversationId: recovered.conversationId, execution: recovered }),
        );
      }
      for (const steering of this.steering()) {
        if (steering.state !== "sending") continue;
        const value: StoredSteering = {
          ...steering,
          state: "unknown",
          error: "Service restarted before steering acknowledgement; do not resend automatically",
        };
        this.storage.db
          .prepare("UPDATE runtime_steering SET payload=? WHERE id=?")
          .run(JSON.stringify(value), value.id);
        events.push(this.event({ type: "steering.updated", conversationId: value.conversationId, steering: value }));
      }
      for (const pending of this.pending()) {
        if ([sharedKnowledgeMethod, cronBashApprovalMethod].includes(pending.method) && pending.state === "pending")
          continue;
        if (!["pending", "responding", "submitted"].includes(pending.state)) continue;
        this.storage.db
          .prepare("UPDATE runtime_pending SET state='unknown',payload=? WHERE execution_id=? AND rpc_id=?")
          .run(
            JSON.stringify({ ...pending, state: "unknown" }),
            pending.executionId,
            JSON.stringify(pending.requestId),
          );
        events.push(
          this.event({
            type: "request.updated",
            conversationId: pending.conversationId,
            request: { ...pending, state: "unknown" },
          }),
        );
      }
      return events;
    });
  }
  eventsAfter(sequence = 0, limit = 200): RuntimeEventEnvelope[] {
    const rows = this.storage.db
      .prepare("SELECT sequence,payload FROM runtime_events WHERE sequence>? ORDER BY sequence LIMIT ?")
      .all(sequence, limit) as Array<{ sequence: number; payload: string }>;
    return rows.map((row) => ({ sequence: row.sequence, event: JSON.parse(row.payload) as RuntimeServiceEvent }));
  }
  latestSequence(): number {
    return (
      this.storage.db.prepare("SELECT COALESCE(MAX(sequence),0) AS sequence FROM runtime_events").get() as {
        sequence: number;
      }
    ).sequence;
  }
  markConversationRead(conversationId: string, through: number): RuntimeEventEnvelope | undefined {
    return this.transaction(() => this.reading.mark(conversationId, through, (event) => this.event(event)));
  }
  close(): void {
    this.storage.close();
  }

  private event(event: RuntimeServiceEvent): RuntimeEventEnvelope {
    this.storage.db.prepare("INSERT INTO runtime_events(payload) VALUES(?)").run(JSON.stringify(event));
    const row = this.storage.db.prepare("SELECT last_insert_rowid() AS sequence").get() as { sequence: number };
    if (event.messageActivity) {
      const conversationId = runtimeServiceEventConversationId(event);
      if (conversationId) this.reading.note(conversationId, row.sequence, event.messageActivity);
    }
    return { sequence: row.sequence, event };
  }
  private transaction<T>(operation: () => T): T {
    const depth = this.transactionDepth++,
      savepoint = `runtime_nested_${depth}`;
    try {
      this.storage.db.exec(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
      try {
        const result = operation();
        this.storage.db.exec(depth === 0 ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        try {
          if (depth === 0) this.storage.db.exec("ROLLBACK");
          else {
            this.storage.db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            this.storage.db.exec(`RELEASE SAVEPOINT ${savepoint}`);
          }
        } catch {
          /* Rollback cleanup must preserve original failure. */
        }
        throw error;
      }
    } finally {
      this.transactionDepth--;
    }
  }
  private payload<T>(sql: string, ...args: unknown[]): T | undefined {
    const row = this.storage.db.prepare(sql).get(...args) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as T) : undefined;
  }
  private payloads<T>(sql: string, ...args: unknown[]): T[] {
    return (this.storage.db.prepare(sql).all(...args) as Array<{ payload: string }>).map(
      (row) => JSON.parse(row.payload) as T,
    );
  }
}

export type { NativeSessionLedger, NativeExecutionRequest, NativeQueuePause } from "./native-sessions.js";
