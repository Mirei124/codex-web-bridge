import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { nativeHistoryLabel } from "@cwb/runtime-core";
import { claudeBranchNode } from "./native-branches.js";

export const claudePromptBytes = 8 * 1024 * 1024;
const blockBytes = 64 * 1024;

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => value !== null && typeof value === "object" && !Array.isArray(value);

function prompt(line: string, nativeId: string, cwd: string): { text?: string } | undefined {
  let entry: unknown;
  try {
    entry = JSON.parse(line);
  } catch {
    // A damaged earlier record could be the first prompt. Do not use a later one in its place.
    return {};
  }
  if (!record(entry) || entry.type !== "user") return;
  if (entry.sessionId !== nativeId) return {};
  const node = claudeBranchNode(entry, nativeId)?.node;
  if (
    entry.isSidechain === true ||
    entry.parent_tool_use_id ||
    entry.parent_agent_id ||
    entry.agentId ||
    entry.parentToolUseID ||
    entry.isMeta ||
    entry.isVisibleInTranscriptOnly ||
    entry.isCompactSummary ||
    entry.subtype === "compact_boundary"
  )
    return;
  if (entry.cwd !== cwd || !record(entry.message) || entry.message.role !== "user" || entry.interruptedByCancel)
    return {};
  const content = entry.message.content;
  if (Array.isArray(content) && content.some((part) => record(part) && part.type === "tool_result")) return;
  if (node?.role !== "user") return {};
  const text = nativeHistoryLabel(
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .filter(record)
            .flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : []))
            .join("\n")
        : undefined,
  );
  if (/^<(?:local-command|command-|system-reminder)/i.test(text)) return {};
  return { text };
}

/** Reads only a verified transcript prefix and never follows a recorded attachment path. */
export async function readClaudeFirstPrompt(path: string, nativeId: string, cwd: string, buffer: Buffer) {
  let bytes = 0;
  const result = (text?: string) => ({ bytes, text });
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
          const found = prompt(line, nativeId, cwd);
          if (found) {
            const confirmed = await file.stat();
            const named = await lstat(path);
            return result(
              opened.ino === named.ino &&
                opened.dev === named.dev &&
                opened.mtimeMs === confirmed.mtimeMs &&
                opened.size === confirmed.size
                ? found.text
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
