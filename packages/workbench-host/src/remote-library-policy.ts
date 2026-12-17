import { isAgentProfileUpdate, knowledgePinFilterKeys } from "@cwb/runtime-core";
import type { RemoteDesktopBridge } from "@cwb/desktop-contracts";
import {
  engineConfigurationId,
  executionId,
  knowledgeDocumentId,
  knowledgeHistoryInput,
  knowledgeListInput,
  knowledgePinInput,
  knowledgeWriteInput,
} from "./bridge-policy.js";
import { mcpResourceInput, resourceSelectionInput, skillRemovalInput, mcpTestInput } from "./resource-policy.js";
const bad = (): never => {
  throw Object.assign(Error("远端资源请求格式无效。"), { statusCode: 400 });
};
function object(v: unknown, keys: string[]) {
  return v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every((k) => keys.includes(k))
    ? (v as Record<string, unknown>)
    : bad();
}
type Names =
  | "remoteSkills"
  | "remoteNativeResourceDiscovery"
  | "remoteMcpDetails"
  | "testRemoteMcp"
  | "remoteMcp"
  | "remoteSkillSource"
  | "remoteAgentResources"
  | "setRemoteAgentPaused"
  | "updateRemoteAgentProfile"
  | "setRemoteAgentArchived"
  | "remoteKnowledgeList"
  | "remoteKnowledgeDocument"
  | "remoteKnowledgeHistory"
  | "mutateRemoteKnowledgeHistory"
  | "selectRemoteSkillDirectory"
  | "createRemoteSkill"
  | "updateRemoteSkill"
  | "restoreRemoteDiscoveredSkill"
  | "removeRemoteSkill"
  | "createRemoteMcp"
  | "updateRemoteMcp"
  | "removeRemoteMcp"
  | "selectRemoteAgentResources"
  | "createRemoteKnowledge"
  | "saveRemoteKnowledge"
  | "pinRemoteKnowledge";
