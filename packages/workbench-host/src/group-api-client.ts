import type { DesktopBridge } from "@cwb/desktop-contracts";
import { KnowledgeApiClient } from "./knowledge-api-client.js";

export abstract class GroupApiClient extends KnowledgeApiClient {
  manageGroupMember(
    input: Parameters<DesktopBridge["manageGroupMember"]>[0],
  ): ReturnType<DesktopBridge["manageGroupMember"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/membership`, body);
  }
  groups(): ReturnType<DesktopBridge["groups"]> {
    return this.call("GET", "/groups");
  }
  groupSidebar(): ReturnType<DesktopBridge["groupSidebar"]> {
    return this.call("GET", "/groups/sidebar");
  }
  updateGroupSidebar(
    input: Parameters<DesktopBridge["updateGroupSidebar"]>[0],
  ): ReturnType<DesktopBridge["updateGroupSidebar"]> {
    return this.call("POST", `/groups/${encodeURIComponent(input.groupId)}/sidebar-preferences`, input.patch);
  }
  groupProfile(id: string): ReturnType<DesktopBridge["groupProfile"]> {
    return this.call("GET", `/groups/${encodeURIComponent(id)}/profile`);
  }
  updateGroupProfile(
    input: Parameters<DesktopBridge["updateGroupProfile"]>[0],
  ): ReturnType<DesktopBridge["updateGroupProfile"]> {
    return this.call("POST", `/groups/${encodeURIComponent(input.groupId)}/profile`, input.profile);
  }
  groupSnapshot(id: string): ReturnType<DesktopBridge["groupSnapshot"]> {
    return this.call("GET", `/groups/${encodeURIComponent(id)}/snapshot`);
  }
  groupSearchPaths(
    input: Parameters<DesktopBridge["groupSearchPaths"]>[0],
  ): ReturnType<DesktopBridge["groupSearchPaths"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/path-search`, body);
  }
  groupPathTargets(
    input: Parameters<DesktopBridge["groupPathTargets"]>[0],
  ): ReturnType<DesktopBridge["groupPathTargets"]> {
    const suffix = input.remote
      ? `?${new URLSearchParams({ hostId: input.remote.hostId, instanceId: input.remote.instanceId })}`
      : "";
    return this.call("GET", `/groups/path-targets${suffix}`);
  }
  steerGroupDelivery(
    input: Parameters<DesktopBridge["steerGroupDelivery"]>[0],
  ): ReturnType<DesktopBridge["steerGroupDelivery"]> {
    const { groupId, deliveryId, ...body } = input;
    return this.call(
      "POST",
      `/groups/${encodeURIComponent(groupId)}/deliveries/${encodeURIComponent(deliveryId)}/steering`,
      body,
    );
  }
  withdrawGroupDelivery(
    input: Parameters<DesktopBridge["withdrawGroupDelivery"]>[0],
  ): ReturnType<DesktopBridge["withdrawGroupDelivery"]> {
    return this.call(
      "POST",
      `/groups/${encodeURIComponent(input.groupId)}/deliveries/${encodeURIComponent(input.deliveryId)}/withdraw`,
    );
  }
  createGroup(input: Parameters<DesktopBridge["createGroup"]>[0]): ReturnType<DesktopBridge["createGroup"]> {
    return this.call("POST", "/groups", input);
  }
  postGroupMessage(
    input: Parameters<DesktopBridge["postGroupMessage"]>[0],
  ): ReturnType<DesktopBridge["postGroupMessage"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/messages`, body);
  }
  groupMessageProof(
    input: Parameters<DesktopBridge["groupMessageProof"]>[0],
  ): ReturnType<DesktopBridge["groupMessageProof"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/messages/proof`, body);
  }
  setGroupPaused(input: Parameters<DesktopBridge["setGroupPaused"]>[0]): ReturnType<DesktopBridge["setGroupPaused"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/paused`, body);
  }
  continueGroup(input: Parameters<DesktopBridge["continueGroup"]>[0]): ReturnType<DesktopBridge["continueGroup"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/continue`, body);
  }
  configureGroupRouting(
    input: Parameters<DesktopBridge["configureGroupRouting"]>[0],
  ): ReturnType<DesktopBridge["configureGroupRouting"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/routing`, body);
  }
  addRemoteGroupMember(
    input: Parameters<DesktopBridge["addRemoteGroupMember"]>[0],
  ): ReturnType<DesktopBridge["addRemoteGroupMember"]> {
    const { groupId, ...body } = input;
    return this.call("POST", `/groups/${encodeURIComponent(groupId)}/remote-members`, body);
  }
  reconcileRemoteGroupMember(
    input: Parameters<DesktopBridge["reconcileRemoteGroupMember"]>[0],
  ): ReturnType<DesktopBridge["reconcileRemoteGroupMember"]> {
    return this.call(
      "POST",
      `/groups/${encodeURIComponent(input.groupId)}/members/${encodeURIComponent(input.memberId)}/reconcile`,
    );
  }
}
