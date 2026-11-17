export type PrimarySourcePurpose =
  | "server-package"
  | "cwd"
  | "skill"
  | "codex-config"
  | "claude-config"
  | "codex-auth"
  | "ssh-identity"
  | "codex-mcp"
  | "claude-mcp";
export interface PrimarySourceListing {
  instanceId: string;
  purpose: PrimarySourcePurpose;
  path: string;
  parent: string | null;
  entries: { name: string; path: string; kind: "directory" | "file" }[];
  cursor?: string;
}
export interface PrimarySourceBridge {
  primarySourceList(input: {
    purpose: PrimarySourcePurpose;
    path?: string;
    cursor?: string;
  }): Promise<PrimarySourceListing>;
  selectPrimarySource(input: {
    purpose: PrimarySourcePurpose;
    path: string;
  }): Promise<{ instanceId: string; purpose: PrimarySourcePurpose; path: string }>;
}
