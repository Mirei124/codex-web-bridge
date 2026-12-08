import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { RemotePaneOrigin, RemoteConversationPanes } from "../conversation/remote-panes";
import { beforeRemoteDispatch } from "../devices/source-scope";

export async function respondToRemoteRequest(
  registry: RemoteConversationPanes,
  origin: RemotePaneOrigin,
  label: string,
  snapshot: RuntimeSnapshot,
  conversationId: string,
  response: Parameters<DesktopBridge["respond"]>[0],
) {
  const execution = snapshot.executions.find(
    (value) => value.id === response.executionId && value.conversationId === conversationId,
  );
  const request = snapshot.pending.find(
    (value) =>
      value.state === "pending" &&
      value.conversationId === conversationId &&
      value.executionId === response.executionId &&
      value.requestId === response.requestId &&
      value.attempt === response.attempt &&
      value.nativeTurnId === response.nativeTurnId,
  );
  if (!execution || !request) throw beforeRemoteDispatch("原审批目标尚未读取或已变化。");
  await registry.actions.respond(origin, label, execution, response);
}
