import { validRemoteBootstrapTarget, type RemoteBootstrapTarget } from "./remote-bootstrap.js";
export interface ServerInstallFile {
  name: "cwb-server" | "README.txt" | "THIRD_PARTY_NOTICES.txt" | "SHA256SUMS" | "manifest.json";
  bytes: number;
  sha256: string;
  mode: number;
}
export interface ServerPackageSummary {
  bundleHash: string;
  buildId: string;
  files: readonly ServerInstallFile[];
}
/** Original write outcome and later read-only verification are separate facts. */
export interface ServerInstallReceipt {
  requestId: string;
  target: RemoteBootstrapTarget;
  fingerprint: string;
  destination: string;
  source: ServerPackageSummary;
  state: "sending" | "confirmed" | "unknown";
  phase: "preflight" | "transferring" | "complete";
  reason?: "auth-or-connection" | "unsupported-target" | "source-changed" | "transfer-unconfirmed" | "interrupted";
  createdAt: string;
  updatedAt: string;
  inspection?: { state: "checking" | "unknown"; startedAt: string };
  verification?: { state: "matching" | "unconfirmed"; checkedAt: string };
}
export interface ServerInstallPreview {
  previewId: string;
  fingerprint: string;
  expiresAt: string;
  destination: string;
  source: ServerPackageSummary;
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const date = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value));
export function validServerPackageSummary(value: unknown): value is ServerPackageSummary {
  if (
    !object(value) ||
    Object.keys(value).sort().join(",") !== "buildId,bundleHash,files" ||
    !hash(value.buildId) ||
    !hash(value.bundleHash) ||
    !Array.isArray(value.files) ||
    (value.files.length !== 5 && value.files.length !== 3)
  )
    return false;
  const names =
    value.files.length === 3
      ? ["cwb-server", "SHA256SUMS", "manifest.json"]
      : ["cwb-server", "README.txt", "THIRD_PARTY_NOTICES.txt", "SHA256SUMS", "manifest.json"];
  return value.files.every(
    (file, index) =>
      object(file) &&
      Object.keys(file).sort().join(",") === "bytes,mode,name,sha256" &&
      file.name === names[index] &&
      Number.isSafeInteger(file.bytes) &&
      (file.bytes as number) > 0 &&
      (file.bytes as number) <= 250000000 &&
      hash(file.sha256) &&
      file.mode === (index ? 0o644 : 0o755),
  );
}

export function validServerInstallReceipt(value: unknown): value is ServerInstallReceipt {
  if (
    !object(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "requestId",
          "target",
          "fingerprint",
          "destination",
          "source",
          "state",
          "createdAt",
          "updatedAt",
          "verification",
          "inspection",
          "phase",
          "reason",
        ].includes(key),
    ) ||
    !uuid(value.requestId) ||
    !validRemoteBootstrapTarget(value.target) ||
    typeof value.fingerprint !== "string" ||
    !/^SHA256:[A-Za-z0-9+/]{43}$/.test(value.fingerprint) ||
    typeof value.destination !== "string" ||
    !value.destination.startsWith("/") ||
    value.destination.length > 4096 ||
    /[\0\r\n]/.test(value.destination) ||
    !validServerPackageSummary(value.source) ||
    !["sending", "confirmed", "unknown"].includes(value.state as string) ||
    !["preflight", "transferring", "complete"].includes(value.phase as string) ||
    (value.reason !== undefined &&
      !["auth-or-connection", "unsupported-target", "source-changed", "transfer-unconfirmed", "interrupted"].includes(
        value.reason as string,
      )) ||
    !date(value.createdAt) ||
    !date(value.updatedAt)
  )
    return false;
  if (
    value.state === "confirmed" ? value.phase !== "complete" || value.reason !== undefined : value.phase === "complete"
  )
    return false;
  if (value.state === "sending" && value.reason !== undefined) return false;
  if (
    value.inspection !== undefined &&
    (!object(value.inspection) ||
      Object.keys(value.inspection).sort().join(",") !== "startedAt,state" ||
      !["checking", "unknown"].includes(value.inspection.state as string) ||
      !date(value.inspection.startedAt))
  )
    return false;
  return (
    value.verification === undefined ||
    (object(value.verification) &&
      Object.keys(value.verification).sort().join(",") === "checkedAt,state" &&
      ["matching", "unconfirmed"].includes(value.verification.state as string) &&
      date(value.verification.checkedAt))
  );
}
