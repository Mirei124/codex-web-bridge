import { isKnowledgeDocumentId } from "@cwb/runtime-core";
import type { NativeResponse } from "@cwb/desktop-contracts";

/** Rejected before any host operation, unlike an unknown transport outcome. */
class DesktopValidationError extends Error {
  readonly statusCode = 400;
}

export const applicationUrl = "cwb://workbench/index.html";
export function trustedFrame(
  frame: { url: string; parent: unknown } | null,
  expectedWebContentsId: number,
  senderId: number,
): boolean {
  return !!frame && frame.parent === null && frame.url === applicationUrl && senderId === expectedWebContentsId;
}
const identifier = (value: unknown): string => {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value))
    throw new DesktopValidationError("Invalid identifier");
  return value;
};
function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new DesktopValidationError("Invalid desktop request");
  return value as Record<string, unknown>;
}
export function agentInput(value: unknown) {
  const input = record(value, ["id", "engine", "name"]);
  if (input.engine !== "codex") throw new DesktopValidationError("Only Codex is available");
  if (input.name !== undefined && (typeof input.name !== "string" || !input.name.trim() || input.name.length > 100))
    throw new DesktopValidationError("Invalid Agent name");
  return {
    id: identifier(input.id),
    engine: "codex" as const,
    ...(typeof input.name === "string" ? { name: input.name } : {}),
  };
}
export function conversationInput(value: unknown, selectedDirectories: ReadonlySet<string>) {
  const input = record(value, ["id", "agentId", "cwd", "title"]);
  if (typeof input.cwd !== "string" || !selectedDirectories.has(input.cwd))
    throw new DesktopValidationError("Choose the working directory with the native picker first");
  if (input.title !== undefined && (typeof input.title !== "string" || !input.title.trim() || input.title.length > 100))
    throw new DesktopValidationError("Invalid conversation title");
  return {
    id: identifier(input.id),
    agentId: identifier(input.agentId),
    cwd: input.cwd,
    ...(typeof input.title === "string" ? { title: input.title } : {}),
  };
}
export function directoryInput(value: unknown, selectedDirectories: ReadonlySet<string>) {
  const input = record(value, ["conversationId", "cwd"]);
  if (typeof input.cwd !== "string" || !selectedDirectories.has(input.cwd))
    throw new DesktopValidationError("Choose the working directory with the native picker first");
  return { conversationId: identifier(input.conversationId), cwd: input.cwd };
}
export function messageInput(value: unknown) {
  const input = record(value, ["id", "conversationId", "input"]);
  if (typeof input.input !== "string" || !input.input.trim() || input.input.length > 1_000_000)
    throw new DesktopValidationError("Message is empty or exceeds the size limit");
  return { id: identifier(input.id), conversationId: identifier(input.conversationId), input: input.input };
}
export function steeringInput(value: unknown) {
  const input = record(value, ["id", "conversationId", "executionId", "attempt", "nativeTurnId", "input"]);
  const message = messageInput({ id: input.id, conversationId: input.conversationId, input: input.input });
  if (
    !Number.isInteger(input.attempt) ||
    (input.attempt as number) < 1 ||
    (input.attempt as number) > 4 ||
    typeof input.nativeTurnId !== "string" ||
    !input.nativeTurnId ||
    input.nativeTurnId.length > 200
  )
    throw new DesktopValidationError("Invalid native steering target");
  return {
    ...message,
    executionId: identifier(input.executionId),
    attempt: input.attempt as number,
    nativeTurnId: input.nativeTurnId,
  };
}
export function agentDocumentInput(value: unknown) {
  const input = record(value, ["agentId", "field", "expectedHash", "text"]);
  if (
    (input.field !== "prompt" && input.field !== "memory") ||
    typeof input.expectedHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(input.expectedHash) ||
    typeof input.text !== "string" ||
    input.text.length > 1_000_000
  )
    throw new DesktopValidationError("Invalid Agent document request");
  return {
    agentId: identifier(input.agentId),
    field: input.field as "prompt" | "memory",
    expectedHash: input.expectedHash,
    text: input.text,
  };
}
export function executionId(value: unknown): string {
  return identifier(value);
}
export function responseInput(value: unknown): NativeResponse {
  const input = record(value, ["executionId", "requestId", "decision", "answers", "attempt", "nativeTurnId"]);
  if (
    !Number.isInteger(input.attempt) ||
    (input.attempt as number) < 1 ||
    (input.attempt as number) > 4 ||
    typeof input.nativeTurnId !== "string" ||
    !input.nativeTurnId ||
    input.nativeTurnId.length > 200
  )
    throw new DesktopValidationError("Invalid native request target");
  const target = { attempt: input.attempt as number, nativeTurnId: input.nativeTurnId };
  if (
    !(typeof input.requestId === "string" && input.requestId.length <= 200) &&
    !(typeof input.requestId === "number" && Number.isSafeInteger(input.requestId))
  )
    throw new DesktopValidationError("Invalid native request ID");
  if (input.decision !== undefined && input.answers !== undefined)
    throw new DesktopValidationError("Supply one response type");
  const executionId = identifier(input.executionId);
  if (typeof input.decision === "string" && ["accept", "decline", "cancel"].includes(input.decision))
    return {
      ...target,
      executionId,
      requestId: input.requestId as string | number,
      decision: input.decision as NativeResponse["decision"],
    };
  if (!input.answers || typeof input.answers !== "object" || Array.isArray(input.answers))
    throw new DesktopValidationError("Invalid response");
  const answers = input.answers as Record<string, unknown>;
  if (
    Object.keys(answers).length > 100 ||
    Object.values(answers).some(
      (value) =>
        !Array.isArray(value) ||
        value.length > 100 ||
        value.some((answer) => typeof answer !== "string" || answer.length > 10_000),
    )
  )
    throw new DesktopValidationError("Invalid answers");
  return {
    ...target,
    executionId,
    requestId: input.requestId as string | number,
    answers: answers as Record<string, string[]>,
  };
}

