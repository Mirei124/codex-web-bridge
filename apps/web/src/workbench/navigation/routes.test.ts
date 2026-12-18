import { describe, expect, it } from "vitest";
import { plainKinds, routeFromHash, routeToHash, type WorkbenchRoute } from "./routes";
describe("workbench hash routes", () => {
  const routes: WorkbenchRoute[] = [
    ...plainKinds.map((kind) => ({ kind, agentId: "a+中文", projectId: "project/1" })),
    { kind: "conversation", conversationId: "c?=1" },
    { kind: "directory-conversation", draftId: "local-fork" },
    { kind: "project", projectId: "p" },
    { kind: "project-conversation", projectId: "p", agentId: "a" },
    { kind: "project-editor" },
    { kind: "project-editor", projectId: "p" },
    { kind: "create-conversation", agentId: "a" },
    { kind: "create-conversation" },
    { kind: "agent-configuration", agentId: "a" },
    { kind: "groups" },
    { kind: "groups", groupId: "g" },
    { kind: "browser", agentId: "a", browserAgentId: "b" },
    { kind: "devices" },
    { kind: "devices", hostId: "h", remoteConversationId: "c", groupId: "g" },
    { kind: "devices", hostId: "h", remoteInstanceId: "i", remoteProjectId: "p" },
    { kind: "devices", hostId: "h", remoteInstanceId: "i", remoteDocumentId: "发布/版本 1" },
  ];
  it.each(routes)("round trips $kind identifiers", (route) => expect(routeFromHash(routeToHash(route))).toEqual(route));
  it.each([
    "#/missing",
    "#/conversation",
    "#/project",
    "#/agent-configuration",
    "#/devices?remoteConversationId=c",
    "#/devices?remoteProjectId=p",
    "#/devices?hostId=h&remoteDocumentId=doc",
    "#/devices?hostId=h&remoteInstanceId=i&remoteDocumentId=doc&remoteAgentId=a",
    "#/devices?hostId=h&remoteProjectId=p&remoteAgentId=a",
    "#/groups?groupId=",
    "#/browser?agentId=%ZZ",
    "#/browser?agentId=a&agentId=b",
    "#/welcome?password=secret",
    "#/welcome?draft=body",
    "#/welcome?cwd=/private",
    "#/welcome#fragment",
    "#/welcome?agentId=%00",
  ])("rejects %s", (hash) => expect(routeFromHash(hash)).toBeUndefined());
  it("accepts an empty root", () => expect(routeFromHash("")).toEqual({ kind: "welcome" }));
});
