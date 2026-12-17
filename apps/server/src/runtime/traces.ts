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
      /\b((?:[A-Za-z0-9_]*(?:token|secret|password|api_key)|cookie|authorization)\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
      "$1[credential omitted]",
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
          : Buffer.from(safeTraceDisplay(redact(raw)), "utf8").toString("utf8"),
      text = tracePrefix(safe, limits[field]);
    body[field] = text;
    if (oversized || text !== safe || raw === "[oversized native detail omitted]") truncatedFields.push(field);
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
