import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
import {
  cronPlanInput,
  cronEnabledInput,
  cronPendingInput,
  cronRunInput,
  engineConfigurationId,
  executionId,
} from "./bridge-policy.js";
const extras = {
  remoteCronRunDetails: ["runId"],
  remoteCronSnapshot: [],
  remoteCronManualReceipt: ["planId", "manualRequestId"],
  createRemoteCronPlan: ["plan"],
  updateRemoteCronPlan: ["planId", "patch"],
  enableRemoteCronPlan: ["planId", "enabled"],
  runRemoteCronPlan: ["planId", "manualRequestId", "expectedRevision"],
  stopRemoteCronBash: ["planId", "runId"],
  cancelRemoteCronPending: ["planId", "runId"],
  removeRemoteCronPlan: ["planId"],
} as const;
type Name = keyof typeof extras;
export function remoteCronInput<K extends Name>(value: unknown, kind: K): Parameters<RemoteDesktopBridge[K]>[0] {
  const mutation = !kind.startsWith("remote");
  const keys = ["hostId", "instanceId", ...(mutation ? ["requestId"] : []), ...extras[kind]];
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((k) => !keys.includes(k)))
    throw Object.assign(Error("计划请求包含不支持的字段。"), { statusCode: 400 });
  const v = value as Record<string, unknown>;
  const result: Record<string, unknown> = {
    hostId: engineConfigurationId(v.hostId),
    instanceId: engineConfigurationId(v.instanceId),
    ...(mutation ? { requestId: engineConfigurationId(v.requestId) } : {}),
  };
  if (kind === "createRemoteCronPlan") result.plan = cronPlanInput(v.plan, false);
  else if (kind === "remoteCronRunDetails") result.runId = executionId(v.runId);
  else if (kind !== "remoteCronSnapshot") {
    result.planId = executionId(v.planId);
    if (kind === "remoteCronManualReceipt" || kind === "runRemoteCronPlan")
      result.manualRequestId = cronRunInput({ id: v.planId, requestId: v.manualRequestId }).requestId;
    if (kind === "runRemoteCronPlan" && v.expectedRevision !== undefined) {
      result.expectedRevision = cronRunInput(
        { id: v.planId, requestId: v.manualRequestId, expectedRevision: v.expectedRevision },
        true,
      ).expectedRevision;
    }
    if (kind === "updateRemoteCronPlan") {
      if (!v.patch || typeof v.patch !== "object" || Array.isArray(v.patch) || Object.hasOwn(v.patch, "id"))
        throw Object.assign(Error("计划编辑字段无效。"), { statusCode: 400 });
      const { id: _, ...patch } = cronPlanInput({ ...v.patch, id: v.planId }, true);
      result.patch = patch;
    }
    if (kind === "enableRemoteCronPlan")
      result.enabled = cronEnabledInput({ id: v.planId, enabled: v.enabled }).enabled;
    if (kind === "cancelRemoteCronPending" || kind === "stopRemoteCronBash")
      result.runId = cronPendingInput({ id: v.planId, runId: v.runId }).runId;
  }
  return result as unknown as Parameters<RemoteDesktopBridge[K]>[0];
}
