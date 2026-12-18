import { tracePublicToolText } from "@cwb/runtime-core";
import { tracePrefix } from "@cwb/storage/runtime";
import type { NativeTraceObservation, RuntimeTraceItem, TraceTextField } from "@cwb/runtime-core";
const limits = { name: 200, text: 32 * 1024, input: 32 * 1024, output: 64 * 1024 } as const;
export function safeTraceDisplay(text: string) {
  if (text.includes("\u0089PNG") || text.includes("data:image/")) return "[image omitted]";
  return text
    .replace(/\b(?:wss?|devtools):\/\/[^\s<>"'`]+/gi, "[endpoint omitted]")
    .replace(/\bhttps?:\/\/[^\s<>"'`]+/gi, (value) => {
      try {
        const url = new URL(value);
        return url.username || url.password || url.search || url.hash || url.pathname.includes("/devtools/")
          ? "[private URL omitted]"
          : ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
            ? "[local endpoint omitted]"
            : url.origin;
      } catch {
        return "[invalid URL omitted]";
      }
    })
    .replace(/[A-Za-z0-9+/]{256,}={0,2}/g, "[encoded data omitted]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/_=.~-]+/gi, "$1 [credential omitted]")
    .replace(
      /(?<![A-Za-z0-9_-])((?:["']?[A-Za-z0-9_-]*(?:token|secret|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key)["']?)\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[credential omitted\]|[^\s,;]+)/gi,
      (_match, key: string, raw: string) =>
        key +
        (raw.startsWith('"')
          ? '"[credential omitted]"'
          : raw.startsWith("'")
            ? "'[credential omitted]'"
            : "[credential omitted]"),
    )
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}
/** Only content fields cross redaction. Protocol identities are never rewritten. */
export function normalizeTrace(
  value: NativeTraceObservation,
  identity: { conversationId: string; agentId: string },
  redact: (text: string) => string,
): Omit<RuntimeTraceItem, "firstObservedAt"> {
  const body: Partial<Record<TraceTextField, string>> = {},
    truncatedFields: TraceTextField[] = [];
  for (const field of ["name", "text", "input", "output"] as const) {
    const raw = value[field];
    if (raw === undefined) continue;
    const oversized = raw.length > 256 * 1024,
      binary =
        !oversized &&
        (raw.includes("\u0089PNG") || raw.includes("data:image/") || /[A-Za-z0-9+/]{256,}={0,2}/.test(raw)),
      safe = oversized
        ? "[oversized detail omitted]"
        : binary
          ? "[image or encoded data omitted]"
          : Buffer.from(
              safeTraceDisplay(
                redact(
                  value.kind === "tool" && (field === "input" || field === "output")
                    ? (tracePublicToolText(raw) ?? "")
                    : raw,
                ),
              ),
              "utf8",
            ).toString("utf8"),
      text = tracePrefix(safe, limits[field]);
    body[field] = text;
    if (
      oversized ||
      text !== safe ||
      raw.includes("[oversized native detail omitted]") ||
      safe.includes("[oversized native detail omitted]")
    )
      truncatedFields.push(field);
  }
  const timing = value.timing;
  return {
    ...identity,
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
    ...(value.exitCode === undefined ? {} : { exitCode: value.exitCode }),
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
    observedAt: new Date().toISOString(),
    truncatedFields,
  };
}

/** Optional attempt material is private, bounded, and returned only by the scoped trace detail read. */
export function traceMaterial(text: string, redact: (text: string) => string, alreadyTruncated = false) {
  if (text.length > 1_000_000) return { text: "[oversized detail omitted]", truncated: true };
  const safe = tracePublicToolText(text, (part) => safeTraceDisplay(redact(part))) ?? "";
  const preview = tracePrefix(safe, 128 * 1024);
  return {
    text: preview,
    truncated: alreadyTruncated || preview !== safe || safe.includes("[oversized native detail omitted]"),
  };
}
