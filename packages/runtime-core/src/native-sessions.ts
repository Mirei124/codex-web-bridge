export type NativeSessionEngine = "codex" | "claude";

/** Stable database owner and an opaque native environment label, never credentials or environment values. */
export interface NativeSessionSource {
  readonly deviceId: string;
  readonly engine: NativeSessionEngine;
  readonly environmentId: string;
}

/** A top-level session reported by discovery on the current execution device. */
export interface DiscoveredNativeSession extends NativeSessionSource {
  readonly instanceId: string;
  readonly nativeId: string;
  readonly cwd: string;
  readonly kind: "top-level";
}

export interface NativeSessionAssociation extends NativeSessionSource {
  readonly id: string;
  readonly nativeId: string;
  readonly cwd: string;
  readonly projectId: string | null;
  readonly revision: number;
}

export interface NativeSessionMutation {
  readonly requestId: string;
  readonly source: NativeSessionSource;
  readonly associationId: string;
  readonly expectedRevision: number;
}

/** Historical receipt only. Read the current association separately. */
export interface NativeSessionReceipt {
  readonly requestId: string;
  readonly kind: "associate" | "move" | "remove";
  readonly associationId: string;
  readonly revision: number;
}
