import type { DatabaseConnection } from "./sqlite.js";
import type {
  KnowledgeVersion,
  KnowledgeVersionInfo,
  KnowledgePins,
  KnowledgeActor,
  KnowledgeProposal,
} from "@cwb/runtime-core";

export interface KnowledgeHead {
  key: string;
  last: KnowledgeVersion;
  deleted?: { at: number; by: KnowledgeVersionInfo["actor"]; agentId?: string };
}

export interface KnowledgeHistoryIntent {
  key: string;
  writer?: KnowledgeActor;
  originalVersion: string;
  originalHash: string;
  committed?: boolean;
  proofId?: string;
  backupId?: string;
  sourceIdentity?: string;
  result?: { id: string; hash: string; pins: KnowledgePins };
}

export class KnowledgeHistoryLedger {
  constructor(private readonly db: DatabaseConnection) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_knowledge_heads (
        key TEXT PRIMARY KEY, active_path TEXT UNIQUE, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runtime_knowledge_versions (
        version TEXT PRIMARY KEY, document_key TEXT NOT NULL REFERENCES runtime_knowledge_heads(key) ON DELETE CASCADE,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS runtime_knowledge_versions_key ON runtime_knowledge_versions(document_key);
      CREATE TABLE IF NOT EXISTS runtime_knowledge_proposals (execution_id TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(execution_id,request_id));
      CREATE INDEX IF NOT EXISTS runtime_knowledge_proposals_request ON runtime_knowledge_proposals(request_id);
      CREATE TABLE IF NOT EXISTS runtime_knowledge_history_intents (document_key TEXT PRIMARY KEY, payload TEXT NOT NULL);
    `);
  }

  proposal(executionId: string, requestId: string): KnowledgeProposal | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_knowledge_proposals WHERE execution_id=? AND request_id=?")
      .get(executionId, requestId) as { payload: string } | undefined;
    return row && JSON.parse(row.payload);
  }

  conversationProposal(conversationId: string, requestId: string): KnowledgeProposal | undefined {
    const row = this.db
      .prepare(
        `
      SELECT payload FROM runtime_knowledge_proposals WHERE request_id=? AND json_extract(payload,'$.conversationId')=?
    `,
      )
      .get(requestId, conversationId) as { payload: string } | undefined;
    return row && JSON.parse(row.payload);
  }

  saveProposal(proposal: KnowledgeProposal) {
    this.db
      .prepare(
        `
      INSERT INTO runtime_knowledge_proposals VALUES(?,?,?)
      ON CONFLICT(execution_id,request_id) DO UPDATE SET payload=excluded.payload
    `,
      )
      .run(proposal.executionId, proposal.requestId, JSON.stringify(proposal));
  }

  intents(): KnowledgeHistoryIntent[] {
    const rows = this.db.prepare("SELECT payload FROM runtime_knowledge_history_intents").all() as {
      payload: string;
    }[];
    return rows.map((row) => JSON.parse(row.payload));
  }

  start(intent: KnowledgeHistoryIntent) {
    this.db
      .prepare("INSERT INTO runtime_knowledge_history_intents VALUES(?,?)")
      .run(intent.key, JSON.stringify(intent));
  }

  committed(intent: KnowledgeHistoryIntent) {
    this.db
      .prepare("UPDATE runtime_knowledge_history_intents SET payload=? WHERE document_key=?")
      .run(JSON.stringify({ ...intent, committed: true }), intent.key);
  }

  finish(key: string) {
    this.db.prepare("DELETE FROM runtime_knowledge_history_intents WHERE document_key=?").run(key);
  }

  byPath(id: string): KnowledgeHead | undefined {
    const row = this.db.prepare("SELECT payload FROM runtime_knowledge_heads WHERE active_path=?").get(id) as
      { payload: string } | undefined;
    return row && JSON.parse(String(row.payload));
  }

  byKey(key: string): KnowledgeHead | undefined {
    const row = this.db.prepare("SELECT payload FROM runtime_knowledge_heads WHERE key=?").get(key) as
      { payload: string } | undefined;
    return row && JSON.parse(String(row.payload));
  }

  paths(): string[] {
    const rows = this.db
      .prepare("SELECT active_path FROM runtime_knowledge_heads WHERE active_path IS NOT NULL")
      .all() as { active_path: string }[];
    return rows.map((row) => row.active_path);
  }

  trash(): (Omit<KnowledgeHead, "last"> & { last: KnowledgeVersionInfo; legacyHeadingPrefix?: string })[] {
    const rows = this.db
      .prepare(
        `SELECT json_remove(payload, '$.last.text') AS payload,
          CASE WHEN json_extract(payload, '$.last.title') IS NULL
            THEN substr(json_extract(payload, '$.last.text'), 1, 4096) END AS legacyHeadingPrefix
         FROM runtime_knowledge_heads WHERE active_path IS NULL ORDER BY rowid DESC`,
      )
      .all() as { payload: string; legacyHeadingPrefix: string | null }[];
    return rows.map(({ payload, legacyHeadingPrefix }) => ({
      ...JSON.parse(payload),
      ...(legacyHeadingPrefix === null ? {} : { legacyHeadingPrefix }),
    }));
  }

  save(head: KnowledgeHead, snapshot: boolean) {
    this.db
      .prepare(
        `
      INSERT INTO runtime_knowledge_heads(key, active_path, payload) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET active_path=excluded.active_path,payload=excluded.payload
    `,
      )
      .run(head.key, head.deleted ? null : head.last.id, JSON.stringify(head));
    if (snapshot)
      this.db
        .prepare("INSERT INTO runtime_knowledge_versions VALUES(?,?,?)")
        .run(head.last.version, head.key, JSON.stringify(head.last));
  }

  versions(key: string): KnowledgeVersionInfo[] {
    const rows = this.db
      .prepare(
        "SELECT json_remove(payload, '$.text') AS payload FROM runtime_knowledge_versions WHERE document_key=? ORDER BY rowid DESC",
      )
      .all(key) as { payload: string }[];
    return rows.map((row) => JSON.parse(row.payload));
  }

  version(key: string, version: string): KnowledgeVersion | undefined {
    const row = this.db
      .prepare("SELECT payload FROM runtime_knowledge_versions WHERE document_key=? AND version=?")
      .get(key, version) as { payload: string } | undefined;
    return row && JSON.parse(String(row.payload));
  }

  clear(key: string, versions: string[]) {
    const remove = this.db.prepare("DELETE FROM runtime_knowledge_versions WHERE document_key=? AND version=?");
    for (const version of versions) remove.run(key, version);
  }

  purge(key: string) {
    this.db.prepare("DELETE FROM runtime_knowledge_versions WHERE document_key=?").run(key);
    this.db.prepare("DELETE FROM runtime_knowledge_heads WHERE key=? AND active_path IS NULL").run(key);
  }
}
