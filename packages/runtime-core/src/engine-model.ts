/** Existing Claude native/profile syntax; this is not a catalog of supported models. */
export function validClaudeModelId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}(?:\[1m\])?$/.test(value);
}
/** Explicit Codex selections remain directory-independent, including provider IDs with slashes. */
export function validConversationModelId(engine: string, value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1000 &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    (engine !== "claude" || validClaudeModelId(value))
  );
}
