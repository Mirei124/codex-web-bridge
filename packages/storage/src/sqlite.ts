import { chmodSync } from "node:fs";
import BetterSqlite3 from "better-sqlite3";

interface Statement {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface DatabaseConnection {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

interface DatabaseConstructor {
  new (path: string, options?: { readonly?: boolean; fileMustExist?: boolean }): DatabaseConnection;
}

const Database = BetterSqlite3 as unknown as DatabaseConstructor;

/** Shared native connection; runtime ledgers own their schemas and transactions. */
export class SqliteDatabase {
  readonly db: DatabaseConnection;
  constructor(path: string, options: { readonly?: boolean; fileMustExist?: boolean } = {}) {
    this.db = new Database(path, options);
    if (!options.readonly) {
      if (path !== ":memory:") chmodSync(path, 0o600);
      this.db.exec("PRAGMA journal_mode = WAL");
    }
    this.db.exec("PRAGMA foreign_keys = ON");
  }
  close(): void {
    this.db.close();
  }
}
