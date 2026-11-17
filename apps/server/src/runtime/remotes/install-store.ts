import { lstatSync } from "node:fs";
import { join } from "node:path";
import { SqliteDatabase } from "@cwb/storage";
import { validServerInstallReceipt, type ServerInstallReceipt } from "@cwb/runtime-core";
import { ensurePrivateDirectory } from "../markdown-files.js";
import { RemoteError } from "./types.js";
function parseReceipt(text: string): ServerInstallReceipt {
  try {
    if (Buffer.byteLength(text, "utf8") > 65536) throw Error();
    const value: unknown = JSON.parse(text);
    if (validServerInstallReceipt(value)) return value;
  } catch {
    /* Safe fixed error below. */
  }
  throw new RemoteError("安装记录格式无效，未修改。", 422);
}
/** Separate append-once intent ledger; no credentials or source file bodies. Connections never outlive a call. */
export class ServerInstallStore {
  constructor(private readonly directory: string) {}
  private using<T>(action: (db: SqliteDatabase["db"]) => T, readonly = false): T {
    if (!readonly) ensurePrivateDirectory(this.directory);
    const info = lstatSync(this.directory);
    if (info.mode & 0o077 || (process.getuid && info.uid !== process.getuid()))
      throw new RemoteError("安装记录目录权限无效。", 422);
    const path = join(this.directory, "installs.sqlite");
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        const file = lstatSync(path + suffix);
        if (
          !file.isFile() ||
          file.isSymbolicLink() ||
          file.mode & 0o077 ||
          (process.getuid && file.uid !== process.getuid())
        )
          throw new RemoteError("安装记录文件权限无效。", 422);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    const connection = new SqliteDatabase(path, readonly ? { readonly: true, fileMustExist: true } : {});
    try {
      if (!readonly)
        connection.db.exec(
          "CREATE TABLE IF NOT EXISTS server_install_receipts (request_id TEXT PRIMARY KEY, intent_hash TEXT NOT NULL, document TEXT NOT NULL)",
        );
      return action(connection.db);
    } finally {
      connection.close();
    }
  }
  begin(intentHash: string, receipt: ServerInstallReceipt): void {
    if (!/^[a-f0-9]{64}$/.test(intentHash) || !validServerInstallReceipt(receipt) || receipt.state !== "sending")
      throw new RemoteError("安装意图无效。", 400);
    this.using((db) => {
      if (db.prepare("SELECT request_id FROM server_install_receipts WHERE request_id=?").get(receipt.requestId))
        throw new RemoteError("原安装请求已存在；请只读核对，不会重新上传。", 409);
      db.prepare("INSERT INTO server_install_receipts(request_id,intent_hash,document) VALUES (?,?,?)").run(
        receipt.requestId,
        intentHash,
        JSON.stringify(receipt),
      );
    });
  }
  get(requestId: string, live = false, checking = false): ServerInstallReceipt | null {
    try {
      lstatSync(join(this.directory, "installs.sqlite"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    return this.using((db) => {
      const row = db.prepare("SELECT document FROM server_install_receipts WHERE request_id=?").get(requestId) as
        { document: string } | undefined;
      if (!row) return null;
      const receipt = parseReceipt(row.document);
      // Reading a pending write never proves a rejection or authorizes replay, including after restart.
      return {
        ...receipt,
        ...(receipt.state === "sending" && !live
          ? { state: "unknown" as const, reason: receipt.reason ?? ("interrupted" as const) }
          : {}),
        ...(receipt.inspection?.state === "checking" && !checking
          ? { inspection: { ...receipt.inspection, state: "unknown" as const } }
          : {}),
      };
    }, true);
  }
  list(after?: string): { receipts: ServerInstallReceipt[]; next?: string } {
    try {
      lstatSync(join(this.directory, "installs.sqlite"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { receipts: [] };
      throw error;
    }
    return this.using((db) => {
      const rows = db
        .prepare("SELECT document FROM server_install_receipts WHERE request_id > ? ORDER BY request_id LIMIT 51")
        .all(after ?? "") as { document: string }[];
      const receipts = rows.slice(0, 50).map((row) => parseReceipt(row.document));
      return { receipts, ...(rows.length > 50 ? { next: receipts.at(-1)!.requestId } : {}) };
    }, true);
  }
  finish(
    requestId: string,
    state: "confirmed" | "unknown",
    reason?: ServerInstallReceipt["reason"],
  ): ServerInstallReceipt {
    return this.using((db) => {
      const row = db.prepare("SELECT document FROM server_install_receipts WHERE request_id=?").get(requestId) as
        { document: string } | undefined;
      if (!row) throw new RemoteError("原安装请求不存在，不能写入回执。", 409);
      const original = parseReceipt(row.document);
      if (original.state !== "sending") throw new RemoteError("原安装结果已记录，不能改写。", 409);
      const next: ServerInstallReceipt = {
        ...original,
        state,
        ...(state === "confirmed" ? { phase: "complete" } : { reason: reason ?? "interrupted" }),
        updatedAt: new Date().toISOString(),
      };
      db.prepare("UPDATE server_install_receipts SET document=? WHERE request_id=?").run(
        JSON.stringify(next),
        requestId,
      );
      return next;
    });
  }
  transferring(requestId: string): void {
    this.using((db) => {
      const row = db.prepare("SELECT document FROM server_install_receipts WHERE request_id=?").get(requestId) as
        { document: string } | undefined;
      if (!row) throw new RemoteError("原安装请求不存在。", 409);
      const original = parseReceipt(row.document);
      if (original.state !== "sending" || original.phase !== "preflight")
        throw new RemoteError("原安装阶段不能重放。", 409);
      db.prepare("UPDATE server_install_receipts SET document=? WHERE request_id=?").run(
        JSON.stringify({ ...original, phase: "transferring", updatedAt: new Date().toISOString() }),
        requestId,
      );
    });
  }
  checking(requestId: string): ServerInstallReceipt {
    return this.using((db) => {
      const row = db.prepare("SELECT document FROM server_install_receipts WHERE request_id=?").get(requestId) as
        { document: string } | undefined;
      if (!row) throw new RemoteError("未找到原安装请求。", 404);
      const original = parseReceipt(row.document),
        next: ServerInstallReceipt = {
          ...original,
          inspection: { state: "checking", startedAt: new Date().toISOString() },
        };
      db.prepare("UPDATE server_install_receipts SET document=? WHERE request_id=?").run(
        JSON.stringify(next),
        requestId,
      );
      return next;
    });
  }
  verify(requestId: string, state: "matching" | "unconfirmed"): ServerInstallReceipt {
    return this.using((db) => {
      const row = db.prepare("SELECT document FROM server_install_receipts WHERE request_id=?").get(requestId) as
        { document: string } | undefined;
      if (!row) throw new RemoteError("未找到原安装请求；这不证明它未提交。", 404);
      const original = parseReceipt(row.document);
      const { inspection: _inspection, ...retained } = original;
      const next = {
        ...retained,
        state: original.state === "sending" ? ("unknown" as const) : original.state,
        ...(original.state === "sending" ? { reason: "interrupted" as const } : {}),
        verification: { state, checkedAt: new Date().toISOString() },
      };
      db.prepare("UPDATE server_install_receipts SET document=? WHERE request_id=?").run(
        JSON.stringify(next),
        requestId,
      );
      return next;
    });
  }
}
