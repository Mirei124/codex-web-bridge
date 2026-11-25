import type { RemoteAction } from "@cwb/runtime-core";
import { validEngineConfigurationEditScope } from "@cwb/runtime-core";
import { record, uuid, RemoteError } from "./types.js";
import { engineSummaryReply } from "./engine-replies.js";
const invalid = (): never => {
  throw new RemoteError("引擎配置请求包含不支持的字段或目标。", 400);
};
function object(v: unknown, fields: string[]) {
  return record(v) && Object.keys(v).every((k) => fields.includes(k)) ? v : invalid();
}
const engine = (v: unknown): "codex" | "claude" => (v === "codex" || v === "claude" ? v : invalid());
const id = (v: unknown): string => (uuid(v) ? v : invalid());
export const engineActions = new Set<RemoteAction>([
  "createEngineConfiguration",
  "updateEngineConfiguration",
  "removeEngineConfiguration",
  "confirmEngineImport",
  "confirmEngineAuthImport",
]);
export function engineNativeAction(action: RemoteAction, input: unknown, parameter?: string) {
  if (action === "updateEngineConfiguration") {
    const v = object(input, ["engine", "patch"]),
      kind = engine(v.engine),
      patch = object(v.patch, [
        "expectedRevision",
        "name",
        "model",
        "baseUrl",
        "reasoningEffort",
        "authentication",
        "scope",
      ]);
    const scope = patch.scope;
    if (scope !== undefined && !validEngineConfigurationEditScope(scope)) return invalid();
    return {
      path: `/engine-configurations/${kind}/${id(parameter)}`,
      body: patch,
      target: scope?.kind === "copy" ? scope.id : parameter!,
    };
  }
  if (action === "removeEngineConfiguration") {
    const v = object(input, ["engine"]);
    return {
      path: `/engine-configurations/${engine(v.engine)}/${id(parameter)}`,
      body: undefined,
      target: parameter!,
      method: "DELETE" as const,
    };
  }
  if (action === "confirmEngineImport") {
    const v = object(input, ["engine", "previewId"]),
      kind = engine(v.engine),
      previewId = id(v.previewId);
    return { path: `/engine-configurations/${kind}/import-confirm`, body: { previewId }, target: previewId };
  }
  if (action === "confirmEngineAuthImport") {
    const v = object(input, ["previewId"]);
    return {
      path: `/engine-configurations/codex/${id(parameter)}/auth-import-confirm`,
      body: { previewId: id(v.previewId) },
      target: parameter!,
    };
  }
  throw new RemoteError("不支持的引擎动作。", 400);
}
export function engineActionResult(action: RemoteAction, target: string, input: unknown, value: unknown) {
  if (action === "removeEngineConfiguration") {
    if (!record(value) || value.deleted !== true) throw Error("无效删除回执");
    return { deleted: true as const };
  }
  const summary = engineSummaryReply(value),
    v = record(input) ? input : {};
  const kind =
    action === "createEngineConfiguration" && record(v.configuration)
      ? v.configuration.engine
      : action === "confirmEngineAuthImport"
        ? "codex"
        : v.engine;
  if (summary.engine !== kind || (action !== "confirmEngineImport" && summary.id !== target))
    throw Error("引擎配置回执目标不一致");
  return summary;
}
