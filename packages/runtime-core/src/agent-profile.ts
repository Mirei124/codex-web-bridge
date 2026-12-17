export const agentAvatarAnimals = ["🐱", "🐶", "🦊", "🐼", "🐰", "🐨", "🐯", "🐧"] as const;
export const maxAgentAvatarLength = 24_000;

export interface AgentProfileUpdate {
  expectedRevision: number;
  name: string;
  avatar: string | null;
}

export function isAgentAvatar(value: unknown): value is string {
  if (typeof value !== "string" || value.length > maxAgentAvatarLength) return false;
  if (agentAvatarAnimals.some((animal) => animal === value)) return true;
  const png = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!png) return false;
  try {
    const bytes = atob(png[1]!);
    if (!bytes.startsWith("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR") || bytes.length < 45) return false;
    const dimension = (offset: number) =>
      (bytes.charCodeAt(offset) << 24) +
      (bytes.charCodeAt(offset + 1) << 16) +
      (bytes.charCodeAt(offset + 2) << 8) +
      bytes.charCodeAt(offset + 3);
    return [dimension(16), dimension(20)].every((size) => size > 0 && size <= 64);
  } catch {
    return false;
  }
}

export function isAgentProfileUpdate(value: unknown): value is AgentProfileUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return (
    Object.keys(input).sort().join(",") === "avatar,expectedRevision,name" &&
    typeof input.name === "string" &&
    input.name.trim() === input.name &&
    !!input.name &&
    input.name.length <= 100 &&
    typeof input.expectedRevision === "number" &&
    Number.isSafeInteger(input.expectedRevision) &&
    input.expectedRevision >= 0 &&
    (input.avatar === null || isAgentAvatar(input.avatar))
  );
}
