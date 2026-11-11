import type { StoredPendingRequest } from "@cwb/runtime-core";
export function requestKind(request: StoredPendingRequest): "approval" | "input" | undefined {
  if (request.kind) return request.kind;
  if (
    ["tool.approval", "item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(
      request.method,
    )
  )
    return "approval";
  if (["user.questions", "item/tool/requestUserInput"].includes(request.method)) return "input";
}
