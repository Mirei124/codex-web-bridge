import { createHash } from "node:crypto";
import {
  getSessionInfo,
  getSessionMessages,
  listSessions,
  type SDKSessionInfo,
  type SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { access, lstat, open, readdir, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import {
  nativeHistoryId,
  nativeHistoryLabel,
  nativeHistoryText,
  type NativeHistoryItem,
  type NativeHistoryReader,
  type NativeHistorySummary,
} from "@cwb/runtime-core";

export const claudeNativeHistoryHome = () => process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
type Row = Record<string, unknown>;
const row = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);
const restricted = () => Object.assign(Error("Claude history layout is not a regular local store"), { code: "EACCES" });
const permittedTool = (value: unknown) => nativeHistoryLabel(value, 100);

function summary(value: SDKSessionInfo): NativeHistorySummary | undefined {
  if (
    !nativeHistoryId(value.sessionId) ||
    typeof value.cwd !== "string" ||
    !isAbsolute(value.cwd) ||
    value.cwd.length > 4096 ||
    /[\0\r\n]/.test(value.cwd)
  )
    return;
  const firstPrompt = nativeHistoryLabel(value.firstPrompt);
  return {
    nativeId: value.sessionId,
    cwd: value.cwd,
    firstPrompt,
    title: nativeHistoryLabel(value.customTitle) || firstPrompt || "未命名会话",
    archived: false,
    ...(Number.isSafeInteger(value.lastModified) ? { updatedAt: value.lastModified } : {}),
  };
}

function hasMarker(message: unknown, text: string, model?: string) {
  return (
    row(message) &&
    (!model || message.model === model) &&
    Array.isArray(message.content) &&
    message.content.length === 1 &&
    row(message.content[0]) &&
    message.content[0].type === "text" &&
    message.content[0].text === text
  );
}

async function transcriptErrors(path: string, read: () => Promise<SessionMessage[]>) {
  // The SDK's public history projection drops the transcript-level API error flag.
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const initial = await file.stat({ bigint: true });
    if (!initial.isFile()) throw restricted();
    const messages = await read();
    const errors = new Set<string>();
    const lines = createInterface({ input: file.createReadStream({ autoClose: false }), crlfDelay: Infinity });
    for await (const line of lines) {
      if (
        !line.includes('"isApiErrorMessage"') &&
        !line.includes('"error"') &&
        !line.includes('"interruptedByCancel"') &&
        !line.includes('"<synthetic>"')
      )
        continue;
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (
        row(entry) &&
        typeof entry.uuid === "string" &&
        ((entry.type === "assistant" &&
          (entry.isApiErrorMessage === true ||
            typeof entry.error === "string" ||
            hasMarker(entry.message, "No response requested.", "<synthetic>"))) ||
          (entry.type === "user" &&
            entry.interruptedByCancel === true &&
            hasMarker(entry.message, "[Request interrupted by user]")))
      )
        errors.add(entry.uuid);
    }
    const latest = await lstat(path, { bigint: true });
    if (
      initial.dev !== latest.dev ||
      initial.ino !== latest.ino ||
      initial.mtimeNs !== latest.mtimeNs ||
      initial.ctimeNs !== latest.ctimeNs ||
      initial.size !== latest.size
    )
      throw Error("Claude transcript changed during safe projection");
    return messages.filter(({ uuid }) => !errors.has(uuid));
  } finally {
    await file.close();
  }
}

