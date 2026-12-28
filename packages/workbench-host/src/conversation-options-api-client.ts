import { TraceApiClient } from "./trace-api-client.js";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Conversation } from "@cwb/runtime-core";
export abstract class ConversationOptionsApiClient extends TraceApiClient {
  async markConversationRead({
    target,
    ...position
  }: Parameters<DesktopBridge["markConversationRead"]>[0]): Promise<void> {
    if (target) {
      await this.call("POST", `/remote-hosts/${encodeURIComponent(target.hostId)}/runtime/conversation-read`, {
        instanceId: target.instanceId,
        ...position,
      });
    } else await this.call("POST", "/conversation-read", position);
  }
  uploadConversationImage(
    input: Parameters<DesktopBridge["uploadConversationImage"]>[0],
  ): ReturnType<DesktopBridge["uploadConversationImage"]> {
    const { conversationId, remote, ...image } = input;
    const prefix = remote ? `/remote-hosts/${encodeURIComponent(remote.hostId)}/runtime` : "";
    return this.call(
      "POST",
      `${prefix}/conversation-images/${encodeURIComponent(conversationId)}`,
      remote ? { ...image, instanceId: remote.instanceId } : image,
    );
  }
  conversationImage(
    input: Parameters<DesktopBridge["conversationImage"]>[0],
  ): ReturnType<DesktopBridge["conversationImage"]> {
    const { conversationId, remote, executionId, id } = input;
    const prefix = remote ? `/remote-hosts/${encodeURIComponent(remote.hostId)}/runtime` : "";
    const suffix = remote ? `?instanceId=${encodeURIComponent(remote.instanceId)}` : "";
    return this.call(
      "GET",
      `${prefix}/conversation-images/${encodeURIComponent(conversationId)}/${encodeURIComponent(executionId)}/${encodeURIComponent(id)}${suffix}`,
    );
  }
  searchFirstConversationPaths(
    input: Parameters<DesktopBridge["searchFirstConversationPaths"]>[0],
  ): ReturnType<DesktopBridge["searchFirstConversationPaths"]> {
    if ("remote" in input) {
      const { remote, ...query } = input;
      return this.call(
        "GET",
        `/remote-hosts/${encodeURIComponent(remote.hostId)}/runtime/conversation-start-paths?${new URLSearchParams({ ...query, instanceId: remote.instanceId })}`,
      );
    }
    return this.call("GET", `/conversation-start-paths?${new URLSearchParams({ ...input })}`);
  }
  startConversation(
    input: Parameters<DesktopBridge["startConversation"]>[0],
  ): ReturnType<DesktopBridge["startConversation"]> {
    return this.call("POST", "/conversation-starts", input);
  }
  conversationStartReceipt(id: string): ReturnType<DesktopBridge["conversationStartReceipt"]> {
    return this.call("GET", `/conversation-starts/${encodeURIComponent(id)}`);
  }
  moveConversationProject(input: Parameters<DesktopBridge["moveConversationProject"]>[0]): Promise<Conversation> {
    const { conversationId, ...body } = input;
    return this.call("POST", `/conversations/${encodeURIComponent(conversationId)}/project`, body);
  }
  moveRemoteConversationProject(
    input: Parameters<DesktopBridge["moveRemoteConversationProject"]>[0],
  ): ReturnType<DesktopBridge["moveRemoteConversationProject"]> {
    const { hostId, conversationId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversations/${encodeURIComponent(conversationId)}/project`,
      body,
    );
  }
  renameConversation(input: Parameters<DesktopBridge["renameConversation"]>[0]): Promise<Conversation> {
    const { conversationId, ...body } = input;
    return this.call("POST", `/conversations/${encodeURIComponent(conversationId)}/title`, body);
  }
  startRemoteConversation(
    input: Parameters<DesktopBridge["startRemoteConversation"]>[0],
  ): ReturnType<DesktopBridge["startRemoteConversation"]> {
    const { hostId, ...body } = input;
    return this.call("POST", `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversation-starts`, body);
  }
  remoteConversationStartReceipt(
    input: Parameters<DesktopBridge["remoteConversationStartReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteConversationStartReceipt"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/conversation-starts/${encodeURIComponent(input.requestId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }

  conversationExecutionPreferences(
    conversationId: string,
  ): ReturnType<DesktopBridge["conversationExecutionPreferences"]> {
    return this.call("GET", `/conversations/${encodeURIComponent(conversationId)}/execution-preferences`);
  }
  saveConversationExecutionPreferences(
    input: Parameters<DesktopBridge["saveConversationExecutionPreferences"]>[0],
  ): ReturnType<DesktopBridge["saveConversationExecutionPreferences"]> {
    return this.call("POST", "/conversation-execution-preferences", input);
  }
  executionPreferencesReceipt(id: string): ReturnType<DesktopBridge["executionPreferencesReceipt"]> {
    return this.call("GET", `/conversation-execution-preferences/${encodeURIComponent(id)}`);
  }
  remoteConversationExecutionPreferences(
    input: Parameters<DesktopBridge["remoteConversationExecutionPreferences"]>[0],
  ): ReturnType<DesktopBridge["remoteConversationExecutionPreferences"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/conversations/${encodeURIComponent(input.conversationId)}/execution-preferences?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
  saveRemoteConversationExecutionPreferences(
    input: Parameters<DesktopBridge["saveRemoteConversationExecutionPreferences"]>[0],
  ): ReturnType<DesktopBridge["saveRemoteConversationExecutionPreferences"]> {
    const { hostId, ...body } = input;
    return this.call(
      "POST",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversation-execution-preferences`,
      body,
    );
  }
  remoteExecutionPreferencesReceipt(
    input: Parameters<DesktopBridge["remoteExecutionPreferencesReceipt"]>[0],
  ): ReturnType<DesktopBridge["remoteExecutionPreferencesReceipt"]> {
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(input.hostId)}/runtime/conversation-execution-preferences/${encodeURIComponent(input.requestId)}?${new URLSearchParams({ instanceId: input.instanceId })}`,
    );
  }
}
