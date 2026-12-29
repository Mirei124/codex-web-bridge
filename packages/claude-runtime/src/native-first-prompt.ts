import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { nativeHistoryLabel } from "@cwb/runtime-core";
import { claudeBranchNode } from "./native-branches.js";

export const claudePromptBytes = 8 * 1024 * 1024;
const blockBytes = 64 * 1024;

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);

export const isClaudeHistoryCwd = (value: unknown): value is string =>
  typeof value === "string" && isAbsolute(value) && value.length <= 4096 && !/[\0\r\n]/.test(value);

type FirstUser = { cwd?: string; text?: string };

/** Identifies native top-level user input, including image-only turns, and ignores auxiliary records. */
export function claudeHistoryUser(entry: unknown, nativeId: string, includeText = false): FirstUser | undefined {
  if (!record(entry) || entry.type !== "user") return;
  if (
    entry.isSidechain === true ||
    entry.parent_tool_use_id ||
    entry.parent_agent_id ||
    entry.agentId ||
    entry.parentToolUseID ||
    entry.isMeta ||
    entry.isVisibleInTranscriptOnly ||
    entry.isCompactSummary ||
    entry.subtype === "compact_boundary" ||
    entry.interruptedByCancel
  )
    return;
  if (entry.sessionId !== nativeId || !record(entry.message) || entry.message.role !== "user") return {};
  const content = entry.message.content;
  const parts = Array.isArray(content) ? content.filter(record) : [];
  if (parts.some(({ type }) => type === "tool_result")) return;
  if (claudeBranchNode(entry, nativeId)?.node.role !== "user") return {};
  const textParts =
    typeof content === "string"
      ? [content]
      : parts.flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []));
  if (/^\s*<(?:local-command|command-|system-reminder)/i.test(textParts[0] ?? "")) return;
  if (!isClaudeHistoryCwd(entry.cwd)) return {};
  return {
    cwd: entry.cwd,
    ...(includeText ? { text: nativeHistoryLabel(textParts.join("\n")) } : {}),
  };
}

/** Reads only a verified transcript prefix and never follows a recorded attachment path. */
export async function readClaudeFirstUser(path: string, nativeId: string, buffer: Buffer, includeText: boolean) {
  let bytes = 0;
  const result = (user?: FirstUser) => ({ bytes, user });
  try {
    if ((await realpath(path)) !== path) return result();
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = await file.stat();
      const current = await lstat(path);
      if (!opened.isFile() || !current.isFile() || opened.ino !== current.ino || opened.dev !== current.dev)
        return result();
      if ((await realpath(path)) !== path) return result();
      let lineStart = 0;
      while (bytes < buffer.length) {
        const from = bytes;
        const { bytesRead } = await file.read(buffer, bytes, Math.min(blockBytes, buffer.length - bytes), bytes);
        if (!bytesRead) return result();
        bytes += bytesRead;
        const scanned = buffer.subarray(0, bytes);
        for (
          let lineEnd = scanned.indexOf(10, from);
          lineEnd >= 0 && lineEnd < bytes;
          lineEnd = scanned.indexOf(10, lineStart)
        ) {
          const line = buffer.toString("utf8", lineStart, lineEnd);
          lineStart = lineEnd + 1;
          if (!line.trim()) continue;
          let entry: unknown;
          try {
            entry = JSON.parse(line);
          } catch {
            // A damaged earlier record could be the original prompt.
            return result();
          }
          const found = claudeHistoryUser(entry, nativeId, includeText);
          if (found) {
            const confirmed = await file.stat();
            const named = await lstat(path);
            return result(
              opened.ino === named.ino &&
                opened.dev === named.dev &&
                opened.mtimeMs === confirmed.mtimeMs &&
                opened.size === confirmed.size
                ? found
                : undefined,
            );
          }
        }
      }
      return result();
    } finally {
      await file.close();
    }
  } catch {
    return result();
  }
}