const extras: Record<Names, string[]> = {
  remoteSkills: [],
  remoteNativeResourceDiscovery: [],
  remoteMcp: [],
  remoteMcpDetails: ["resourceId"],
  testRemoteMcp: ["resourceId", "expectedRevision"],
  remoteSkillSource: ["resourceId"],
  remoteAgentResources: ["agentId"],
  setRemoteAgentPaused: ["agentId", "paused"],
  updateRemoteAgentProfile: ["agentId", "profile"],
  setRemoteAgentArchived: ["agentId", "archived"],
  remoteKnowledgeList: [
    "query",
    "offset",
    "limit",
    "folder",
    "conversationId",
    "scope",
    "scopeId",
    ...knowledgePinFilterKeys,
  ],
  remoteKnowledgeHistory: ["command"],
  mutateRemoteKnowledgeHistory: ["command"],
  remoteKnowledgeDocument: ["documentId"],
  selectRemoteSkillDirectory: ["path"],
  createRemoteSkill: ["skill"],
  updateRemoteSkill: ["resourceId", "patch"],
  restoreRemoteDiscoveredSkill: ["resourceId"],
  removeRemoteSkill: ["resourceId", "agentIds"],
  createRemoteMcp: ["resource"],
  updateRemoteMcp: ["resourceId", "patch"],
  removeRemoteMcp: ["resourceId", "agentIds"],
  selectRemoteAgentResources: ["agentId", "expectedRevision", "resourceIds"],
  createRemoteKnowledge: ["document"],
  saveRemoteKnowledge: ["documentId", "document"],
  pinRemoteKnowledge: ["pins"],
};
export function remoteLibraryInput<K extends Names>(value: unknown, kind: K): Parameters<RemoteDesktopBridge[K]>[0] {
  const write =
      /^(mutate|create|update|remove|restore|save|test|pin|setRemoteAgentPaused|setRemoteAgentArchived|selectRemoteAgent)/.test(
        kind,
      ),
    v = object(value, ["hostId", "instanceId", ...(write ? ["requestId"] : []), ...extras[kind]]),
    result: Record<string, unknown> = {
      hostId: engineConfigurationId(v.hostId),
      instanceId: engineConfigurationId(v.instanceId),
    };
  if (write) result.requestId = engineConfigurationId(v.requestId);
  if (extras[kind].includes("resourceId")) result.resourceId = engineConfigurationId(v.resourceId);
  if (kind === "testRemoteMcp")
    result.expectedRevision = mcpTestInput({ id: v.resourceId, expectedRevision: v.expectedRevision }).expectedRevision;
  if (kind === "setRemoteAgentPaused") {
    if (typeof v.paused !== "boolean") return bad();
    result.paused = v.paused;
  }
  if (kind === "updateRemoteAgentProfile") {
    if (!isAgentProfileUpdate(v.profile)) return bad();
    result.profile = v.profile;
  }
  if (kind === "setRemoteAgentArchived") {
    if (typeof v.archived !== "boolean") return bad();
    result.archived = v.archived;
  }
  if (extras[kind].includes("agentId")) result.agentId = executionId(v.agentId);
  if (extras[kind].includes("documentId")) result.documentId = knowledgeDocumentId(v.documentId);
  if (kind === "remoteKnowledgeList") {
    const { hostId, instanceId, ...query } = v;
    Object.assign(result, knowledgeListInput(query));
  }
  if (kind === "selectRemoteSkillDirectory") {
    if (typeof v.path !== "string" || !v.path.startsWith("/") || v.path.length > 4096 || /[\0\r\n]/.test(v.path)) bad();
    result.path = v.path;
  }
  if ((kind === "removeRemoteSkill" || kind === "removeRemoteMcp") && v.agentIds !== undefined)
    result.agentIds = skillRemovalInput({ id: v.resourceId, agentIds: v.agentIds }).agentIds;
  if (kind === "createRemoteSkill" || kind === "updateRemoteSkill") {
    const create = kind === "createRemoteSkill",
      s = object(
        v[create ? "skill" : "patch"],
        create ? ["id", "name", "selectionId"] : ["name", "expectedRevision", "selectionId"],
      );
    if (typeof s.name !== "string" || !s.name.trim() || s.name.length > 200) bad();
    const skill: Record<string, unknown> = { name: s.name };
    if (create) skill.id = engineConfigurationId(s.id);
    else {
      if (!Number.isSafeInteger(s.expectedRevision) || (s.expectedRevision as number) < 1) bad();
      skill.expectedRevision = s.expectedRevision;
    }
    if (create || s.selectionId !== undefined) skill.selectionId = engineConfigurationId(s.selectionId);
    result[create ? "skill" : "patch"] = skill;
  }
  if (kind === "createRemoteMcp") result.resource = mcpResourceInput(v.resource);
  if (kind === "updateRemoteMcp") {
    const p = object(v.patch, ["expectedRevision", "name", "command", "args", "env", "url", "headers"]);
    const { id, ...patch } = mcpResourceInput({ ...p, id: result.resourceId }, true);
    result.patch = patch;
  }
  if (kind === "selectRemoteAgentResources") {
    const { hostId, instanceId, requestId, ...input } = v;
    Object.assign(result, resourceSelectionInput(input));
  }
  if (kind === "remoteKnowledgeHistory" || kind === "mutateRemoteKnowledgeHistory")
    result.command = knowledgeHistoryInput(v.command);
  if (kind === "pinRemoteKnowledge") result.pins = knowledgePinInput(v.pins);
  if (kind === "createRemoteKnowledge" || kind === "saveRemoteKnowledge") {
    const edit = kind === "saveRemoteKnowledge",
      d = object(v.document, edit ? ["text", "expectedHash"] : ["id", "text"]);
    const checked = knowledgeWriteInput(edit ? { ...d, id: result.documentId } : d, edit);
    result.document = edit ? { text: checked.text, expectedHash: checked.expectedHash } : checked;
  }
  return result as unknown as Parameters<RemoteDesktopBridge[K]>[0];
}
