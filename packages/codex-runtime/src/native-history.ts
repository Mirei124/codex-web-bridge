import { createHash } from "node:crypto";
import { CodexClient, CodexRpcError } from "@cwb/codex-client";
import { constants } from "node:fs";
import { access, lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  nativeHistoryId,
  nativeHistoryLabel,
  nativeHistoryText,
  type NativeHistoryItem,
  type NativeHistoryReader,
  type NativeHistorySummary,
  type NativeHistoryTurn,
} from "@cwb/runtime-core";
import { StdioCodexTransport } from "./stdio-transport.js";

import { codexTopLevelSources } from "./native-sources.js";
type Row = Record<string, unknown>;
const row = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === "string";
const tools: Record<string, string> = {
  commandExecution: "命令",
  fileChange: "文件修改",
  mcpToolCall: "MCP",
  dynamicToolCall: "原生工具",
  webSearch: "网页搜索",
  imageView: "查看图片",
};

function projectTurns(value: unknown): NativeHistoryTurn[] {
  if (!Array.isArray(value)) throw Error("Codex did not return native turns");
  const turns: Array<{ items: NativeHistoryItem[] }> = [];
  for (const turn of value) {
    if (!row(turn) || !Array.isArray(turn.items)) continue;
    for (const item of turn.items) {
      if (!row(item)) continue;
      if (item.type === "userMessage" && Array.isArray(item.content)) {
        const content = item.content.filter(row);
        const input = nativeHistoryText(
          "user",
          content
            .filter((part) => part.type === "text")
            .map(({ text }) => text)
            .join("\n"),
          content.some(({ type }) => type === "image" || type === "localImage"),
        );
        if (input) turns.push({ items: [input] });
      } else if (turns.length) {
        const items = turns.at(-1)!.items;
        if (item.type === "agentMessage") {
          const reply = nativeHistoryText("assistant", item.text);
          if (reply) items.push(reply);
        } else if (string(item.type) && Object.hasOwn(tools, item.type)) {
          const status = ["inProgress", "completed", "failed", "declined", "cancelled"].find(
            (value) => value === item.status,
          );
          items.push({ kind: "tool", tool: tools[item.type]!, ...(status ? { status } : {}) });
        }
      }
    }
  }
  return turns;
}

export class CodexNativeHistory implements NativeHistoryReader {
  constructor(
    private readonly options: { executable: string; home: string; cwd: string; environment: NodeJS.ProcessEnv },
  ) {}

  private async rpc<T>(read: (client: CodexClient) => Promise<T>) {
    const transport = new StdioCodexTransport(
      this.options.executable,
      this.options.cwd,
      [
        "-c",
        "check_for_update_on_startup=false",
        "-c",
        "features.daemon_auto_start=false",
        "app-server",
        "--listen",
        "stdio://",
      ],
      this.options.environment,
    );
    const client = new CodexClient({
      url: "stdio://",
      transportFactory: () => transport,
      requestTimeoutMs: 10000,
      clientInfo: { name: "native_history_reader", version: "1" },
    });
    try {
      await client.connect();
      return await read(client);
    } finally {
      await transport.stop();
    }
  }

