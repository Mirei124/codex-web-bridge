export interface RemoteBootstrapTarget {
  hostname: string;
  port: number;
  username: string;
  authentication: "password" | "ssh-agent" | "identity-file";
  identityFile?: string;
}
export interface RemoteBootstrapChallenge {
  challengeId: string;
  fingerprint: string;
  expiresAt: string;
  changed?: boolean;
}
export interface RemoteBootstrapResult {
  platform: string;
  architecture: string;
  supported: boolean;
  home: string;
  programs: { node?: string; codex?: string; claude?: string; server?: string };
}
export const validRemoteBootstrapTarget = (value: unknown): value is RemoteBootstrapTarget => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return (
    Object.keys(input).every((key) =>
      ["hostname", "port", "username", "authentication", "identityFile"].includes(key),
    ) &&
    typeof input.hostname === "string" &&
    input.hostname.length <= 253 &&
    /^[A-Za-z0-9:][A-Za-z0-9.:-]*$/.test(input.hostname) &&
    Number.isInteger(input.port) &&
    (input.port as number) >= 1 &&
    (input.port as number) <= 65535 &&
    typeof input.username === "string" &&
    !!input.username.trim() &&
    input.username.length <= 128 &&
    !/[\0\r\n]/.test(input.username) &&
    ["password", "ssh-agent", "identity-file"].includes(input.authentication as string) &&
    (input.authentication === "identity-file"
      ? typeof input.identityFile === "string" &&
        input.identityFile.startsWith("/") &&
        input.identityFile.length <= 4096 &&
        !/[\0\r\n]/.test(input.identityFile)
      : input.identityFile === undefined)
  );
};
