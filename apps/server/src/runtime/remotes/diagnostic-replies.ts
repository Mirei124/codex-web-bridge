import type { EngineDiagnostics, EngineModelCheck, EngineProgramStatus } from "@cwb/runtime-core";
import { record, uuid, RemoteError } from "./types.js";
const bad = (): never => {
  throw new RemoteError("远端诊断回执无效。", 502);
};
const time = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return bad();
  return value;
};
export function diagnosticsReply(value: unknown, secrets: readonly string[]): EngineDiagnostics {
  if (
    !record(value) ||
    !Array.isArray(value.programs) ||
    value.programs.length !== 2 ||
    !Array.isArray(value.modelChecks) ||
    value.modelChecks.length > 10000
  )
    return bad();
  const programs = value.programs.map((item): EngineProgramStatus => {
    if (!record(item) || (item.engine !== "codex" && item.engine !== "claude") || typeof item.available !== "boolean")
      return bad();
    const { path, version, checkedAt } = item;
    if (
      path !== undefined &&
      (typeof path !== "string" || !path.startsWith("/") || path.length > 4096 || /[\0\r\n]/.test(path))
    )
      return bad();
    if (
      version !== undefined &&
      (typeof version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}(?:[-+][A-Za-z0-9.-]{1,40})?$/.test(version))
    )
      return bad();
    return {
      engine: item.engine,
      available: item.available,
      ...(typeof path === "string" && !secrets.some((secret) => secret && path.includes(secret)) ? { path } : {}),
      ...(typeof version === "string" ? { version } : {}),
      ...(checkedAt === undefined ? {} : { checkedAt: time(checkedAt) }),
    };
  });
  if (new Set(programs.map(({ engine }) => engine)).size !== 2) return bad();
  const modelChecks = value.modelChecks.map((item): EngineModelCheck => {
    if (
      !record(item) ||
      !uuid(item.requestId) ||
      !uuid(item.configurationId) ||
      !Number.isSafeInteger(item.revision) ||
      (item.revision as number) < 1 ||
      !["running", "passed", "failed", "unknown"].includes(item.status as string) ||
      (item.reason !== undefined && (item.status !== "failed" || item.reason !== "auxiliary-isolation-refused"))
    )
      return bad();
    return {
      requestId: item.requestId,
      configurationId: item.configurationId,
      revision: item.revision as number,
      startedAt: time(item.startedAt),
      status: item.status as EngineModelCheck["status"],
      ...(item.reason === "auxiliary-isolation-refused" ? { reason: item.reason } : {}),
      ...(item.finishedAt === undefined ? {} : { finishedAt: time(item.finishedAt) }),
    };
  });
  return { programs, modelChecks };
}