  private async assertHistoryDirectory(name: "sessions" | "archived_sessions") {
    const path = join(this.options.home, name);
    const folder = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return;
      throw error;
    });
    if (!folder) return;
    if (!folder.isDirectory()) throw Object.assign(Error("Codex history directory is not local"), { code: "EACCES" });
    await access(path, constants.R_OK | constants.X_OK);
  }

  private async summary(value: unknown, requireReadable = false): Promise<NativeHistorySummary | undefined> {
    if (
      !row(value) ||
      !nativeHistoryId(value.id) ||
      !string(value.source) ||
      !codexTopLevelSources.includes(value.source) ||
      value.parentThreadId ||
      value.agentRole ||
      value.agentNickname ||
      value.ephemeral === true ||
      !string(value.cwd) ||
      !isAbsolute(value.cwd) ||
      value.cwd.length > 4096 ||
      /[\0\r\n]/.test(value.cwd) ||
      !string(value.path) ||
      !isAbsolute(value.path) ||
      !value.path.endsWith(".jsonl")
    )
      return;
    const underHome = relative(this.options.home, value.path);
    const bucket = underHome.split(sep)[0];
    if (
      (bucket !== "sessions" && bucket !== "archived_sessions") ||
      resolve(this.options.home, underHome) !== value.path
    )
      return;
    const canonical = await realpath(value.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
      throw error;
    });
    if (canonical !== value.path || !(await lstat(canonical)).isFile()) return;
    if (requireReadable) await access(canonical, constants.R_OK);
    const firstPrompt = nativeHistoryLabel(value.preview);
    const provider = nativeHistoryLabel(value.modelProvider, 128);
    return {
      nativeId: value.id,
      cwd: value.cwd,
      firstPrompt,
      title: nativeHistoryLabel(value.name) || firstPrompt || "未命名会话",
      archived: bucket === "archived_sessions",
      ...(provider ? { provider } : {}),
      ...(typeof value.updatedAt === "number" && Number.isSafeInteger(value.updatedAt)
        ? { updatedAt: value.updatedAt * 1000 }
        : {}),
    };
  }

  async list({ cwd, archived, limit, cursor }: Parameters<NativeHistoryReader["list"]>[0]) {
    await this.assertHistoryDirectory(archived ? "archived_sessions" : "sessions");
    return this.rpc(async (client) => {
      const page = await client.request<{ data: unknown[]; nextCursor?: unknown }>("thread/list", {
        sourceKinds: codexTopLevelSources,
        modelProviders: [],
        archived,
        limit,
        ...(cwd ? { cwd } : {}),
        ...(cursor ? { cursor } : {}),
      });
      if (!Array.isArray(page.data) || page.data.length > limit) throw Error("Invalid Codex native list");
      const entries = (await Promise.all(page.data.map((item) => this.summary(item)))).filter(
        (entry): entry is NativeHistorySummary => !!entry && entry.archived === archived && (!cwd || entry.cwd === cwd),
      );
      return { entries, ...(string(page.nextCursor) && page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
    });
  }

  async read(nativeId: string, cwd: string) {
    if (!nativeHistoryId(nativeId)) return;
    await Promise.all([this.assertHistoryDirectory("sessions"), this.assertHistoryDirectory("archived_sessions")]);
    return this.rpc(async (client) => {
      const metadata = await client
        .request<{ thread: unknown }>("thread/read", {
          threadId: nativeId,
          includeTurns: false,
        })
        .catch((error) => {
          if (error instanceof CodexRpcError && /permission denied|access denied/i.test(error.message))
            throw Object.assign(Error("Cannot read Codex history"), { code: "EACCES" });
          if (error instanceof CodexRpcError && /not found|no rollout|thread not loaded/i.test(error.message)) return;
          throw error;
        });
      if (!metadata) return;
      const session = await this.summary(metadata.thread, true);
      if (!session || session.nativeId !== nativeId || session.cwd !== cwd) return;
      const history = await client.request<{ thread: unknown }>("thread/read", {
        threadId: nativeId,
        includeTurns: true,
      });
      const checked = await this.summary(history.thread, true);
      if (!checked || checked.nativeId !== nativeId || checked.cwd !== cwd || !row(history.thread)) return;
      const watchPath = string(history.thread.path) ? history.thread.path : undefined;
      const turns = projectTurns(history.thread.turns);
      const controlTurns = (history.thread.turns as unknown[]).flatMap((turn) =>
        row(turn) &&
        string(turn.id) &&
        Array.isArray(turn.items) &&
        turn.items.some((item) => row(item) && item.type === "userMessage")
          ? [{ id: turn.id, digest: createHash("sha256").update(JSON.stringify(turn.items)).digest("hex") }]
          : [],
      );
      return { session: checked, turns, watchPath, controlTurns };
    });
  }
}
