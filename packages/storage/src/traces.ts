import type {
  RuntimeTraceItem,
  NativeTraceContext,
  TraceAttemptInfo,
  RuntimeServiceEvent,
  RuntimeEventEnvelope,
  TracePage,
  TraceTextField,
  TraceActivity,
  TraceMaterial,
} from "@cwb/runtime-core";
import {
  isNativeTraceContext,
  isTraceAttemptInfo,
  isTraceActivity,
  traceIdentityText,
  traceBaseInstructionLimit,
  traceAttemptTextLimit,
} from "@cwb/runtime-core";
import type { DatabaseConnection } from "./sqlite.js";
const fields = ["name", "text", "input", "output"] as const;
const maxItems = 256,
  maxEvents = 2048,
  maxBytes = 1024 * 1024;
interface Budget {
  items: number;
  events: number;
  bytes: number;
  limited: number;
}
type ContextMaterial = "prompt" | "background" | "base" | "migration";
interface Row {
  payload: string;
  bytes: number;
}
/** UTF-8 byte limits never split a code point; exported only by the Node runtime storage subpath. */
export function tracePrefix(text: string, bytes: number) {
  let result = "",
    used = 0;
  for (const point of text) {
    const size = Buffer.byteLength(point);
    if (used + size > bytes) break;
    result += point;
    used += size;
  }
  return result;
}
export class TraceLedger {
  constructor(
    private readonly db: DatabaseConnection,
    private readonly transaction: <T>(operation: () => T) => T,
    private readonly event: (event: RuntimeServiceEvent) => RuntimeEventEnvelope,
    private readonly sequence: () => number,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_trace_items(execution_id TEXT NOT NULL REFERENCES runtime_executions(id),attempt INTEGER NOT NULL,thread_id TEXT NOT NULL,turn_id TEXT NOT NULL,item_id TEXT NOT NULL,sequence INTEGER NOT NULL,payload TEXT NOT NULL,bytes INTEGER NOT NULL,PRIMARY KEY(execution_id,attempt,thread_id,turn_id,item_id));
      CREATE INDEX IF NOT EXISTS runtime_trace_items_sequence ON runtime_trace_items(sequence);
      CREATE TABLE IF NOT EXISTS runtime_trace_events(execution_id TEXT NOT NULL REFERENCES runtime_executions(id),attempt INTEGER NOT NULL,thread_id TEXT NOT NULL,turn_id TEXT NOT NULL,event_id TEXT NOT NULL,PRIMARY KEY(execution_id,attempt,thread_id,turn_id,event_id));
      CREATE TABLE IF NOT EXISTS runtime_trace_context(execution_id TEXT NOT NULL REFERENCES runtime_executions(id),attempt INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(execution_id,attempt));
      CREATE TABLE IF NOT EXISTS runtime_trace_attempts(execution_id TEXT NOT NULL REFERENCES runtime_executions(id),attempt INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(execution_id,attempt));
      CREATE TABLE IF NOT EXISTS runtime_trace_previews(kind TEXT NOT NULL,source_id TEXT NOT NULL,payload TEXT,PRIMARY KEY(kind,source_id));
      CREATE TABLE IF NOT EXISTS runtime_trace_limits(execution_id TEXT NOT NULL REFERENCES runtime_executions(id),attempt INTEGER NOT NULL,items INTEGER NOT NULL,events INTEGER NOT NULL,bytes INTEGER NOT NULL,limited INTEGER NOT NULL,PRIMARY KEY(execution_id,attempt));
    `);
  }
  preview(kind: ContextMaterial, sourceId: string): TraceMaterial | null | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_trace_previews WHERE kind=? AND source_id=?")
      .get(kind, sourceId) as { payload: string | null } | undefined;
    if (!row) return undefined;
    if (row.payload === null) return null;
    let value: unknown;
    try {
      value = JSON.parse(row.payload);
    } catch {
      return null;
    }
    if (
      !value ||
      typeof value !== "object" ||
      !("text" in value) ||
      typeof value.text !== "string" ||
      Buffer.byteLength(value.text) > (kind === "base" ? traceBaseInstructionLimit : traceAttemptTextLimit) ||
      !("truncated" in value) ||
      typeof value.truncated !== "boolean"
    )
      return null;
    return { text: value.text, truncated: value.truncated };
  }
  savePreview(kind: ContextMaterial, sourceId: string, value: TraceMaterial | null): void {
    this.db
      .prepare("INSERT OR IGNORE INTO runtime_trace_previews VALUES(?,?,?)")
      .run(kind, sourceId, value ? JSON.stringify(value) : null);
  }
  initializePreviews(capture: () => void): void {
    this.transaction(() => {
      if (this.preview("migration", "credential-retention") !== undefined) return;
      capture();
      this.savePreview("migration", "credential-retention", null);
    });
  }
  preservePreviews(secrets: readonly string[], redact: (text: string) => string, capture: () => void): void {
    this.transaction(() => {
      const matches = this.db.prepare(
        "SELECT kind,source_id FROM runtime_trace_previews WHERE CASE WHEN json_valid(payload) THEN instr(json_extract(payload,'$.text'),?)>0 ELSE 0 END",
      );
      const update = this.db.prepare("UPDATE runtime_trace_previews SET payload=? WHERE kind=? AND source_id=?");
      for (const secret of secrets) {
        const rows = matches.all(secret) as Array<{ kind: ContextMaterial; source_id: string }>;
        for (const { kind, source_id } of rows) {
          const value = this.preview(kind, source_id);
          if (!value) continue;
          const safe = redact(value.text);
          const text = tracePrefix(safe, kind === "base" ? traceBaseInstructionLimit : traceAttemptTextLimit);
          update.run(JSON.stringify({ text, truncated: value.truncated || text !== safe }), kind, source_id);
        }
      }
      capture();
    });
  }
  saveAttempt(executionId: string, attempt: number, value: TraceAttemptInfo) {
    if (!isTraceAttemptInfo(value)) return;
    this.db
      .prepare(
        "INSERT INTO runtime_trace_attempts VALUES(?,?,?) ON CONFLICT(execution_id,attempt) DO UPDATE SET payload=excluded.payload",
      )
      .run(executionId, attempt, JSON.stringify(value));
  }
  attempt(executionId: string, attempt: number): TraceAttemptInfo | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_trace_attempts WHERE execution_id=? AND attempt=?")
      .get(executionId, attempt) as { payload: string } | undefined;
    const value: unknown = row ? JSON.parse(row.payload) : undefined;
    return isTraceAttemptInfo(value) ? value : undefined;
  }
  discardAttempt(executionId: string, attempt: number) {
    this.db.prepare("DELETE FROM runtime_trace_attempts WHERE execution_id=? AND attempt=?").run(executionId, attempt);
  }
  saveContext(value: NativeTraceContext) {
    if (!isNativeTraceContext(value)) return;
    this.db
      .prepare("INSERT OR IGNORE INTO runtime_trace_context VALUES(?,?,?)")
      .run(value.executionId, value.attempt, JSON.stringify(value));
  }
  context(conversationId: string, executionId: string, attempt: number) {
    const row = this.db
      .prepare(
        "SELECT c.payload FROM runtime_trace_context c JOIN runtime_executions e ON e.id=c.execution_id WHERE e.conversation_id=? AND c.execution_id=? AND c.attempt=?",
      )
      .get(conversationId, executionId, attempt) as { payload: string } | undefined;
    const saved: unknown = row ? JSON.parse(row.payload) : undefined;
    if (isNativeTraceContext(saved) && saved.executionId === executionId && saved.attempt === attempt)
      return { ...saved, engineRecorded: true };
    const existing = this.db
      .prepare(
        "SELECT DISTINCT t.thread_id AS nativeThreadId,t.turn_id AS nativeTurnId FROM runtime_trace_items t JOIN runtime_executions e ON e.id=t.execution_id WHERE e.conversation_id=? AND t.execution_id=? AND t.attempt=? LIMIT 2",
      )
      .all(conversationId, executionId, attempt) as Pick<NativeTraceContext, "nativeThreadId" | "nativeTurnId">[];
    if (existing.length !== 1) return;
    const legacy = { executionId, attempt, ...existing[0], limited: false };
    if (isNativeTraceContext(legacy)) return { ...legacy, engineRecorded: false };
  }
  save(value: Omit<RuntimeTraceItem, "firstObservedAt">, eventId: string): RuntimeEventEnvelope | undefined {
    return this.transaction(() => {
      const identity = [value.executionId, value.attempt, value.nativeThreadId, value.nativeTurnId],
        key = [...identity, value.itemId];
      const execution = this.db
        .prepare("SELECT conversation_id,agent_id FROM runtime_executions WHERE id=?")
        .get(value.executionId) as { conversation_id: string; agent_id: string } | undefined;
      if (!execution || execution.conversation_id !== value.conversationId || execution.agent_id !== value.agentId)
        throw Error("Trace execution identity mismatch");
      if (
        this.db
          .prepare(
            "SELECT 1 FROM runtime_trace_events WHERE execution_id=? AND attempt=? AND thread_id=? AND turn_id=? AND event_id=?",
          )
          .get(...identity, eventId)
      )
        return;
      const row = this.db
          .prepare(
            "SELECT payload,bytes FROM runtime_trace_items WHERE execution_id=? AND attempt=? AND thread_id=? AND turn_id=? AND item_id=?",
          )
          .get(...key) as Row | undefined,
        previous = row ? (JSON.parse(row.payload) as RuntimeTraceItem) : undefined;
      if (
        previous &&
        (previous.revision >= value.revision ||
          previous.kind !== value.kind ||
          previous.toolKind !== value.toolKind ||
          (previous.state === "unknown" && value.state === "running") ||
          (["completed", "failed"].includes(previous.state) && previous.state !== value.state))
      )
        return;
      this.db
        .prepare("INSERT OR IGNORE INTO runtime_trace_limits VALUES(?,?,0,0,0,0)")
        .run(value.executionId, value.attempt);
      const budget = this.db
        .prepare("SELECT items,events,bytes,limited FROM runtime_trace_limits WHERE execution_id=? AND attempt=?")
        .get(value.executionId, value.attempt) as Budget;
      if (
        (!row && budget.items >= maxItems) ||
        (budget.events >= maxEvents &&
          (!previous || previous.state === value.state || ["completed", "failed"].includes(previous.state)))
      ) {
        if (budget.limited) return;
        this.db
          .prepare("UPDATE runtime_trace_limits SET limited=1 WHERE execution_id=? AND attempt=?")
          .run(value.executionId, value.attempt);
        return this.event({
          type: "trace.limited",
          conversationId: value.conversationId,
          executionId: value.executionId,
          attempt: value.attempt,
        });
      }
      const truncated = new Set<TraceTextField>(value.truncatedFields),
        body: Partial<Record<TraceTextField, string>> = {};
      let remaining = maxBytes - budget.bytes + (row?.bytes ?? 0),
        bytes = 0;
      for (const field of fields) {
        const text = value[field] ?? previous?.[field];
        if (text === undefined) continue;
        if (value[field] === undefined && previous?.truncatedFields.includes(field)) truncated.add(field);
        const prefix = tracePrefix(text, Math.max(0, remaining));
        if (prefix !== text) truncated.add(field);
        body[field] = prefix;
        const size = Buffer.byteLength(prefix);
        remaining -= size;
        bytes += size;
      }
      const timing = value.timing
        ? previous?.timing?.source === value.timing.source
          ? { ...previous.timing, ...value.timing }
          : value.timing
        : previous?.timing;
      const item: RuntimeTraceItem = {
        conversationId: value.conversationId,
        agentId: value.agentId,
        executionId: value.executionId,
        attempt: value.attempt,
        nativeThreadId: value.nativeThreadId,
        nativeTurnId: value.nativeTurnId,
        itemId: value.itemId,
        revision: value.revision,
        kind: value.kind,
        state: value.state,
        ...(value.toolKind ? { toolKind: value.toolKind } : {}),
        ...body,
        ...((value.exitCode ?? previous?.exitCode) === undefined
          ? {}
          : { exitCode: value.exitCode ?? previous?.exitCode }),
        ...(timing
          ? {
              timing: {
                source: timing.source,
                ...(timing.durationMs === undefined ? {} : { durationMs: timing.durationMs }),
                ...(timing.startedAt === undefined ? {} : { startedAt: timing.startedAt }),
                ...(timing.finishedAt === undefined ? {} : { finishedAt: timing.finishedAt }),
                ...(timing.observedWindow === undefined
                  ? {}
                  : {
                      observedWindow: {
                        startedAt: timing.observedWindow.startedAt,
                        ...(timing.observedWindow.finishedAt === undefined
                          ? {}
                          : { finishedAt: timing.observedWindow.finishedAt }),
                      },
                    }),
              },
            }
          : {}),
        firstObservedAt: previous?.firstObservedAt ?? value.observedAt,
        observedAt: value.observedAt,
        truncatedFields: [...truncated],
      };
      this.db.prepare("INSERT INTO runtime_trace_events VALUES(?,?,?,?,?)").run(...identity, eventId);
      const envelope = this.event({
        type: "trace.updated",
        conversationId: value.conversationId,
        executionId: value.executionId,
        attempt: value.attempt,
        itemId: value.itemId,
        revision: value.revision,
      });
      this.db
        .prepare(
          "INSERT INTO runtime_trace_items VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(execution_id,attempt,thread_id,turn_id,item_id) DO UPDATE SET sequence=excluded.sequence,payload=excluded.payload,bytes=excluded.bytes",
        )
        .run(...key, envelope.sequence, JSON.stringify(item), bytes);
      this.db
        .prepare(
          "UPDATE runtime_trace_limits SET items=items+?,events=events+1,bytes=bytes+?,limited=MAX(limited,?) WHERE execution_id=? AND attempt=?",
        )
        .run(row ? 0 : 1, bytes - (row?.bytes ?? 0), truncated.size ? 1 : 0, value.executionId, value.attempt);
      return envelope;
    });
  }
  /** The existing journal has order, not wall-clock timestamps. Select only the projected identity/status columns. */
  private activity(conversationId: string, executionId: string | undefined, after: number, through: number) {
    const rows = this.db
      .prepare(
        `
      WITH events AS (
        SELECT sequence,
          json_extract(payload,'$.type') AS type,
          coalesce(json_extract(payload,'$.executionId'),json_extract(payload,'$.execution.id'),json_extract(payload,'$.steering.executionId'),json_extract(payload,'$.request.executionId')) AS executionId,
          coalesce(json_extract(payload,'$.attempt'),json_extract(payload,'$.execution.attempts'),json_extract(payload,'$.steering.attempt'),json_extract(payload,'$.request.attempt')) AS attempt,
          json_extract(payload,'$.messageActivity.kind') AS messageKind,
          json_extract(payload,'$.execution.status') AS executionStatus,
          json_extract(payload,'$.itemId') AS itemId,
          json_extract(payload,'$.revision') AS revision,
          json_extract(payload,'$.steering.id') AS steeringId,
          json_extract(payload,'$.steering.state') AS steeringState,
          coalesce(json_extract(payload,'$.requestId'),json_extract(payload,'$.request.requestId')) AS requestId,
          json_extract(payload,'$.request.kind') AS requestKind,
          json_extract(payload,'$.request.method') AS method,
          json_extract(payload,'$.request.state') AS requestState,
          json_extract(payload,'$.request.responseIntent.decision') AS decision,
          json_extract(payload,'$.request.responseAccepted') AS responseAccepted,
          CASE WHEN json_extract(payload,'$.type')='request.pending'
            THEN COALESCE(
              CASE WHEN json_type(payload,'$.request.params.questions[0].question')='text' THEN json_extract(payload,'$.request.params.questions[0].question') END,
              CASE WHEN json_type(payload,'$.request.params.reason')='text' THEN json_extract(payload,'$.request.params.reason') END,
              CASE WHEN json_type(payload,'$.request.params.command')='text' THEN json_extract(payload,'$.request.params.command') END,
              CASE WHEN json_type(payload,'$.request.params.toolName')='text' THEN json_extract(payload,'$.request.params.toolName') END) END AS summary
        FROM runtime_events
        WHERE sequence>? AND sequence<=? AND json_extract(payload,'$.conversationId')=?
          AND json_extract(payload,'$.type') IN ('execution.stored','trace.updated','steering.updated','request.pending','request.updated','request.resolved')
      )
      SELECT sequence,type,executionId,attempt,messageKind,executionStatus,itemId,revision,steeringId,steeringState,requestId,requestKind,method,requestState,decision,responseAccepted,
        CASE WHEN typeof(summary)='text' AND length(CAST(summary AS BLOB))<=4096 THEN summary END AS summary
        FROM events WHERE executionId IS NOT NULL ${executionId ? "AND executionId=?" : ""}
        AND ((type='execution.stored' AND (messageKind IN ('input','reply') OR (executionStatus='queued' AND attempt=0) OR (executionStatus='cancelled' AND attempt>0)))
          OR (type='trace.updated' AND revision=1) OR type IN ('steering.updated','request.pending','request.updated','request.resolved'))
      ORDER BY sequence LIMIT 513
    `,
      )
      .all(after, through, conversationId, ...(executionId ? [executionId] : [])) as Array<Record<string, unknown>>;
    const activity: TraceActivity[] = [];
    for (const row of rows) {
      const common = {
        sequence: row.sequence,
        executionId: row.executionId,
        ...(Number(row.attempt) > 0 ? { attempt: row.attempt } : {}),
      };
      let value: unknown;
      if (row.type === "execution.stored")
        value = {
          ...common,
          kind: row.messageKind === "reply" ? "reply" : row.executionStatus === "cancelled" ? "cancelled" : "input",
        };
      else if (row.type === "trace.updated") value = { ...common, kind: "tool", itemId: row.itemId };
      else if (row.type === "steering.updated")
        value = { ...common, kind: "steering", steeringId: row.steeringId, state: row.steeringState };
      else
        value = {
          ...common,
          kind: "request",
          requestId: row.requestId,
          state: row.type === "request.resolved" ? "resolved" : row.requestState,
          ...(row.type !== "request.resolved"
            ? {
                requestKind:
                  row.requestKind === "input" ||
                  ["item/tool/requestUserInput", "user.questions"].includes(String(row.method))
                    ? "input"
                    : "approval",
              }
            : {}),
          ...(["accept", "decline", "cancel"].includes(String(row.decision)) ? { decision: row.decision } : {}),
          ...(row.responseAccepted === 1 ? { responseAccepted: true } : {}),
          ...(typeof row.summary === "string" ? { summary: row.summary } : {}),
        };
      if (isTraceActivity(value)) activity.push(value);
    }
    return { activity, cutoff: rows.length > 512 ? Number(rows[511]!.sequence) : through };
  }
  page(
    conversationId: string,
    query: { executionId?: string; after?: number; limit?: number; through?: number; activity?: 1 } = {},
  ): TracePage {
    if (
      !traceIdentityText(conversationId) ||
      !query ||
      typeof query !== "object" ||
      Array.isArray(query) ||
      Object.keys(query).some((key) => !["executionId", "after", "limit", "through", "activity"].includes(key)) ||
      (query.executionId !== undefined && !traceIdentityText(query.executionId)) ||
      (query.activity !== undefined && query.activity !== 1)
    )
      throw Error("Invalid trace query identity");
    const after = query.after ?? 0,
      limit = query.limit ?? 50,
      snapshotSequence = query.through ?? this.sequence();
    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger(snapshotSequence) ||
      snapshotSequence < after ||
      snapshotSequence > this.sequence()
    )
      throw Error("Invalid trace cursor");
    const scope = query.executionId ? " AND t.execution_id=?" : "",
      parameters: unknown[] = [conversationId, ...(query.executionId ? [query.executionId] : [])];
    const rows = this.db
      .prepare(
        `SELECT t.sequence,t.payload FROM runtime_trace_items t JOIN runtime_executions e ON e.id=t.execution_id WHERE e.conversation_id=?${scope} AND t.sequence>? AND t.sequence<=? ORDER BY t.sequence LIMIT ?`,
      )
      .all(...parameters, after, snapshotSequence, limit + 1) as { sequence: number; payload: string }[];
    const budgets = this.db
      .prepare(
        `SELECT l.limited FROM runtime_trace_limits l JOIN runtime_executions e ON e.id=l.execution_id WHERE e.conversation_id=?${query.executionId ? " AND l.execution_id=?" : ""}`,
      )
      .all(...parameters) as { limited: number }[];
    const selected: typeof rows = [];
    let bytes = 0;
    for (const row of rows.slice(0, limit)) {
      const size = Buffer.byteLength(row.payload, "utf8") + 100;
      if (bytes + size > 2 * 1024 * 1024) break;
      selected.push(row);
      bytes += size;
    }
    const itemMore = rows.length > selected.length;
    const upper = itemMore ? selected.at(-1)!.sequence : snapshotSequence;
    const { activity, cutoff } =
      query.activity === 1
        ? this.activity(conversationId, query.executionId, after, upper)
        : { activity: undefined, cutoff: upper };
    const hasMore = itemMore || cutoff < upper;
    return {
      conversationId,
      ...(query.executionId ? { executionId: query.executionId } : {}),
      items: selected
        .filter((row) => row.sequence <= cutoff)
        .map((row) => ({ sequence: row.sequence, item: JSON.parse(row.payload) })),
      ...(activity ? { activity: activity.filter((event) => event.sequence <= cutoff) } : {}),
      after,
      sequence: cutoff,
      snapshotSequence,
      hasMore,
      limited: budgets.some((item) => !!item.limited),
      availability: budgets.length ? "recorded" : "unavailable",
    };
  }
}
