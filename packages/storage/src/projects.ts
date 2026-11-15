import type { Project, ProjectMutation, RuntimeEventEnvelope, RuntimeServiceEvent } from "@cwb/runtime-core";
import type { SqliteDatabase } from "./sqlite.js";

/** Projects and historical mutation receipts share the runtime event transaction. */
export class ProjectLedger {
  constructor(
    private readonly db: SqliteDatabase["db"],
    private readonly transaction: <T>(operation: () => T) => T,
    private readonly event: (value: RuntimeServiceEvent) => RuntimeEventEnvelope,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_projects(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runtime_project_mutations(request_id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES runtime_projects(id),payload TEXT NOT NULL);
    `);
  }
  list(): Project[] {
    return (this.db.prepare("SELECT payload FROM runtime_projects ORDER BY rowid").all() as { payload: string }[]).map(
      (row) => JSON.parse(row.payload),
    );
  }
  get(id: string): Project | undefined {
    const row = this.db.prepare("SELECT payload FROM runtime_projects WHERE id=?").get(id) as
      { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
  receipt(requestId: string): ProjectMutation | undefined {
    const row = this.db.prepare("SELECT payload FROM runtime_project_mutations WHERE request_id=?").get(requestId) as
      { payload: string } | undefined;
    return row ? JSON.parse(row.payload) : undefined;
  }
  apply(receipt: ProjectMutation): RuntimeEventEnvelope {
    return this.transaction(() => {
      const project = receipt.project;
      if (receipt.kind === "create") {
        this.db
          .prepare("INSERT INTO runtime_projects(id,revision,payload) VALUES(?,?,?)")
          .run(project.id, project.revision, JSON.stringify(project));
      } else if (
        this.db
          .prepare("UPDATE runtime_projects SET revision=?,payload=? WHERE id=? AND revision=?")
          .run(project.revision, JSON.stringify(project), project.id, project.revision - 1).changes !== 1
      ) {
        throw new Error("Project revision changed during commit");
      }
      this.db
        .prepare("INSERT INTO runtime_project_mutations(request_id,project_id,payload) VALUES(?,?,?)")
        .run(receipt.requestId, project.id, JSON.stringify(receipt));
      return this.event({ type: "project.updated", project });
    });
  }
}
