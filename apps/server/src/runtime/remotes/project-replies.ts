import type { Project, ProjectMutation } from "@cwb/runtime-core";
import { isAbsolute } from "node:path";
import { record } from "./types.js";
const id = (value: unknown): value is string => typeof value === "string" && /^[-_A-Za-z0-9]{1,100}$/.test(value);
const name = (value: unknown): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= 100 && !/[\u0000-\u001f\u007f]/.test(value);
export function projectReply(value: unknown): value is Project {
  return (
    record(value) &&
    id(value.id) &&
    name(value.name) &&
    typeof value.cwd === "string" &&
    value.cwd.length <= 4096 &&
    isAbsolute(value.cwd) &&
    (value.group === undefined || name(value.group)) &&
    (value.defaultAgentId === undefined || id(value.defaultAgentId)) &&
    typeof value.archived === "boolean" &&
    Number.isSafeInteger(value.revision) &&
    (value.revision as number) > 0
  );
}
export function projectMutationReply(value: unknown): value is ProjectMutation {
  return (
    record(value) &&
    id(value.requestId) &&
    id(value.projectId) &&
    ["create", "update"].includes(String(value.kind)) &&
    typeof value.requestHash === "string" &&
    /^[a-f0-9]{64}$/.test(value.requestHash) &&
    value.state === "applied" &&
    projectReply(value.project) &&
    value.project.id === value.projectId
  );
}
