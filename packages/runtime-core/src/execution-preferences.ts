/** Public conversation options contain no provider, account or credential fields. */
export interface ExecutionPreferences {
  readonly model: string | null;
  /** null inherits the profile; engine-default explicitly ignores its effort setting. */
  readonly reasoningEffort: string | null;
}
export interface ConversationExecutionPreferences extends ExecutionPreferences {
  readonly revision: number;
}
export interface SaveConversationExecutionPreferences extends ExecutionPreferences {
  readonly id: string;
  readonly conversationId: string;
  readonly expectedRevision: number;
}
export interface SaveAgentExecutionPreferences extends ExecutionPreferences {
  readonly id: string;
  readonly agentId: string;
  readonly expectedRevision: number;
}
export type SaveExecutionPreferences = SaveConversationExecutionPreferences | SaveAgentExecutionPreferences;
/** Immutable historical result, independent of the conversation's current settings. */
export interface ExecutionPreferencesReceipt {
  readonly state: "accepted";
  readonly intent: SaveExecutionPreferences;
  readonly applied: ConversationExecutionPreferences;
}
export type ExecutionPreferencesReceiptReply = ExecutionPreferencesReceipt | { readonly state: "not_found" };
export const inheritedExecutionPreferences = (): ConversationExecutionPreferences => ({
  revision: 0,
  model: null,
  reasoningEffort: null,
});
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const effortValues = new Set(["engine-default", "none", "minimal", "low", "medium", "high", "xhigh"]);
/** Shape validation only: the execution Server also checks the conversation's fixed engine/ownership. */
export function validExecutionPreferences(value: unknown): value is ExecutionPreferences {
  return (
    record(value) &&
    Object.keys(value).length === 2 &&
    Object.keys(value).every((key) => key === "model" || key === "reasoningEffort") &&
    (value.model === null ||
      (typeof value.model === "string" &&
        value.model.trim() === value.model &&
        value.model.length > 0 &&
        value.model.length <= 1000 &&
        !/[\u0000-\u001f\u007f]/.test(value.model))) &&
    (value.reasoningEffort === null ||
      (typeof value.reasoningEffort === "string" && effortValues.has(value.reasoningEffort)))
  );
}
export function validSaveExecutionPreferences(value: unknown): value is SaveExecutionPreferences {
  if (!record(value) || Object.keys(value).length !== 5) return false;
  const { id, expectedRevision, ...rest } = value;
  const identifier = (id: unknown) => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id);
  const target = "agentId" in rest ? "agentId" : "conversationId";
  const { [target]: targetId, ...options } = rest;
  return (
    identifier(id) &&
    identifier(targetId) &&
    Number.isSafeInteger(expectedRevision) &&
    (expectedRevision as number) >= 0 &&
    validExecutionPreferences(options)
  );
}
export function sameExecutionPreferencesIntent(a: SaveExecutionPreferences, b: SaveExecutionPreferences) {
  return (
    a.id === b.id &&
    ("agentId" in a
      ? "agentId" in b && a.agentId === b.agentId
      : "conversationId" in b && a.conversationId === b.conversationId) &&
    a.expectedRevision === b.expectedRevision &&
    a.model === b.model &&
    a.reasoningEffort === b.reasoningEffort
  );
}

export function validConversationExecutionPreferences(value: unknown): value is ConversationExecutionPreferences {
  if (!record(value) || Object.keys(value).length !== 3) return false;
  const { revision, ...options } = value;
  return Number.isSafeInteger(revision) && (revision as number) >= 0 && validExecutionPreferences(options);
}
export function isExecutionPreferencesReceipt(value: unknown): value is ExecutionPreferencesReceipt {
  if (
    !record(value) ||
    Object.keys(value).sort().join(",") !== "applied,intent,state" ||
    value.state !== "accepted" ||
    !validSaveExecutionPreferences(value.intent) ||
    !validConversationExecutionPreferences(value.applied)
  )
    return false;
  return (
    value.applied.revision === value.intent.expectedRevision + 1 &&
    value.applied.model === value.intent.model &&
    value.applied.reasoningEffort === value.intent.reasoningEffort
  );
}

/** Credential-free choices frozen at first durable execution start, never at message enqueue time. */
export interface EffectiveExecutionPreferences {
  readonly preferencesRevision: number;
  readonly model: string;
  /** Codex concrete selection or engine-default; null only for Claude (effort not supported). */
  readonly reasoningEffort: string | null;
}

/** An omitted first-message initial value is a different original proof from explicit inherit/inherit. */
export function sameInitialExecutionPreferences(
  a: ExecutionPreferences | undefined,
  b: ExecutionPreferences | undefined,
) {
  if (a === undefined || b === undefined) return a === b;
  return (
    validExecutionPreferences(a) &&
    validExecutionPreferences(b) &&
    a.model === b.model &&
    a.reasoningEffort === b.reasoningEffort
  );
}