function projectTurns(records: SessionMessage[], nativeId: string) {
  const turns: Array<{ items: NativeHistoryItem[] }> = [];
  const evidence: { id: string; hash: ReturnType<typeof createHash> }[] = [];
  for (const { session_id, message, type, uuid, parent_tool_use_id, parent_agent_id } of records) {
    if (session_id !== nativeId) throw Error("Claude transcript session identity mismatch");
    if (parent_tool_use_id || parent_agent_id || !row(message)) continue;
    const parts = Array.isArray(message.content) ? message.content.filter(row) : [];
    if (type === "user") {
      if (parts.some((part) => part.type === "tool_result")) continue;
      const input = nativeHistoryText(
        "user",
        typeof message.content === "string"
          ? message.content
          : parts
              .filter((part) => part.type === "text")
              .map(({ text }) => text)
              .join("\n"),
        parts.some((part) => part.type === "image"),
      );
      if (input) {
        turns.push({ items: [input] });
        evidence.push({ id: uuid, hash: createHash("sha256").update(JSON.stringify(message.content)) });
      }
    } else if (type === "assistant" && turns.length) {
      const items = turns.at(-1)!.items;
      evidence.at(-1)!.hash.update(JSON.stringify(message.content));
      const reply = nativeHistoryText("assistant", message.content);
      if (reply) items.push(reply);
      for (const part of parts) {
        if (part.type === "text") {
          const content = nativeHistoryText("assistant", part.text);
          if (content) items.push(content);
        } else if (part.type === "tool_use" || part.type === "server_tool_use") {
          const tool = permittedTool(part.name);
          if (tool) items.push({ kind: "tool", tool });
        }
      }
    }
  }
  return { turns, controlTurns: evidence.map(({ id, hash }) => ({ id, digest: hash.digest("hex") })) };
}

export class ClaudeNativeHistory implements NativeHistoryReader {
  private readonly home: string;
  constructor(home: string) {
    this.home = home;
  }

  private async assertLocalStore(nativeId?: string) {
    if ((await realpath(claudeNativeHistoryHome())) !== this.home) throw Error("Claude history environment changed");
    const projects = join(this.home, "projects");
    const visible = await lstat(projects).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return;
      throw error;
    });
    if (!visible) return false;
    if (!visible.isDirectory()) throw restricted();
    let targetPath: string | undefined;
    // The SDK follows transcript file paths. Check its native directory layout before asking it to read.
    for (const folder of await readdir(projects, { withFileTypes: true })) {
      if (folder.isSymbolicLink()) throw restricted();
      if (!folder.isDirectory()) continue;
      for (const item of await readdir(join(projects, folder.name), { withFileTypes: true })) {
        if (!item.name.endsWith(".jsonl") || !nativeHistoryId(item.name.slice(0, -6))) continue;
        if (!item.isFile()) throw restricted();
        if (nativeId && item.name === `${nativeId}.jsonl`) {
          if (targetPath) throw Error("Claude transcript identity is duplicated in the native store");
          targetPath = join(projects, folder.name, item.name);
          await access(targetPath, constants.R_OK);
        }
      }
    }
    return nativeId ? targetPath : true;
  }

  async list({ cwd, archived, limit, cursor }: Parameters<NativeHistoryReader["list"]>[0]) {
    if (archived || !(await this.assertLocalStore())) return { entries: [] };
    const offset = cursor === undefined ? 0 : Number(cursor);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error("Invalid Claude history pagination cursor");
    const result = await listSessions({
      includeWorktrees: false,
      includeProgrammatic: true,
      limit: limit + 1,
      offset,
    });
    return {
      entries: result.slice(0, limit).flatMap((value) => {
        const entry = summary(value);
        return entry && (!cwd || entry.cwd === cwd) ? [entry] : [];
      }),
      ...(result.length > limit ? { nextCursor: String(offset + limit) } : {}),
    };
  }

  async read(nativeId: string, cwd: string, strict = false) {
    if (!nativeHistoryId(nativeId)) return;
    const watchPath = await this.assertLocalStore(nativeId);
    if (typeof watchPath !== "string") return;
    const info = await getSessionInfo(nativeId);
    const session = info && summary(info);
    if (!session) {
      if (strict) throw Error("Existing Claude transcript metadata could not be verified");
      return;
    }
    if (cwd !== session.cwd || nativeId !== session.nativeId) return;
    const messages = await transcriptErrors(watchPath, () => getSessionMessages(nativeId));
    if (!messages.length) {
      if (strict && (await lstat(watchPath)).size > 0)
        throw Error("Existing Claude transcript content could not be verified");
      return;
    }
    return { session, ...projectTurns(messages, nativeId), watchPath };
  }
}
