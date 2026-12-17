import { knowledgeDocumentRoute, knowledgePinFilterKeys } from "@cwb/runtime-core";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { ConversationOptionsApiClient } from "./conversation-options-api-client.js";

export abstract class KnowledgeApiClient extends ConversationOptionsApiClient {
  remoteKnowledgeList(
    input: Parameters<DesktopBridge["remoteKnowledgeList"]>[0],
  ): ReturnType<DesktopBridge["remoteKnowledgeList"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    for (const key of [
      "query",
      "offset",
      "limit",
      "folder",
      "conversationId",
      "scope",
      "scopeId",
      ...knowledgePinFilterKeys,
    ] as const)
      if (input[key] !== undefined) query.set(key, String(input[key]));
    return this.call("GET", `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/knowledge/documents?${query}`);
  }
  remoteKnowledgeHistory(
    input: Parameters<DesktopBridge["remoteKnowledgeHistory"]>[0],
  ): ReturnType<DesktopBridge["remoteKnowledgeHistory"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/history/read`, body);
  }
  mutateRemoteKnowledgeHistory(
    input: Parameters<DesktopBridge["mutateRemoteKnowledgeHistory"]>[0],
  ): ReturnType<DesktopBridge["mutateRemoteKnowledgeHistory"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/history`, body);
  }
  remoteKnowledgeDocument(
    input: Parameters<DesktopBridge["remoteKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["remoteKnowledgeDocument"]> {
    const query = new URLSearchParams({ instanceId: input.instanceId });
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime${knowledgeDocumentRoute(input.documentId, query)}`,
    );
  }
  pinRemoteKnowledge(
    input: Parameters<DesktopBridge["pinRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["pinRemoteKnowledge"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/pins`, body);
  }
  createRemoteKnowledge(
    input: Parameters<DesktopBridge["createRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["createRemoteKnowledge"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/knowledge/documents`, body);
  }
  saveRemoteKnowledge(
    input: Parameters<DesktopBridge["saveRemoteKnowledge"]>[0],
  ): ReturnType<DesktopBridge["saveRemoteKnowledge"]> {
    const { hostId, documentId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime${knowledgeDocumentRoute(documentId)}`,
      body,
    );
  }
  knowledgeList(input: Parameters<DesktopBridge["knowledgeList"]>[0] = {}): ReturnType<DesktopBridge["knowledgeList"]> {
    const query = new URLSearchParams();
    for (const key of knowledgePinFilterKeys) if (input?.[key] !== undefined) query.set(key, input[key]);
    if (input?.scope !== undefined) query.set("scope", input.scope);
    if (input?.scopeId !== undefined) query.set("scopeId", input.scopeId);
    if (input?.folder !== undefined) query.set("folder", input.folder);
    if (input?.conversationId !== undefined) query.set("conversationId", input.conversationId);
    if (input?.query !== undefined) query.set("query", input.query);
    if (input?.offset !== undefined) query.set("offset", String(input.offset));
    if (input?.limit !== undefined) query.set("limit", String(input.limit));
    return this.call("GET", `/knowledge/documents?${query}`);
  }
  pinKnowledgeDocument(
    input: Parameters<DesktopBridge["pinKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["pinKnowledgeDocument"]> {
    return this.call("POST", "/knowledge/pins", input);
  }
  knowledgeHistory(
    input: Parameters<DesktopBridge["knowledgeHistory"]>[0],
  ): ReturnType<DesktopBridge["knowledgeHistory"]> {
    return this.call("POST", "/knowledge/history", input);
  }
  knowledgeDocument(id: string): ReturnType<DesktopBridge["knowledgeDocument"]> {
    return this.call("GET", knowledgeDocumentRoute(id));
  }
  createKnowledgeDocument(
    input: Parameters<DesktopBridge["createKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["createKnowledgeDocument"]> {
    return this.call("POST", "/knowledge/documents", input);
  }
  saveKnowledgeDocument(
    input: Parameters<DesktopBridge["saveKnowledgeDocument"]>[0],
  ): ReturnType<DesktopBridge["saveKnowledgeDocument"]> {
    return this.call("POST", knowledgeDocumentRoute(input.id), {
      expectedHash: input.expectedHash,
      text: input.text,
    });
  }
}