export function knowledgeDocumentId(value: unknown): string {
  if (!isKnowledgeDocumentId(value)) throw new DesktopValidationError("Invalid knowledge document ID");
  return value;
}
export function knowledgeListInput(value: unknown) {
  const input = record(value ?? {}, ["query", "offset", "limit"]);
  if (input.query !== undefined && (typeof input.query !== "string" || input.query.length > 200))
    throw new DesktopValidationError("Invalid knowledge query");
  if (input.offset !== undefined && (!Number.isInteger(input.offset) || (input.offset as number) < 0))
    throw new DesktopValidationError("Invalid knowledge offset");
  if (
    input.limit !== undefined &&
    (!Number.isInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > 100)
  )
    throw new DesktopValidationError("Invalid knowledge limit");
  return input as { query?: string; offset?: number; limit?: number };
}
export function knowledgeWriteInput(value: unknown, editing: boolean) {
  const input = record(value, editing ? ["id", "text", "expectedHash"] : ["id", "text"]);
  if (typeof input.text !== "string" || input.text.length > 1_000_000)
    throw new DesktopValidationError("Invalid knowledge text");
  if (editing && (typeof input.expectedHash !== "string" || !/^[a-f0-9]{64}$/.test(input.expectedHash)))
    throw new DesktopValidationError("Invalid knowledge hash");
  return {
    id: knowledgeDocumentId(input.id),
    text: input.text,
    ...(editing ? { expectedHash: input.expectedHash as string } : {}),
  };
}

export function cronPlanInput(value: unknown, editing: boolean) {
  const input = record(
    value,
    editing
      ? ["id", "expectedRevision", "name", "expression", "input"]
      : ["id", "name", "expression", "conversationId", "input"],
  );
  if (
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.length > 200 ||
    typeof input.expression !== "string" ||
    !input.expression.trim() ||
    input.expression.length > 200 ||
    typeof input.input !== "string" ||
    !input.input.trim() ||
    input.input.length > 1_000_000
  )
    throw new DesktopValidationError("Invalid cron plan");
  if (editing && (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 1))
    throw new DesktopValidationError("Invalid cron revision");
  return {
    id: identifier(input.id),
    name: input.name,
    expression: input.expression,
    input: input.input,
    ...(editing
      ? { expectedRevision: input.expectedRevision as number }
      : { conversationId: identifier(input.conversationId) }),
  };
}
export function cronEnabledInput(value: unknown) {
  const input = record(value, ["id", "enabled"]);
  if (typeof input.enabled !== "boolean") throw new DesktopValidationError("Invalid cron enabled state");
  return { id: identifier(input.id), enabled: input.enabled };
}
export function cronRunInput(value: unknown) {
  const input = record(value, ["id", "requestId"]);
  return { id: identifier(input.id), requestId: identifier(input.requestId) };
}

export function cronPendingInput(value: unknown) {
  const input = record(value, ["id", "runId"]);
  return { id: identifier(input.id), runId: identifier(input.runId) };
}
